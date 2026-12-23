import fs from "node:fs/promises";
import path from "node:path";
import { getEnvironmentStatus, getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";
import {
  mapToExportRows,
  queryFilteredDiscoveries,
} from "@/modules/discovery/queries";
import {
  ensureClientTarget,
  runDiscoveryScan,
  type ScanExecutionSummary,
} from "@/modules/discovery/service";
import {
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { TOKEN_COSTS } from "@/modules/billing/pricing";
import { buildCsvString } from "@/modules/export/formatter";
import {
  syncOrmTrackerToGoogleDrive,
  type GoogleSyncReport,
} from "@/modules/export/google-drive-sync";
import { recordGoogleSyncResult } from "@/modules/export/google-sync-status";
import { buildOrmTrackerXlsxBuffer } from "@/modules/export/orm-tracker";
import { analyzePendingVideosForTarget } from "@/modules/pipeline/analyze-video";
import { SourcePlatformSchema } from "@/modules/providers/types";
import {
  refreshVideoStats,
  type RefreshStatsSummary,
} from "@/modules/stats/refresh";

const logger = createLogger("monitoring-runner");

let activeCyclePromise: Promise<MonitoringCycleReport> | null = null;
let activeScheduledCyclesPromise: Promise<MonitoringCyclesReport> | null = null;

// Cross-process guard: while a cycle runs we stamp a lease onto the target's
// metadata so concurrent cron/worker invocations in separate processes can see
// an in-flight cycle and skip it. The in-process promise below still guards the
// common single-process case. This is best-effort, not a true distributed lock.
const CYCLE_LEASE_STALE_MS = 30 * 60 * 1000;
const CYCLE_LEASE_METADATA_KEY = "monitoringCycleLease";
let activeLeaseTargetId: string | null = null;

export function isMonitoringCycleRunning(): boolean {
  return activeCyclePromise !== null;
}

export class MonitoringCycleInProgressError extends Error {
  constructor() {
    super("A monitoring cycle is already in progress.");
    this.name = "MonitoringCycleInProgressError";
  }
}

export interface MonitoringCycleReport {
  targetId: string;
  targetName: string;
  startedAt: string;
  completedAt: string;
  scans: ScanExecutionSummary[];
  analysis: {
    processed: number;
    succeeded: number;
    skippedDuplicates: number;
    recoveredStale: number;
    newlyFlaggedAdverseCount: number;
    failedCount: number;
    skippedReason?: string;
  };
  exportSnapshot: {
    adverseCount: number;
    csvStoragePath: string | null;
    xlsxStoragePath: string | null;
    localCsvPath: string | null;
    localXlsxPath: string | null;
  };
  googleSync: GoogleSyncReport | null;
  alertSent: boolean;
  statsRefresh: RefreshStatsSummary | null;
}

export interface MonitoringCyclesReport {
  startedAt: string;
  completedAt: string;
  cycles: MonitoringCycleReport[];
  skippedTargets: Array<{ targetId: string; targetSlug: string }>;
  failures: Array<{ targetId: string; targetSlug: string; error: string }>;
}

type ScheduledSearchRow = Pick<
  Database["public"]["Tables"]["search"]["Row"],
  "id" | "status" | "schedule" | "interval_hours" | "platforms"
>;
type ScanRunScheduleRow = Pick<
  Database["public"]["Tables"]["scan_runs"]["Row"],
  "search_id" | "created_at"
>;

export function selectDueScheduledSearches(
  searches: ScheduledSearchRow[],
  runs: ScanRunScheduleRow[],
  now: Date = new Date(),
): ScheduledSearchRow[] {
  const latestRunAt = new Map<string, number>();
  for (const run of runs) {
    if (!run.search_id) continue;
    const timestamp = Date.parse(run.created_at);
    if (!Number.isFinite(timestamp)) continue;
    latestRunAt.set(
      run.search_id,
      Math.max(latestRunAt.get(run.search_id) ?? Number.NEGATIVE_INFINITY, timestamp),
    );
  }

  return searches.filter((search) => {
    if (search.status !== "active" || search.schedule === "manual") return false;
    const intervalHours =
      search.interval_hours ?? (search.schedule === "weekly" ? 24 * 7 : 24);
    const lastRun = latestRunAt.get(search.id);
    return lastRun === undefined || now.getTime() - lastRun >= intervalHours * 60 * 60 * 1000;
  });
}

export async function runScheduledMonitoringCycles(options?: {
  maxResultsPerQuery?: number;
  maxQueriesPerRun?: number;
  analyzeLimit?: number;
  exportOutputDir?: string;
}): Promise<MonitoringCyclesReport> {
  if (activeScheduledCyclesPromise) return activeScheduledCyclesPromise;
  const runPromise = executeScheduledMonitoringCycles(options);
  activeScheduledCyclesPromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (activeScheduledCyclesPromise === runPromise) {
      activeScheduledCyclesPromise = null;
    }
  }
}

async function executeScheduledMonitoringCycles(options?: {
  maxResultsPerQuery?: number;
  maxQueriesPerRun?: number;
  analyzeLimit?: number;
  exportOutputDir?: string;
}): Promise<MonitoringCyclesReport> {
  const startedAt = new Date().toISOString();
  const admin = createAdminSupabaseClient();
  const { data: clients, error: clientsError } = await admin
    .from("clients")
    .select("id")
    .eq("status", "active");
  if (clientsError) throw new Error(clientsError.message);

  const activeClientIds = (clients ?? []).map((client) => client.id);
  if (activeClientIds.length > 0) {
    const [{ data: existingTargets, error: existingTargetsError }, { data: activeSearches, error: searchesError }] =
      await Promise.all([
        admin.from("targets").select("client_id").in("client_id", activeClientIds),
        admin
          .from("search")
          .select("client_id, schedule")
          .in("client_id", activeClientIds)
          .eq("status", "active"),
      ]);
    if (existingTargetsError) throw new Error(existingTargetsError.message);
    if (searchesError) throw new Error(searchesError.message);

    const clientsWithTargets = new Set(
      (existingTargets ?? []).flatMap((target) => target.client_id ? [target.client_id] : []),
    );
    const scheduledClientIds = new Set(
      (activeSearches ?? [])
        .filter((search) => search.schedule !== "manual")
        .map((search) => search.client_id),
    );
    for (const clientId of scheduledClientIds) {
      if (!clientsWithTargets.has(clientId)) {
        await ensureClientTarget(admin, clientId);
      }
    }
  }

  const { data: targets, error: targetsError } = await admin
    .from("targets")
    .select("id, slug, client_id")
    .eq("is_active", true)
    .order("created_at", { ascending: true });
  if (targetsError) throw new Error(targetsError.message);

  const activeClientIdSet = new Set(activeClientIds);
  const seenClientIds = new Set<string>();
  const eligibleTargets = (targets ?? []).filter((target) => {
    if (target.client_id === null) return true;
    if (!activeClientIdSet.has(target.client_id) || seenClientIds.has(target.client_id)) {
      return false;
    }
    seenClientIds.add(target.client_id);
    return true;
  });
  const cycles: MonitoringCycleReport[] = [];
  const skippedTargets: MonitoringCyclesReport["skippedTargets"] = [];
  const failures: MonitoringCyclesReport["failures"] = [];

  for (const target of eligibleTargets) {
    try {
      cycles.push(await runMonitoringCycle({ ...options, targetId: target.id }));
    } catch (error) {
      if (error instanceof MonitoringCycleInProgressError) {
        skippedTargets.push({ targetId: target.id, targetSlug: target.slug });
        logger.info("Skipped scheduled monitoring cycle because a cycle is already active", {
          targetId: target.id,
          target: target.slug,
        });
        continue;
      }
      const message = error instanceof Error ? error.message : "Monitoring cycle failed.";
      failures.push({ targetId: target.id, targetSlug: target.slug, error: message });
      logger.error("Scheduled monitoring cycle failed for target", {
        targetId: target.id,
        target: target.slug,
        error: message,
      });
    }
  }

  return {
    startedAt,
    completedAt: new Date().toISOString(),
    cycles,
    skippedTargets,
    failures,
  };
}

function readLeaseStartedAt(metadata: Json): number | null {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    return null;
  }
  const lease = (metadata as Record<string, unknown>)[CYCLE_LEASE_METADATA_KEY];
  if (typeof lease !== "object" || lease === null || Array.isArray(lease)) {
    return null;
  }
  const startedAt = (lease as Record<string, unknown>).startedAt;
  if (typeof startedAt !== "string") {
    return null;
  }
  const parsed = Date.parse(startedAt);
  return Number.isFinite(parsed) ? parsed : null;
}

async function acquireCycleLease(targetId: string): Promise<boolean> {
  const admin = createAdminSupabaseClient();
  const { data: target, error } = await admin
    .from("targets")
    .select("metadata")
    .eq("id", targetId)
    .single();

  if (error || !target) {
    throw new Error(error?.message ?? `Target ${targetId} not found while acquiring its cycle lease.`);
  }

  const metadata = target.metadata;
  const leaseStartedAt = readLeaseStartedAt(metadata);
  if (leaseStartedAt !== null && Date.now() - leaseStartedAt < CYCLE_LEASE_STALE_MS) {
    return false;
  }

  const base =
    typeof metadata === "object" && metadata !== null && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>)
      : {};
  const nextMetadata: Record<string, unknown> = {
    ...base,
    [CYCLE_LEASE_METADATA_KEY]: {
      startedAt: new Date().toISOString(),
      pid: process.pid,
    },
  };

  const { error: updateError } = await admin
    .from("targets")
    .update({ metadata: nextMetadata as Json })
    .eq("id", targetId);

  if (updateError) {
    throw new Error(`Failed to write monitoring cycle lease: ${updateError.message}`);
  }
  return true;
}

async function releaseCycleLease(targetId: string): Promise<void> {
  const admin = createAdminSupabaseClient();
  const { data: target, error: readError } = await admin
    .from("targets")
    .select("metadata")
    .eq("id", targetId)
    .single();

  if (readError || !target) {
    throw new Error(readError?.message ?? `Target ${targetId} not found while releasing its cycle lease.`);
  }
  const metadata = target?.metadata;
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    return;
  }

  const nextMetadata = { ...(metadata as Record<string, unknown>) };
  if (!(CYCLE_LEASE_METADATA_KEY in nextMetadata)) {
    return;
  }
  delete nextMetadata[CYCLE_LEASE_METADATA_KEY];

  const { error: updateError } = await admin
    .from("targets")
    .update({ metadata: nextMetadata as Json })
    .eq("id", targetId);
  if (updateError) throw new Error(updateError.message);
}

export async function runMonitoringCycle(options?: {
  targetId?: string;
  maxResultsPerQuery?: number;
  maxQueriesPerRun?: number;
  analyzeLimit?: number;
  exportOutputDir?: string;
}): Promise<MonitoringCycleReport> {
  if (activeCyclePromise) {
    throw new MonitoringCycleInProgressError();
  }

  const runPromise = executeMonitoringCycle(options);
  activeCyclePromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (activeCyclePromise === runPromise) {
      activeCyclePromise = null;
    }
    const leaseTargetId = activeLeaseTargetId;
    activeLeaseTargetId = null;
    if (leaseTargetId) {
      await releaseCycleLease(leaseTargetId).catch((error) => {
        logger.warn("Failed to release monitoring cycle lease", {
          targetId: leaseTargetId,
          error: error instanceof Error ? error.message : "unknown",
        });
      });
    }
  }
}

async function executeMonitoringCycle(options?: {
  targetId?: string;
  maxResultsPerQuery?: number;
  maxQueriesPerRun?: number;
  analyzeLimit?: number;
  exportOutputDir?: string;
}): Promise<MonitoringCycleReport> {
  const startedAt = new Date().toISOString();
  const env = getServerEnv();
  const envStatus = getEnvironmentStatus();
  const admin = createAdminSupabaseClient();

  const { data: target, error: targetError } = options?.targetId
    ? await admin
      .from("targets")
      .select("*")
      .eq("id", options.targetId)
      .single()
    : await admin
      .from("targets")
      .select("*")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .single();

  if (targetError || !target) {
    throw new Error(targetError?.message ?? "No active target profile found.");
  }

  const leaseAcquired = await acquireCycleLease(target.id);
  if (!leaseAcquired) {
    logger.info("Skipped monitoring cycle because another process holds an active DB lease", {
      targetId: target.id,
      target: target.slug,
    });
    throw new MonitoringCycleInProgressError();
  }
  activeLeaseTargetId = target.id;

  const scans: ScanExecutionSummary[] = [];
  let configuredSearches: Database["public"]["Tables"]["search"]["Row"][] = [];
  if (target.client_id) {
    const { data, error } = await admin
      .from("search")
      .select("*")
      .eq("client_id", target.client_id);
    if (error) throw new Error(error.message);
    configuredSearches = data ?? [];
  }
  const activeSearches = configuredSearches.filter((search) => search.status === "active");

  if (configuredSearches.length > 0) {
    const scheduledCandidates = activeSearches.filter((search) => search.schedule !== "manual");
    if (scheduledCandidates.length > 0) {
      const { data: scanRuns, error: scanRunsError } = await admin
        .from("scan_runs")
        .select("search_id, created_at")
        .in("search_id", scheduledCandidates.map((search) => search.id))
        .order("created_at", { ascending: false });
      if (scanRunsError) throw new Error(scanRunsError.message);

      const dueSearches = selectDueScheduledSearches(scheduledCandidates, scanRuns ?? []);
      const billedWorkspace = await isBilledUserWorkspace(admin, target.client_id);
      const entitlements = billedWorkspace && target.client_id
        ? await getWorkspaceEntitlements(admin, target.client_id)
        : null;

      for (const search of dueSearches) {
        if (entitlements) {
          if (!entitlements.subscriptionActive || !entitlements.plan.features.autoAgents) {
            await admin
              .from("search")
              .update({
                last_run_status: "skipped_subscription",
                last_run_error: "Active Pro Monitor subscription required for auto-running agents.",
              })
              .eq("id", search.id);
            continue;
          }
          if (
            entitlements.queryBalance < TOKEN_COSTS.SCAN_QUERY_UNITS ||
            entitlements.tokenBalance < TOKEN_COSTS.SCAN_QUERY_TOKENS
          ) {
            await admin
              .from("search")
              .update({
                last_run_status: "skipped_insufficient_credits",
                last_run_error: "Insufficient tokens or monthly queries remaining.",
              })
              .eq("id", search.id);
            continue;
          }
        }

        for (const platformName of search.platforms) {
          const parsedPlatform = SourcePlatformSchema.safeParse(platformName);
          if (!parsedPlatform.success) {
            throw new Error(`Search ${search.id} has unsupported platform "${platformName}".`);
          }
          const platform = parsedPlatform.data;
          if (platform === "youtube" && !envStatus.youtubeConfigured) {
            logger.info("Skipping scheduled search: YouTube API is not configured", {
              searchId: search.id,
            });
            continue;
          }
          if (
            (platform === "instagram" || platform === "facebook") &&
            !envStatus.metaConfigured
          ) {
            logger.info("Skipping scheduled search: Meta API is not configured", {
              searchId: search.id,
              platform,
            });
            continue;
          }

          scans.push(await runDiscoveryScan({
            targetId: target.id,
            searchId: search.id,
            platform,
            maxResultsPerQuery: options?.maxResultsPerQuery ?? 10,
            maxQueriesPerRun:
              options?.maxQueriesPerRun ??
              (platform === "youtube" ? env.YOUTUBE_MAX_QUERIES_PER_CYCLE : 1),
            order: "date",
            triggeredBy: null,
            triggerType: "scheduled",
            incremental: true,
          }));
        }
      }
    }
  } else {
    if (envStatus.youtubeConfigured) {
      scans.push(await runDiscoveryScan({
        targetId: target.id,
        platform: "youtube",
        maxResultsPerQuery: options?.maxResultsPerQuery ?? 10,
        maxQueriesPerRun:
          options?.maxQueriesPerRun ?? env.YOUTUBE_MAX_QUERIES_PER_CYCLE,
        order: "date",
        triggeredBy: null,
        triggerType: "scheduled",
        incremental: true,
      }));
    } else {
      logger.info("Skipping YouTube scheduled scan: YOUTUBE_DATA_API_KEY not set");
    }

    if (envStatus.metaConfigured && process.env.META_IG_USER_ID?.trim()) {
      scans.push(await runDiscoveryScan({
        targetId: target.id,
        platform: "instagram",
        maxResultsPerQuery: options?.maxResultsPerQuery ?? 10,
        maxQueriesPerRun: options?.maxQueriesPerRun,
        triggeredBy: null,
        triggerType: "scheduled",
        incremental: true,
      }));
    } else {
      logger.info(
        "Skipping Instagram automated hashtag scan: META_ACCESS_TOKEN or META_IG_USER_ID not set",
      );
    }
  }

  let analysisSummary: MonitoringCycleReport["analysis"] = {
    processed: 0,
    succeeded: 0,
    skippedDuplicates: 0,
    recoveredStale: 0,
    newlyFlaggedAdverseCount: 0,
    failedCount: 0,
  };
  let newlyFlaggedAdverse: Array<{
    videoId: string;
    category: string;
    title: string;
    canonicalUrl: string;
    summary: string;
  }> = [];

  if (configuredSearches.length > 0) {
    analysisSummary.skippedReason =
      "Search-scoped scans are analyzed by the discovery queue.";
  } else if (envStatus.sarvamConfigured) {
    const res = await analyzePendingVideosForTarget({
      targetId: target.id,
      limit: options?.analyzeLimit ?? 30,
      maxRetries: env.MAX_ANALYSIS_RETRIES,
      staleAfterMinutes: env.STALE_JOB_TIMEOUT_MINUTES,
    });
    newlyFlaggedAdverse = res.newlyFlaggedAdverse;
    analysisSummary = {
      processed: res.processed,
      succeeded: res.succeeded,
      skippedDuplicates: res.skippedDuplicates,
      recoveredStale: res.recoveredStale,
      newlyFlaggedAdverseCount: res.newlyFlaggedAdverse.length,
      failedCount: res.failed.length,
    };

    if (scans[0] && res.succeeded > 0) {
      await admin
        .from("scan_runs")
        .update({ videos_analyzed: res.succeeded })
        .eq("id", scans[0].scanRunId);
    }
  } else {
    analysisSummary.skippedReason =
      "SARVAM_API_KEY is not configured.";
  }

  if (configuredSearches.length > 0 && scans.length === 0) {
    const completedAt = new Date().toISOString();
    logger.info("No scheduled discovery work was run for target", {
      targetId: target.id,
      target: target.slug,
    });
    return {
      targetId: target.id,
      targetName: target.primary_name,
      startedAt,
      completedAt,
      scans,
      analysis: analysisSummary,
      exportSnapshot: {
        adverseCount: 0,
        csvStoragePath: null,
        xlsxStoragePath: null,
        localCsvPath: null,
        localXlsxPath: null,
      },
      googleSync: null,
      alertSent: false,
      statsRefresh: null,
    };
  }

  // Best-effort: re-pull current view/like statistics for the target's videos
  // before building export snapshots so notices cite current numbers. A failure
  // here must never abort the cycle — the export falls back to stored stats.
  let statsRefresh: RefreshStatsSummary | null = null;
  if (envStatus.youtubeConfigured) {
    try {
      statsRefresh = await refreshVideoStats({ targetId: target.id });
    } catch (statsError) {
      logger.warn("Best-effort stats refresh before export failed", {
        error: statsError instanceof Error ? statsError.message : "unknown",
      });
    }
  }

  // Generate fresh CSV & multi-sheet ORM Tracker XLSX snapshots
  const [{ items: targetAdverseItems }, { items: allTargetItems }] =
    await Promise.all([
      queryFilteredDiscoveries(
        {
          targetId: target.id,
          adverseOnly: true,
          aboutTargetOnly: true,
          excludeDismissed: true,
          limit: 5000,
        },
        admin,
      ),
      queryFilteredDiscoveries(
        {
          targetId: target.id,
          limit: 5000,
        },
        admin,
      ),
    ]);
  const exportRows = mapToExportRows(targetAdverseItems);
  const csvContent = buildCsvString(exportRows);
  const xlsxBuffer = await buildOrmTrackerXlsxBuffer(allTargetItems, [], target.slug);

  const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
  const csvStoragePath = `reports/${target.slug}/flagged-${stamp}.csv`;
  const xlsxStoragePath = `reports/${target.slug}/flagged-${stamp}.xlsx`;

  const [{ error: csvErr }, { error: xlsxErr }] = await Promise.all([
    admin.storage
      .from("video-artifacts")
      .upload(csvStoragePath, Buffer.from(csvContent, "utf8"), {
        contentType: "text/csv; charset=utf-8",
        upsert: true,
      }),
    admin.storage
      .from("video-artifacts")
      .upload(xlsxStoragePath, xlsxBuffer, {
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        upsert: true,
      }),
  ]);

  const savedCsvPath = csvErr ? null : csvStoragePath;
  const savedXlsxPath = xlsxErr ? null : xlsxStoragePath;

  const { count: totalVideosCount } = await admin
    .from("discovered_videos")
    .select("id", { count: "exact", head: true })
    .eq("target_id", target.id);

  await admin.from("monitoring_reports").insert({
    target_id: target.id,
    scan_run_id: scans[0]?.scanRunId ?? null,
    total_videos: totalVideosCount ?? 0,
    adverse_videos: exportRows.length,
    storage_bucket: "video-artifacts",
    csv_storage_path: savedCsvPath,
    xlsx_storage_path: savedXlsxPath,
  });

  // Optional local disk export for 24/7 worker deployments
  let localCsvPath: string | null = null;
  let localXlsxPath: string | null = null;
  const outputDir = options?.exportOutputDir ?? env.EXPORT_OUTPUT_DIR;
  if (outputDir) {
    await fs.mkdir(outputDir, { recursive: true });
    localCsvPath = path.join(outputDir, `${target.slug}-flagged-latest.csv`);
    localXlsxPath = path.join(outputDir, `${target.slug}-flagged-latest.xlsx`);
    await Promise.all([
      fs.writeFile(localCsvPath, csvContent, "utf8"),
      fs.writeFile(localXlsxPath, xlsxBuffer),
    ]);
  }

  // Optional live Google Drive / Sheets ORM Tracker sync
  let googleSync: GoogleSyncReport | null = null;
  if (envStatus.googleSyncConfigured) {
    try {
      googleSync = await syncOrmTrackerToGoogleDrive({
        targetSlug: target.slug,
        targetName: target.primary_name,
        items: allTargetItems,
      });
      await recordGoogleSyncResult({
        targetId: target.id,
        targetSlug: target.slug,
        report: googleSync,
      });
    } catch (syncErr) {
      logger.warn("Google Drive/Sheets ORM sync failed", {
        error: syncErr instanceof Error ? syncErr.message : "unknown",
      });
    }
  }

  // Optional webhook notification when new adverse content is flagged
  let alertSent = false;
  if (env.ALERT_WEBHOOK_URL && newlyFlaggedAdverse.length > 0) {
    try {
      const alertRes = await fetch(env.ALERT_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "adverse_videos_detected",
          target: target.primary_name,
          count: newlyFlaggedAdverse.length,
          videos: newlyFlaggedAdverse,
          timestamp: new Date().toISOString(),
        }),
      });
      alertSent = alertRes.ok;
    } catch (alertErr) {
      logger.warn("Failed to deliver alert webhook", {
        error: alertErr instanceof Error ? alertErr.message : "unknown",
      });
    }
  }

  const completedAt = new Date().toISOString();
  logger.info("Monitoring cycle completed", {
    target: target.slug,
    scansCount: scans.length,
    adverseTotal: exportRows.length,
    newlyFlagged: newlyFlaggedAdverse.length,
  });

  return {
    targetId: target.id,
    targetName: target.primary_name,
    startedAt,
    completedAt,
    scans,
    analysis: analysisSummary,
    exportSnapshot: {
      adverseCount: exportRows.length,
      csvStoragePath: savedCsvPath,
      xlsxStoragePath: savedXlsxPath,
      localCsvPath,
      localXlsxPath,
    },
    googleSync,
    alertSent,
    statsRefresh,
  };
}

