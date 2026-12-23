import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
} from "@/modules/classification/severity";
import type { ContentCategory } from "@/modules/providers/types";

const logger = createLogger("api-scan-state");
const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

function readDiagnosticNumber(diagnostics: unknown, key: string): number {
  if (!diagnostics || typeof diagnostics !== "object" || Array.isArray(diagnostics)) {
    return 0;
  }
  const value = (diagnostics as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Screen B2: poll one scan run's progress and its newest results. Items arrive
 * as the background worker stores them, while Sarvam-filtered normal/unrelated
 * items are flagged so the UI hides noise by default.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const { id } = await params;

    const { data: scan, error } = await actor.supabase
      .from("scan_runs")
      .select(
        "id, status, platform, search_id, client_id, queries_executed, items_fetched, new_matches, videos_discovered, cost_units, diagnostics, error_message, started_at, completed_at, created_at",
      )
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!scan) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    const { data: videos } = await actor.supabase
      .from("discovered_videos")
      .select(
        "id, platform, language, title, canonical_url, channel_name, is_short, discovered_at, ingestion_status",
      )
      .eq("scan_run_id", id)
      .order("discovered_at", { ascending: false })
      .limit(100);

    const videoIds = (videos ?? []).map((video) => video.id);
    const analysisByVideo = new Map<
      string,
      { category: ContentCategory; isAboutTarget: boolean; summary: string }
    >();
    const matchByVideo = new Set<string>();

    if (videoIds.length > 0) {
      const [analysesRes, matchesRes] = await Promise.all([
        actor.supabase
          .from("analyses")
          .select("video_id, category, is_about_target, summary, created_at")
          .in("video_id", videoIds)
          .order("created_at", { ascending: false }),
        actor.supabase
          .from("match")
          .select("content_item_id")
          .in("content_item_id", videoIds),
      ]);

      for (const analysis of analysesRes.data ?? []) {
        if (analysis.category && !analysisByVideo.has(analysis.video_id)) {
          analysisByVideo.set(analysis.video_id, {
            category: analysis.category,
            isAboutTarget: analysis.is_about_target,
            summary: analysis.summary ?? "",
          });
        }
      }
      for (const m of matchesRes.data ?? []) {
        matchByVideo.add(m.content_item_id);
      }
    }

    const items = (videos ?? []).map((video) => {
      const analysis = analysisByVideo.get(video.id) ?? null;
      const category = analysis?.category ?? null;
      const riskTier = computeSeverityTier(category);
      const hasMatch = matchByVideo.has(video.id);
      const isFilteredOut = Boolean(
        analysis &&
          (!analysis.isAboutTarget ||
            category === "NEUTRAL" ||
            category === "POSITIVE" ||
            (!ADVERSE_SET.has(category ?? "") && !hasMatch)),
      );

      return {
        id: video.id,
        platform: video.platform,
        language: video.language,
        title: video.title,
        url: video.canonical_url,
        channelName: video.channel_name,
        isShort: video.is_short,
        discoveredAt: video.discovered_at,
        ingestionStatus: video.ingestion_status,
        riskTier,
        riskLabel: analysis
          ? !analysis.isAboutTarget
            ? "Unrelated (Filtered)"
            : category === "NEUTRAL" || category === "POSITIVE"
              ? `Normal / ${category}`
              : formatSeverityTierLabel(riskTier)
          : "Pending analysis",
        category,
        isAboutTarget: analysis?.isAboutTarget ?? null,
        summary: analysis?.summary ?? null,
        isFilteredOut,
      };
    });

    const filteredIrrelevantCount = readDiagnosticNumber(
      scan.diagnostics,
      "filteredIrrelevantCount",
    );
    const filteredNormalCount = readDiagnosticNumber(
      scan.diagnostics,
      "filteredNormalCount",
    );
    const filteredByExclusionCount = readDiagnosticNumber(
      scan.diagnostics,
      "filteredByExclusionCount",
    );
    const preScreenedOutCount =
      filteredIrrelevantCount + filteredNormalCount + filteredByExclusionCount;

    return NextResponse.json(
      {
        scan: {
          id: scan.id,
          status: scan.status,
          platform: scan.platform,
          searchId: scan.search_id,
          clientId: scan.client_id,
          queriesExecuted: scan.queries_executed,
          itemsFetched: scan.items_fetched,
          newMatches: scan.new_matches,
          videosDiscovered: scan.videos_discovered,
          costUnits: scan.cost_units,
          preScreenedOutCount,
          errorMessage: scan.error_message,
          startedAt: scan.started_at,
          completedAt: scan.completed_at,
          createdAt: scan.created_at,
          isRunning: scan.status === "queued" || scan.status === "running",
        },
        items,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load scan";
    logger.error("GET /api/scans/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
