import { z } from "zod";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";
import { slugify } from "@/modules/clients/service";
import {
  isConnectorEnabled,
  loadConnectorConfigs,
  resolveRateLimitPerMinute,
  type ConnectorConfigRow,
} from "@/modules/connectors/config";
import { TokenBucketRateLimiter } from "@/modules/connectors/rate-limit";
import { getConnector } from "@/modules/connectors/registry";
import { parseVideoUrl } from "@/modules/dedup/url";
import { computeNextRunAt } from "@/modules/agents/schema";
import {
  assertScanAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { TOKEN_COSTS } from "@/modules/billing/pricing";
import { consumeUsageCredits } from "@/modules/billing/tokens";
import { screenDiscoveryCandidatesWithSarvam } from "@/modules/classification/sarvam-screener";
import { enqueueJob, type EnqueueJobInput } from "@/modules/queue/service";
import type { DiscoveredVideoCandidate } from "@/modules/providers/discovery";
import { SourcePlatformSchema, type SourcePlatform } from "@/modules/providers/types";
import {
  buildInstagramHashtagQueries,
  buildSearchQueryTexts,
} from "@/modules/search/service";
import { isOfficialChannelForTarget } from "@/modules/targets/official-channels";

const logger = createLogger("discovery-service");

type SearchConfigRow = Pick<
  Database["public"]["Tables"]["search"]["Row"],
  | "id"
  | "client_id"
  | "name"
  | "category"
  | "keywords"
  | "approved_variants"
  | "exclusion_keywords"
  | "monitored_names"
  | "metadata"
  | "schedule"
  | "interval_hours"
  | "status"
>;

/** A single unit of work in a scan: one query string to fetch with. */
interface PlannedQuery {
  /** Legacy search_queries row to stamp last_run_at on, when this came from one. */
  rowId: string | null;
  text: string;
  includeShorts: boolean;
  lastRunAt: string | null;
}

export function buildExtractionJobInput(input: {
  contentItemId: string;
  searchId: string | null;
  clientId: string | null;
  scanRunId: string | null;
}): EnqueueJobInput | null {
  if (!input.searchId) return null;
  return {
    queue: "extract",
    jobType: "extract.media",
    clientId: input.clientId,
    payload: {
      contentItemId: input.contentItemId,
      searchId: input.searchId,
      scanRunId: input.scanRunId,
    },
  };
}

/**
 * Ensure a client has a target row to hang discovered content off. Legacy
 * targets pre-date the Client/ProtectedEntity split; a client created through
 * Sprint 1 config has none yet, so provision a minimal one on first scan.
 */
export async function ensureClientTarget(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  clientId: string,
): Promise<string> {
  const { data: existing } = await admin
    .from("targets")
    .select("id")
    .eq("client_id", clientId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id;

  const { data: client } = await admin
    .from("clients")
    .select("name, slug")
    .eq("id", clientId)
    .maybeSingle();

  const baseSlug = client?.slug ?? slugify(client?.name ?? "client");
  const { data: created, error } = await admin
    .from("targets")
    .insert({
      slug: `${baseSlug || "client"}-scan`,
      primary_name: client?.name ?? "Client",
      client_id: clientId,
      is_active: true,
    })
    .select("id")
    .single();
  if (error || !created) {
    throw new Error(error?.message ?? "Failed to provision a target for the client.");
  }
  return created.id;
}

export const StartScanInputSchema = z
  .object({
    /** Start from a Search config (Sprint 3 golden path) or a legacy target. */
    searchId: z.string().uuid().optional(),
    targetId: z.string().uuid().optional(),
    platform: SourcePlatformSchema.default("youtube"),
    maxResultsPerQuery: z.number().int().min(1).max(25).default(10),
  })
  .refine((value) => Boolean(value.searchId || value.targetId), {
    message: "A searchId or targetId is required to start a scan",
    path: ["searchId"],
  });

export const ManualIntakeInputSchema = z
  .object({
    targetId: z.string().uuid().optional(),
    clientId: z.string().uuid().optional(),
    url: z.string().url("Please enter a valid video URL"),
    title: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(2000).optional(),
    /** Optional Search / Agent to attribute the pasted link to (SN-4/SN-6). */
    searchId: z.string().uuid().optional(),
  })
  .refine((value) => Boolean(value.targetId || value.clientId || value.searchId), {
    message: "Provide targetId, clientId, or searchId",
    path: ["url"],
  });

export interface ScanExecutionSummary {
  scanRunId: string;
  platform: SourcePlatform;
  status: "completed" | "partial_failure" | "failed" | "cancelled";
  queriesAttempted: number;
  queriesExecuted: number;
  /** Candidates fetched from the platform before de-duplication (SN-3). */
  itemsFetched: number;
  /** Newly stored content items (SN-3). */
  videosDiscovered: number;
  duplicatesSkipped: number;
  /** API units / cost consumed (SN-3). */
  costUnits: number;
  quotaUnitsUsed: number;
  errors: Array<{ query: string; message: string }>;
}

export function discoveryRunStatus(
  successfulQueries: number,
  failedQueries: number,
): "completed" | "partial_failure" | "failed" {
  if (failedQueries === 0) return "completed";
  return successfulQueries > 0 ? "partial_failure" : "failed";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait for a platform token, up to maxWaitMs, then throw. */
async function acquireConnectorSlot(
  limiter: TokenBucketRateLimiter,
  platform: string,
  maxWaitMs = 60_000,
): Promise<void> {
  let waited = 0;
  while (!limiter.tryAcquire(platform)) {
    const wait = Math.min(limiter.msUntilNextSlot(platform), 1_000);
    if (waited + wait > maxWaitMs) {
      throw new AppError(`Rate limit reached for platform "${platform}".`, {
        code: "RATE_LIMITED",
        statusCode: 429,
      });
    }
    await sleep(wait);
    waited += wait;
  }
}

/** Upsert the (content item, search) link so a shared item is linked to each search (SN-4). */
async function linkContentItemToSearch(
  supabase: ReturnType<typeof createAdminSupabaseClient>,
  options: { contentItemId: string; searchId: string; scanRunId: string | null },
): Promise<void> {
  const { error } = await supabase.from("content_item_search").upsert(
    {
      content_item_id: options.contentItemId,
      search_id: options.searchId,
      scan_run_id: options.scanRunId,
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: "content_item_id,search_id" },
  );
  if (error) {
    logger.warn("Failed to link content item to search", {
      contentItemId: options.contentItemId,
      searchId: options.searchId,
      error: error.message,
    });
  }
}

async function persistCandidateVideo(options: {
  targetId: string;
  clientId: string | null;
  scanRunId: string | null;
  searchId: string | null;
  candidate: DiscoveredVideoCandidate;
}): Promise<{ id: string; inserted: boolean }> {
  const admin = createAdminSupabaseClient();

  // SN-4: reuse the item within the same tenant when already discovered, so
  // separate customer workspaces stay completely isolated under RLS.
  let existingQuery = admin
    .from("discovered_videos")
    .select("id")
    .eq("platform", options.candidate.platform)
    .eq("platform_video_id", options.candidate.platformVideoId);
  existingQuery = options.clientId
    ? existingQuery.eq("client_id", options.clientId)
    : existingQuery.is("client_id", null);
  const { data: existingByPlatformId } = await existingQuery.maybeSingle();

  let itemId: string;
  let inserted = false;

  if (existingByPlatformId) {
    itemId = existingByPlatformId.id;
    await admin
      .from("discovered_videos")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", itemId);
  } else {
    const { data: existingByUrl } = await admin
      .from("discovered_videos")
      .select("id")
      .eq("normalized_url", options.candidate.normalizedUrl)
      .limit(1)
      .maybeSingle();

    const { data: created, error } = await admin
      .from("discovered_videos")
      .insert({
        target_id: options.targetId,
        client_id: options.clientId,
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

    if (error || !created) {
      throw new Error(error?.message ?? "Failed to persist discovered video.");
    }
    itemId = created.id;
    inserted = true;
  }

  // Link the stored item to the search that found it (SN-4).
  if (options.searchId) {
    await linkContentItemToSearch(admin, {
      contentItemId: itemId,
      searchId: options.searchId,
      scanRunId: options.scanRunId,
    });
  }

  return { id: itemId, inserted };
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
  /** Search (Sprint 1 config) to attribute the run and its items to (SN-4). */
  searchId?: string | null;
  /** Pre-created scan run to execute (Sprint 3: the API records the run on enqueue). */
  scanRunId?: string | null;
}): Promise<ScanExecutionSummary> {
  const admin = createAdminSupabaseClient();

  // Resolve the owning client so the run and its items are tenant-scoped.
  const { data: target, error: targetError } = await admin
    .from("targets")
    .select("client_id, slug")
    .eq("id", options.targetId)
    .maybeSingle();
  if (targetError) throw new Error(targetError.message);
  const clientId = target?.client_id ?? null;

  // Attribute the run to an explicit search, else the client's active search.
  let searchId = options.searchId ?? null;
  let searchConfig: SearchConfigRow | null = null;
  if (searchId) {
    if (!clientId) {
      throw new Error("A search can only be scanned through a client-owned target.");
    }
    const { data, error: searchError } = await admin
      .from("search")
      .select(
        "id, client_id, name, category, keywords, approved_variants, exclusion_keywords, monitored_names, metadata, schedule, interval_hours, status",
      )
      .eq("id", searchId)
      .eq("client_id", clientId)
      .maybeSingle();
    if (searchError || !data) {
      throw new Error(searchError?.message ?? "Search does not belong to this client.");
    }
    searchConfig = data;
  } else if (clientId) {
    const { data: searches, error: searchError } = await admin
      .from("search")
      .select(
        "id, client_id, name, category, keywords, approved_variants, exclusion_keywords, monitored_names, metadata, schedule, interval_hours, status",
      )
      .eq("client_id", clientId)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(2);
    if (searchError) throw new Error(searchError.message);
    if ((searches ?? []).length > 1) {
      throw new Error("Specify a searchId when the client has multiple active searches.");
    }
    searchId = searches?.[0]?.id ?? null;
    searchConfig = searches?.[0] ?? null;
  }

  const billedWorkspace = await isBilledUserWorkspace(admin, clientId);

  // Honour the per-platform connector config (SN-2 pause, SN-7 rate/quota).
  let connectorConfig: ConnectorConfigRow | null = null;
  try {
    const configs = await loadConnectorConfigs(admin);
    connectorConfig = configs.get(options.platform) ?? null;
  } catch (error) {
    logger.warn("Connector config unavailable; defaulting to enabled", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  // Reuse the run the API pre-recorded (so Screen B2 has a stable id to poll),
  // else create one for callers that enqueue straight into the worker.
  let scanRunId = options.scanRunId ?? null;
  if (scanRunId) {
    await admin
      .from("scan_runs")
      .update({ status: "running", started_at: new Date().toISOString() })
      .eq("id", scanRunId);
  } else {
    const { data: scanRun, error: scanCreateError } = await admin
      .from("scan_runs")
      .insert({
        target_id: options.targetId,
        client_id: clientId,
        search_id: searchId,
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
    scanRunId = scanRun.id;
  }

  // A paused connector stops only its own platform (exit criterion).
  if (!isConnectorEnabled(connectorConfig)) {
    const message = `Connector for platform "${options.platform}" is paused.`;
    await admin
      .from("scan_runs")
      .update({ status: "cancelled", error_message: message, completed_at: new Date().toISOString() })
      .eq("id", scanRunId);
    return {
      scanRunId,
      platform: options.platform,
      status: "cancelled",
      queriesAttempted: 0,
      queriesExecuted: 0,
      itemsFetched: 0,
      videosDiscovered: 0,
      duplicatesSkipped: 0,
      costUnits: 0,
      quotaUnitsUsed: 0,
      errors: [{ query: "*", message }],
    };
  }

  if (billedWorkspace && clientId) {
    try {
      const entitlements = await getWorkspaceEntitlements(admin, clientId);
      assertScanAllowed(entitlements, {
        platform: options.platform,
        triggerType: options.triggerType,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Subscription or token check failed.";
      await admin
        .from("scan_runs")
        .update({
          status: "failed",
          error_message: message,
          completed_at: new Date().toISOString(),
        })
        .eq("id", scanRunId);
      if (searchConfig) {
        await admin
          .from("search")
          .update({
            last_run_at: new Date().toISOString(),
            last_run_status: "failed",
            last_run_error: message,
          })
          .eq("id", searchConfig.id);
      }
      return {
        scanRunId,
        platform: options.platform,
        status: "failed",
        queriesAttempted: 0,
        queriesExecuted: 0,
        itemsFetched: 0,
        videosDiscovered: 0,
        duplicatesSkipped: 0,
        costUnits: 0,
        quotaUnitsUsed: 0,
        errors: [{ query: "*", message }],
      };
    }
  }

  const connector = getConnector(options.platform);

  if (!connector || !connector.supports("searchPosts")) {
    const message = `Platform "${options.platform}" does not support automated search.`;
    await admin
      .from("scan_runs")
      .update({ status: "failed", error_message: message, completed_at: new Date().toISOString() })
      .eq("id", scanRunId);

    return {
      scanRunId,
      platform: options.platform,
      status: "failed",
      queriesAttempted: 0,
      queriesExecuted: 0,
      itemsFetched: 0,
      videosDiscovered: 0,
      duplicatesSkipped: 0,
      costUnits: 0,
      quotaUnitsUsed: 0,
      errors: [{ query: "*", message }],
    };
  }

  const connectorHealth = await connector.healthCheck().catch(() => null);
  const missingIgSearchId =
    options.platform === "instagram" && !process.env.META_IG_USER_ID?.trim();
  if ((connectorHealth && !connectorHealth.ready) || missingIgSearchId) {
    const message = missingIgSearchId
      ? "Instagram hashtag search requires META_IG_USER_ID to be configured (direct Reel URL intake still works)."
      : connectorHealth?.details ||
        `Platform "${options.platform}" credentials are not configured on the server.`;
    await admin
      .from("scan_runs")
      .update({ status: "failed", error_message: message, completed_at: new Date().toISOString() })
      .eq("id", scanRunId);
    if (searchConfig) {
      await admin
        .from("search")
        .update({
          last_run_at: new Date().toISOString(),
          last_run_status: "failed",
          last_run_error: message,
        })
        .eq("id", searchConfig.id);
    }

    return {
      scanRunId,
      platform: options.platform,
      status: "failed",
      queriesAttempted: 0,
      queriesExecuted: 0,
      itemsFetched: 0,
      videosDiscovered: 0,
      duplicatesSkipped: 0,
      costUnits: 0,
      quotaUnitsUsed: 0,
      errors: [{ query: "*", message }],
    };
  }

  // Plan the queries: a Search's terms + approved variants (Sprint 3), falling
  // back to the legacy per-target search_queries rows. Instagram uses hashtag
  // queries rather than boolean expressions.
  let plan: PlannedQuery[];
  if (searchConfig) {
    const plannedTexts =
      options.platform === "instagram"
        ? buildInstagramHashtagQueries(searchConfig)
        : buildSearchQueryTexts(searchConfig);
    plan = plannedTexts.map((text) => ({
      rowId: null,
      text,
      includeShorts: false,
      lastRunAt: null,
    }));
    if (options.maxQueriesPerRun) plan = plan.slice(0, options.maxQueriesPerRun);
  } else {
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

    plan = (queries ?? []).map((row) => ({
      rowId: row.id,
      text: row.query_text,
      includeShorts: row.include_shorts,
      lastRunAt: row.last_run_at,
    }));
  }

  const limiter = new TokenBucketRateLimiter((platform) =>
    resolveRateLimitPerMinute(platform === options.platform ? connectorConfig : null),
  );

  let queriesAttempted = 0;
  let queriesExecuted = 0;
  let itemsFetched = 0;
  let videosDiscovered = 0;
  let duplicatesSkipped = 0;
  let filteredIrrelevantCount = 0;
  let filteredNormalCount = 0;
  let filteredByExclusionCount = 0;
  let quotaUnitsUsed = 0;
  const errors: Array<{ query: string; message: string }> = [];
  const effectiveOrder = options.order ?? (options.incremental ? "date" : "relevance");

  const searchContextNotes =
    searchConfig?.metadata &&
    typeof searchConfig.metadata === "object" &&
    !Array.isArray(searchConfig.metadata) &&
    typeof (searchConfig.metadata as Record<string, unknown>).contextNotes === "string"
      ? ((searchConfig.metadata as Record<string, unknown>).contextNotes as string)
      : undefined;

  for (const plannedQuery of plan) {
    try {
      const publishedAfter =
        options.incremental && plannedQuery.lastRunAt
          ? new Date(
              new Date(plannedQuery.lastRunAt).getTime() - 15 * 60 * 1000,
            ).toISOString()
          : undefined;

      // Throttle to the platform's per-minute allowance (SN-2).
      await acquireConnectorSlot(limiter, options.platform);

      queriesAttempted += 1;
      const searchResult = await connector.searchPosts({
        query: plannedQuery.text,
        platform: options.platform,
        includeShorts: plannedQuery.includeShorts,
        maxResults: options.maxResultsPerQuery,
        maxPages: options.maxPages ?? (options.incremental ? 2 : 1),
        order: effectiveOrder,
        publishedAfter,
      });

      if (billedWorkspace && clientId) {
        try {
          await consumeUsageCredits(admin, {
            clientId,
            userId: options.triggeredBy,
            tokens: TOKEN_COSTS.SCAN_QUERY_TOKENS,
            queries: TOKEN_COSTS.SCAN_QUERY_UNITS,
            action: "scan.query",
            referenceType: "scan_run",
            referenceId: scanRunId,
            metadata: { platform: options.platform, query: plannedQuery.text },
          });
        } catch (creditError) {
          const message =
            creditError instanceof Error ? creditError.message : "Usage credit limit reached.";
          errors.push({ query: plannedQuery.text, message });
          break;
        }
      }

      queriesExecuted += 1;

      quotaUnitsUsed += searchResult.quotaUnitsUsed;
      itemsFetched += searchResult.candidates.length;

      const nonOfficialCandidates = searchResult.candidates.filter((candidate) => {
        const rawMeta =
          candidate.rawMetadata && typeof candidate.rawMetadata === "object"
            ? (candidate.rawMetadata as { channelHandle?: string | null })
            : null;
        if (
          isOfficialChannelForTarget(target?.slug ?? "", {
            channelId: candidate.channelId,
            channelName: candidate.channelName,
            channelHandle: rawMeta?.channelHandle ?? null,
          })
        ) {
          duplicatesSkipped += 1;
          return false;
        }
        return true;
      });

      const screened = await screenDiscoveryCandidatesWithSarvam({
        candidates: nonOfficialCandidates,
        targetName: searchConfig?.name ?? target?.slug ?? "Target",
        monitoredNames:
          searchConfig?.monitored_names && searchConfig.monitored_names.length > 0
            ? searchConfig.monitored_names
            : searchConfig?.name
              ? [searchConfig.name]
              : [],
        category: searchConfig?.category ?? "defamation",
        contextNotes: searchContextNotes,
        exclusionKeywords: searchConfig?.exclusion_keywords ?? [],
      });

      filteredIrrelevantCount += screened.filteredIrrelevantCount;
      filteredNormalCount += screened.filteredNormalCount;
      filteredByExclusionCount += screened.filteredByExclusionCount;

      for (const candidate of screened.kept) {
        const saved = await persistCandidateVideo({
          targetId: options.targetId,
          clientId,
          scanRunId,
          searchId,
          candidate,
        });
        const extractionJob = buildExtractionJobInput({
          contentItemId: saved.id,
          searchId,
          clientId,
          scanRunId,
        });
        if (saved.inserted) {
          if (extractionJob) await enqueueJob(admin, extractionJob);
          videosDiscovered += 1;
        } else {
          duplicatesSkipped += 1;
        }
      }

      // Only legacy search_queries rows carry a last-run stamp.
      if (plannedQuery.rowId) {
        await admin
          .from("search_queries")
          .update({ last_run_at: new Date().toISOString() })
          .eq("id", plannedQuery.rowId);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Query execution failed";
      logger.warn("Discovery query failed", {
        scanRunId,
        query: plannedQuery.text,
        error: message,
      });
      errors.push({ query: plannedQuery.text, message });
    }
  }

  const finalStatus = discoveryRunStatus(queriesExecuted, errors.length);

  await admin
    .from("scan_runs")
    .update({
      status: finalStatus,
      queries_executed: queriesExecuted,
      videos_discovered: videosDiscovered,
      items_fetched: itemsFetched,
      cost_units: quotaUnitsUsed,
      error_message:
        errors.length > 0 ? errors.map((e) => `${e.query}: ${e.message}`).join(" | ") : null,
      diagnostics: {
        searchId,
        duplicatesSkipped,
        filteredIrrelevantCount,
        filteredNormalCount,
        filteredByExclusionCount,
        quotaUnitsUsed,
        order: effectiveOrder,
        queriesAttempted,
        queriesExecuted,
        errors,
      } as Json,
      completed_at: new Date().toISOString(),
    })
    .eq("id", scanRunId);

  if (searchConfig) {
    const completedAt = new Date();
    await admin
      .from("search")
      .update({
        last_run_at: completedAt.toISOString(),
        last_run_status: finalStatus,
        last_run_error:
          errors.length > 0 ? errors.map((e) => `${e.query}: ${e.message}`).join(" | ") : null,
        next_run_at: computeNextRunAt(
          searchConfig.schedule,
          searchConfig.interval_hours,
          searchConfig.status,
          completedAt,
        ),
      })
      .eq("id", searchConfig.id);
  }

  return {
    scanRunId,
    platform: options.platform,
    status: finalStatus,
    queriesAttempted,
    queriesExecuted,
    itemsFetched,
    videosDiscovered,
    duplicatesSkipped,
    costUnits: quotaUnitsUsed,
    quotaUnitsUsed,
    errors,
  };
}

export async function submitManualVideoUrl(options: {
  targetId: string;
  url: string;
  title?: string;
  notes?: string;
  searchId?: string;
}): Promise<{ id: string; inserted: boolean; candidate: DiscoveredVideoCandidate }> {
  const parsed = parseVideoUrl(options.url);
  const admin = createAdminSupabaseClient();

  const { data: target } = await admin
    .from("targets")
    .select("client_id")
    .eq("id", options.targetId)
    .maybeSingle();
  const clientId = target?.client_id ?? null;

  let searchId = options.searchId ?? null;
  if (!searchId && clientId) {
    const { data: search } = await admin
      .from("search")
      .select("id")
      .eq("client_id", clientId)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    searchId = search?.id ?? null;
  }

  let candidate: DiscoveredVideoCandidate | null = null;

  // Enrich the pasted link through its platform connector (SN-1/SN-6). Any
  // failure falls back to the manual candidate so intake never blocks.
  if (parsed.platform !== "manual") {
    const connector = getConnector(parsed.platform);
    if (connector && connector.supports("fetchPost")) {
      try {
        const health = await connector.healthCheck();
        if (health.ready) {
          candidate = await connector.fetchPost(parsed.canonicalUrl);
        }
      } catch (error) {
        logger.warn("Manual intake metadata lookup fell back to manual candidate", {
          platform: parsed.platform,
          url: parsed.canonicalUrl,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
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
    clientId,
    scanRunId: null,
    searchId,
    candidate,
  });
  const extractionJob = buildExtractionJobInput({
    contentItemId: saved.id,
    searchId,
    clientId,
    scanRunId: null,
  });
  if (extractionJob) await enqueueJob(admin, extractionJob);

  return {
    id: saved.id,
    inserted: saved.inserted,
    candidate,
  };
}

