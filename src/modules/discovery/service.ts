import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { parseVideoUrl } from "@/modules/dedup/url";
import { FacebookDiscoveryProvider } from "@/modules/discovery/facebook";
import { InstagramDiscoveryProvider } from "@/modules/discovery/instagram";
import { YouTubeDiscoveryProvider } from "@/modules/discovery/youtube";
import type { DiscoveredVideoCandidate } from "@/modules/providers/discovery";
import { SourcePlatformSchema, type SourcePlatform } from "@/modules/providers/types";
import { isOfficialChannel } from "@/modules/targets/official-channels";

const logger = createLogger("discovery-service");

export const StartScanInputSchema = z.object({
  targetId: z.string().uuid(),
  platform: SourcePlatformSchema.default("youtube"),
  maxResultsPerQuery: z.number().int().min(1).max(25).default(10),
});

export const ManualIntakeInputSchema = z.object({
  targetId: z.string().uuid(),
  url: z.string().url("Please enter a valid video URL"),
  title: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export interface ScanExecutionSummary {
  scanRunId: string;
  platform: SourcePlatform;
  status: "completed" | "partial_failure" | "failed";
  queriesExecuted: number;
  videosDiscovered: number;
  duplicatesSkipped: number;
  quotaUnitsUsed: number;
  errors: Array<{ query: string; message: string }>;
}

async function persistCandidateVideo(options: {
  targetId: string;
  scanRunId: string | null;
  candidate: DiscoveredVideoCandidate;
}): Promise<{ id: string; inserted: boolean }> {
  const admin = createAdminSupabaseClient();

  const { data: existingByPlatformId } = await admin
    .from("discovered_videos")
    .select("id")
    .eq("platform", options.candidate.platform)
    .eq("platform_video_id", options.candidate.platformVideoId)
    .maybeSingle();

  if (existingByPlatformId) {
    return { id: existingByPlatformId.id, inserted: false };
  }

  const { data: existingByUrl } = await admin
    .from("discovered_videos")
    .select("id")
    .eq("normalized_url", options.candidate.normalizedUrl)
    .limit(1)
    .maybeSingle();

  const { data: inserted, error } = await admin
    .from("discovered_videos")
    .insert({
      target_id: options.targetId,
      scan_run_id: options.scanRunId,
      platform: options.candidate.platform,
      platform_video_id: options.candidate.platformVideoId,
      canonical_url: options.candidate.canonicalUrl,
      normalized_url: options.candidate.normalizedUrl,
      access_method: options.candidate.accessMethod,
      title: options.candidate.title,
      description: options.candidate.description,
      channel_id: options.candidate.channelId,
      channel_name: options.candidate.channelName,
      published_at: options.candidate.publishedAt,
      duration_seconds: options.candidate.durationSeconds,
      is_short: options.candidate.isShort,
      language: options.candidate.language,
      ingestion_status: "discovered",
      duplicate_of_video_id: existingByUrl?.id ?? null,
      raw_metadata: options.candidate.rawMetadata as Json,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    throw new Error(error?.message ?? "Failed to persist discovered video.");
  }

  return { id: inserted.id, inserted: true };
}

export async function runDiscoveryScan(options: {
  targetId: string;
  platform: SourcePlatform;
  maxResultsPerQuery: number;
  triggeredBy: string | null;
  triggerType?: "manual" | "scheduled";
  incremental?: boolean;
  maxQueriesPerRun?: number;
  maxPages?: number;
  order?: "date" | "relevance";
}): Promise<ScanExecutionSummary> {
  const admin = createAdminSupabaseClient();

  let queryBuilder = admin
    .from("search_queries")
    .select("*")
    .eq("target_id", options.targetId)
    .eq("platform", options.platform)
    .eq("is_enabled", true);

  if (options.maxQueriesPerRun) {
    // Rotate least-recently-run queries first so quota-capped scheduled scans cover every query fairly.
    queryBuilder = queryBuilder
      .order("last_run_at", { ascending: true, nullsFirst: true })
      .order("priority", { ascending: true })
      .limit(options.maxQueriesPerRun);
  } else {
    queryBuilder = queryBuilder.order("priority", { ascending: true });
  }

  const { data: queries, error: queryError } = await queryBuilder;

  if (queryError) {
    throw new Error(queryError.message);
  }

  const { data: scanRun, error: scanCreateError } = await admin
    .from("scan_runs")
    .insert({
      target_id: options.targetId,
      platform: options.platform,
      trigger_type: options.triggerType ?? "manual",
      triggered_by: options.triggeredBy,
      status: "running",
      started_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (scanCreateError || !scanRun) {
    throw new Error(scanCreateError?.message ?? "Failed to create scan run.");
  }

  const provider =
    options.platform === "youtube"
      ? new YouTubeDiscoveryProvider()
      : options.platform === "instagram"
        ? new InstagramDiscoveryProvider()
        : null;

  if (!provider) {
    await admin
      .from("scan_runs")
      .update({
        status: "failed",
        error_message: `Platform "${options.platform}" does not support automated search.`,
        completed_at: new Date().toISOString(),
      })
      .eq("id", scanRun.id);

    return {
      scanRunId: scanRun.id,
      platform: options.platform,
      status: "failed",
      queriesExecuted: 0,
      videosDiscovered: 0,
      duplicatesSkipped: 0,
      quotaUnitsUsed: 0,
      errors: [
        {
          query: "*",
          message: `Platform "${options.platform}" does not support automated search.`,
        },
      ],
    };
  }

  let queriesExecuted = 0;
  let videosDiscovered = 0;
  let duplicatesSkipped = 0;
  let quotaUnitsUsed = 0;
  const errors: Array<{ query: string; message: string }> = [];
  const effectiveOrder = options.order ?? (options.incremental ? "date" : "relevance");

  for (const queryRow of queries ?? []) {
    queriesExecuted += 1;
    try {
      const publishedAfter =
        options.incremental && queryRow.last_run_at
          ? new Date(
              new Date(queryRow.last_run_at).getTime() - 15 * 60 * 1000,
            ).toISOString()
          : undefined;

      const searchResult = await provider.searchVideos({
        query: queryRow.query_text,
        platform: options.platform,
        includeShorts: queryRow.include_shorts,
        maxResults: options.maxResultsPerQuery,
        maxPages: options.maxPages ?? (options.incremental ? 2 : 1),
        order: effectiveOrder,
        publishedAfter,
      });

      quotaUnitsUsed += searchResult.quotaUnitsUsed;

      for (const candidate of searchResult.candidates) {
        const rawMeta =
          candidate.rawMetadata && typeof candidate.rawMetadata === "object"
            ? (candidate.rawMetadata as { channelHandle?: string | null })
            : null;
        if (
          isOfficialChannel({
            channelId: candidate.channelId,
            channelName: candidate.channelName,
            channelHandle: rawMeta?.channelHandle ?? null,
          })
        ) {
          duplicatesSkipped += 1;
          continue;
        }

        const saved = await persistCandidateVideo({
          targetId: options.targetId,
          scanRunId: scanRun.id,
          candidate,
        });
        if (saved.inserted) {
          videosDiscovered += 1;
        } else {
          duplicatesSkipped += 1;
        }
      }

      await admin
        .from("search_queries")
        .update({ last_run_at: new Date().toISOString() })
        .eq("id", queryRow.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Query execution failed";
      logger.warn("Discovery query failed", {
        scanRunId: scanRun.id,
        query: queryRow.query_text,
        error: message,
      });
      errors.push({ query: queryRow.query_text, message });
    }
  }

  const finalStatus: ScanExecutionSummary["status"] =
    errors.length === 0
      ? "completed"
      : errors.length < Math.max(queriesExecuted, 1)
        ? "partial_failure"
        : "failed";

  await admin
    .from("scan_runs")
    .update({
      status: finalStatus,
      queries_executed: queriesExecuted,
      videos_discovered: videosDiscovered,
      error_message:
        errors.length > 0 ? errors.map((e) => `${e.query}: ${e.message}`).join(" | ") : null,
      diagnostics: {
        duplicatesSkipped,
        quotaUnitsUsed,
        order: effectiveOrder,
        errors,
      } as Json,
      completed_at: new Date().toISOString(),
    })
    .eq("id", scanRun.id);

  return {
    scanRunId: scanRun.id,
    platform: options.platform,
    status: finalStatus,
    queriesExecuted,
    videosDiscovered,
    duplicatesSkipped,
    quotaUnitsUsed,
    errors,
  };
}

export async function submitManualVideoUrl(options: {
  targetId: string;
  url: string;
  title?: string;
  notes?: string;
}): Promise<{ id: string; inserted: boolean; candidate: DiscoveredVideoCandidate }> {
  const parsed = parseVideoUrl(options.url);
  let candidate: DiscoveredVideoCandidate | null = null;

  if (parsed.platform === "youtube") {
    try {
      const yt = new YouTubeDiscoveryProvider();
      const health = await yt.healthCheck();
      if (health.ready) {
        candidate = await yt.getVideoByUrl(parsed.canonicalUrl);
      }
    } catch (error) {
      logger.warn("YouTube metadata lookup fell back to manual intake", {
        url: parsed.canonicalUrl,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  } else if (parsed.platform === "instagram") {
    try {
      const ig = new InstagramDiscoveryProvider();
      const health = await ig.healthCheck();
      if (health.ready) {
        candidate = await ig.getVideoByUrl(parsed.canonicalUrl);
      }
    } catch (error) {
      logger.warn("Instagram oEmbed lookup fell back to manual intake", {
        url: parsed.canonicalUrl,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  } else if (parsed.platform === "facebook") {
    try {
      const fb = new FacebookDiscoveryProvider();
      const health = await fb.healthCheck();
      if (health.ready) {
        candidate = await fb.getVideoByUrl(parsed.canonicalUrl);
      }
    } catch (error) {
      logger.warn("Facebook oEmbed lookup fell back to manual intake", {
        url: parsed.canonicalUrl,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  if (!candidate) {
    candidate = {
      platform: parsed.platform,
      platformVideoId: parsed.platformVideoId,
      canonicalUrl: parsed.canonicalUrl,
      normalizedUrl: parsed.normalizedUrl,
      accessMethod: "manual_url_submission",
      title: options.title?.trim() || `${parsed.platform} (${parsed.platformVideoId})`,
      description: options.notes?.trim() ?? "",
      channelId: null,
      channelName: null,
      publishedAt: null,
      durationSeconds: null,
      isShort: parsed.isShort,
      language: null,
      rawMetadata: {
        submittedManually: true,
        notes: options.notes?.trim() ?? "",
      },
    };
  } else if (options.title?.trim() && !candidate.title) {
    candidate.title = options.title.trim();
  }

  const saved = await persistCandidateVideo({
    targetId: options.targetId,
    scanRunId: null,
    candidate,
  });

  return {
    id: saved.id,
    inserted: saved.inserted,
    candidate,
  };
}

