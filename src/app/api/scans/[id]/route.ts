import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
} from "@/modules/classification/severity";
import type { ContentCategory } from "@/modules/providers/types";

const logger = createLogger("api-scan-state");

/**
 * Screen B2: poll one scan run's progress and its newest results. Items arrive
 * as the background worker stores them, so this is called repeatedly by the
 * live view.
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
        "id, status, platform, search_id, client_id, queries_executed, items_fetched, new_matches, videos_discovered, cost_units, error_message, started_at, completed_at, created_at",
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

    // Surface a risk level where an analysis already exists (Sprint 4 lands the
    // classifier); otherwise the item is tagged pending analysis.
    const videoIds = (videos ?? []).map((video) => video.id);
    const categoryByVideo = new Map<string, ContentCategory>();
    if (videoIds.length > 0) {
      const { data: analyses } = await actor.supabase
        .from("analyses")
        .select("video_id, category, created_at")
        .in("video_id", videoIds)
        .order("created_at", { ascending: false });
      for (const analysis of analyses ?? []) {
        if (analysis.category && !categoryByVideo.has(analysis.video_id)) {
          categoryByVideo.set(analysis.video_id, analysis.category);
        }
      }
    }

    const items = (videos ?? []).map((video) => {
      const category = categoryByVideo.get(video.id) ?? null;
      const riskTier = computeSeverityTier(category);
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
        riskLabel: category ? formatSeverityTierLabel(riskTier) : "Pending analysis",
      };
    });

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
