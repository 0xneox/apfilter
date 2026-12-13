import { getServerEnv } from "@/lib/env";
import { AppError, ProviderNotConfiguredError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

const logger = createLogger("stats-refresh");

const YOUTUBE_VIDEOS_ENDPOINT = "https://www.googleapis.com/youtube/v3/videos";
const MAX_IDS_PER_REQUEST = 50; // YouTube videos.list hard limit
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;
const DEFAULT_STALE_AFTER_MINUTES = 360; // re-pull stats at most every 6 hours

export interface VideoStatistics {
  viewCount: string | null;
  likeCount: string | null;
  commentCount: string | null;
}

interface YouTubeStatisticsItem {
  id?: string;
  statistics?: {
    viewCount?: string | null;
    likeCount?: string | null;
    commentCount?: string | null;
  };
}

interface YouTubeStatisticsResponse {
  items?: YouTubeStatisticsItem[];
  error?: { message?: string; code?: number };
}

/**
 * Map a YouTube videos.list `statistics` payload into `platformVideoId -> stats`.
 * Pure helper: no IO, directly unit-testable.
 */
export function buildVideoStatisticsMap(
  items: YouTubeStatisticsItem[],
): Map<string, VideoStatistics> {
  const map = new Map<string, VideoStatistics>();
  for (const item of items) {
    if (!item || typeof item.id !== "string" || item.id.length === 0) continue;
    map.set(item.id, {
      viewCount: item.statistics?.viewCount ?? null,
      likeCount: item.statistics?.likeCount ?? null,
      commentCount: item.statistics?.commentCount ?? null,
    });
  }
  return map;
}

/**
 * Merge freshly-fetched statistics into a video's stored `raw_metadata` without
 * discarding unrelated metadata. When no stats are available (deleted / private
 * video) the existing statistics are preserved and a marker is recorded.
 */
export function mergeStatisticsIntoMetadata(
  rawMetadata: Json | null | undefined,
  stats: VideoStatistics | null,
  refreshedAtIso: string,
): Json {
  const base =
    rawMetadata && typeof rawMetadata === "object" && !Array.isArray(rawMetadata)
      ? (rawMetadata as Record<string, unknown>)
      : {};
  const existingStatistics =
    base.statistics &&
    typeof base.statistics === "object" &&
    !Array.isArray(base.statistics)
      ? (base.statistics as Record<string, unknown>)
      : {};

  const nextStatistics = stats
    ? {
        ...existingStatistics,
        ...(stats.viewCount !== null ? { viewCount: stats.viewCount } : {}),
        ...(stats.likeCount !== null ? { likeCount: stats.likeCount } : {}),
        ...(stats.commentCount !== null ? { commentCount: stats.commentCount } : {}),
      }
    : existingStatistics;

  return {
    ...base,
    statistics: nextStatistics,
    statisticsRefreshedAt: refreshedAtIso,
    ...(stats ? {} : { statisticsUnavailable: true }),
  } as Json;
}

async function fetchStatisticsBatch(
  videoIds: string[],
  apiKey: string,
  fetcher: typeof fetch,
): Promise<Map<string, VideoStatistics>> {
  const params = new URLSearchParams({
    key: apiKey,
    part: "statistics",
    id: videoIds.join(","),
  });

  const response = await fetcher(
    `${YOUTUBE_VIDEOS_ENDPOINT}?${params.toString()}`,
    { cache: "no-store" },
  );
  const json = (await response.json()) as YouTubeStatisticsResponse;

  if (!response.ok || json.error) {
    throw new AppError(
      json.error?.message ?? `YouTube videos API returned HTTP ${response.status}`,
      { code: "YOUTUBE_API_ERROR", statusCode: response.status },
    );
  }

  return buildVideoStatisticsMap(json.items ?? []);
}

export interface RefreshStatsOptions {
  targetId?: string;
  /** Restrict the refresh to specific `discovered_videos.id` values. */
  videoRowIds?: string[];
  limit?: number;
  /** Skip rows refreshed more recently than this window. 0 forces a refresh. */
  staleAfterMinutes?: number;
  now?: () => Date;
  fetcher?: typeof fetch;
  apiKey?: string;
}

export interface RefreshStatsSummary {
  requested: number;
  updated: number;
  unavailable: number;
  failed: number;
  quotaUnitsUsed: number;
  refreshedAt: string;
}

/**
 * Re-pull current view/like/comment statistics for stored YouTube videos and write them
 * back into `raw_metadata.statistics`, stamping `stats_refreshed_at`.
 *
 * Only video-level statistics are collected (no comment content or channel-level
 * data), matching the notice-letter requirement of current view numbers.
 */
export async function refreshVideoStats(
  options: RefreshStatsOptions = {},
): Promise<RefreshStatsSummary> {
  const refreshedAt = (options.now?.() ?? new Date()).toISOString();
  const apiKey = options.apiKey ?? getServerEnv().YOUTUBE_DATA_API_KEY;
  if (!apiKey) {
    throw new ProviderNotConfiguredError("youtube-stats-refresh", ["YOUTUBE_DATA_API_KEY"]);
  }

  const admin = createAdminSupabaseClient();
  const staleAfterMinutes = Math.max(options.staleAfterMinutes ?? DEFAULT_STALE_AFTER_MINUTES, 0);
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  let query = admin
    .from("discovered_videos")
    .select("id, platform_video_id, raw_metadata")
    .eq("platform", "youtube");

  if (options.targetId) {
    query = query.eq("target_id", options.targetId);
  }
  if (options.videoRowIds && options.videoRowIds.length > 0) {
    query = query.in("id", options.videoRowIds);
  }
  if (staleAfterMinutes > 0) {
    const cutoffIso = new Date(Date.now() - staleAfterMinutes * 60_000).toISOString();
    query = query.or(`stats_refreshed_at.is.null,stats_refreshed_at.lt.${cutoffIso}`);
  }

  const { data: rows, error } = await query
    .order("stats_refreshed_at", { ascending: true, nullsFirst: true })
    .limit(limit);

  if (error) {
    throw new AppError(error.message, { code: "STATS_REFRESH_QUERY_FAILED" });
  }

  const videoRows = rows ?? [];
  const summary: RefreshStatsSummary = {
    requested: videoRows.length,
    updated: 0,
    unavailable: 0,
    failed: 0,
    quotaUnitsUsed: 0,
    refreshedAt,
  };

  if (videoRows.length === 0) {
    return summary;
  }

  const fetcher = options.fetcher ?? fetch;

  for (let i = 0; i < videoRows.length; i += MAX_IDS_PER_REQUEST) {
    const chunk = videoRows.slice(i, i + MAX_IDS_PER_REQUEST);
    const ids = chunk.map((row) => row.platform_video_id);

    let statsMap: Map<string, VideoStatistics>;
    try {
      statsMap = await fetchStatisticsBatch(ids, apiKey, fetcher);
      summary.quotaUnitsUsed += 1;
    } catch (batchError) {
      summary.failed += chunk.length;
      logger.warn("YouTube statistics batch failed", {
        batchSize: chunk.length,
        error: batchError instanceof Error ? batchError.message : "unknown",
      });
      continue;
    }

    for (const row of chunk) {
      const stats = statsMap.get(row.platform_video_id) ?? null;
      const nextMetadata = mergeStatisticsIntoMetadata(row.raw_metadata, stats, refreshedAt);

      const { error: updateError } = await admin
        .from("discovered_videos")
        .update({ raw_metadata: nextMetadata, stats_refreshed_at: refreshedAt })
        .eq("id", row.id);

      if (updateError) {
        summary.failed += 1;
        logger.warn("Failed to persist refreshed statistics", {
          videoId: row.id,
          error: updateError.message,
        });
        continue;
      }

      if (stats) {
        summary.updated += 1;
      } else {
        summary.unavailable += 1;
      }
    }
  }

  logger.info("Stats refresh completed", { ...summary });
  return summary;
}
