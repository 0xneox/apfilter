import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import {
  readDiagnosticNumber,
  readQueryAttemptCount,
} from "@/modules/discovery/diagnostics";
import { ADVERSE_CATEGORIES } from "@/modules/classification/prompts";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
} from "@/modules/classification/severity";
import type { ContentCategory } from "@/modules/providers/types";

const logger = createLogger("api-scan-state");
const ADVERSE_SET = new Set<string>(ADVERSE_CATEGORIES);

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
        "id, status, platform, search_id, client_id, queries_executed, items_fetched, videos_discovered, cost_units, diagnostics, error_message, started_at, completed_at, created_at",
      )
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!scan) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    const { data: videos, error: videosError } = await actor.supabase
      .from("discovered_videos")
      .select(
        "id, platform, language, title, canonical_url, channel_name, is_short, discovered_at, ingestion_status, last_error",
      )
      .eq("scan_run_id", id)
      .order("discovered_at", { ascending: false })
      .limit(100);
    if (videosError) throw new Error(videosError.message);

    const pendingRes = await actor.supabase
      .from("discovered_videos")
      .select("id", { count: "exact", head: true })
      .eq("scan_run_id", id)
      .in("ingestion_status", ["discovered", "extracting", "extracted", "analyzing"]);
    if (pendingRes.error) throw new Error(pendingRes.error.message);
    const pendingAnalysisCount = pendingRes.count ?? 0;

    const matchCountRes = await actor.supabase
      .from("match")
      .select("id", { count: "exact", head: true })
      .eq("scan_run_id", id);
    if (matchCountRes.error) throw new Error(matchCountRes.error.message);

    const videoIds = (videos ?? []).map((video) => video.id);
    const analysisByVideo = new Map<
      string,
      { category: ContentCategory; isAboutTarget: boolean; summary: string }
    >();
    const matchByVideo = new Map<string, string>();

    if (videoIds.length > 0) {
      let matchQuery = actor.supabase
        .from("match")
        .select("id, content_item_id, created_at")
        .in("content_item_id", videoIds)
        .order("created_at", { ascending: false });
      if (scan.search_id) matchQuery = matchQuery.eq("search_id", scan.search_id);
      const [analysesRes, matchesRes] = await Promise.all([
        actor.supabase
          .from("analyses")
          .select("video_id, category, is_about_target, summary, created_at")
          .in("video_id", videoIds)
          .order("created_at", { ascending: false }),
        matchQuery,
      ]);
      if (analysesRes.error) throw new Error(analysesRes.error.message);
      if (matchesRes.error) throw new Error(matchesRes.error.message);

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
        if (!matchByVideo.has(m.content_item_id)) {
          matchByVideo.set(m.content_item_id, m.id);
        }
      }
    }

    const items = (videos ?? []).map((video) => {
      const analysis = analysisByVideo.get(video.id) ?? null;
      const category = analysis?.category ?? null;
      const riskTier = computeSeverityTier(category);
      const matchId = matchByVideo.get(video.id) ?? null;
      const hasMatch = Boolean(matchId);
      const isFilteredOut = Boolean(
        analysis &&
          (!analysis.isAboutTarget ||
            category === "NEUTRAL" ||
            category === "POSITIVE" ||
            (!ADVERSE_SET.has(category ?? "") && !hasMatch)),
      );

      return {
        id: video.id,
        matchId,
        platform: video.platform,
        language: video.language,
        title: video.title,
        url: video.canonical_url,
        channelName: video.channel_name,
        isShort: video.is_short,
        discoveredAt: video.discovered_at,
        ingestionStatus: video.ingestion_status,
        riskTier,
        riskLabel: video.ingestion_status === "failed"
          ? "Analysis failed"
          : analysis
          ? !analysis.isAboutTarget
            ? "Unrelated (Filtered)"
            : category === "NEUTRAL" || category === "POSITIVE"
              ? `Normal / ${category}`
              : formatSeverityTierLabel(riskTier)
          : "Pending analysis",
        analysisError: video.last_error,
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
          queriesAttempted: readQueryAttemptCount(scan.diagnostics, scan.queries_executed),
          queriesExecuted: scan.queries_executed,
          itemsFetched: scan.items_fetched,
          newMatches: matchCountRes.count ?? 0,
          videosDiscovered: scan.videos_discovered,
          costUnits: scan.cost_units,
          preScreenedOutCount,
          pendingAnalysisCount,
          pipelineStatus:
            pendingAnalysisCount > 0 && !["queued", "running"].includes(scan.status)
              ? "processing"
              : scan.status,
          errorMessage: scan.error_message,
          startedAt: scan.started_at,
          completedAt: scan.completed_at,
          createdAt: scan.created_at,
          isRunning:
            scan.status === "queued" ||
            scan.status === "running" ||
            pendingAnalysisCount > 0,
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
