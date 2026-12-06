import fs from "node:fs/promises";
import path from "node:path";
import { getEnvironmentStatus, getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import {
  mapToExportRows,
  queryFilteredDiscoveries,
} from "@/modules/discovery/queries";
import {
  runDiscoveryScan,
  type ScanExecutionSummary,
} from "@/modules/discovery/service";
import { buildCsvString } from "@/modules/export/formatter";
import {
  syncOrmTrackerToGoogleDrive,
  type GoogleSyncReport,
} from "@/modules/export/google-drive-sync";
import { recordGoogleSyncResult } from "@/modules/export/google-sync-status";
import { buildOrmTrackerXlsxBuffer } from "@/modules/export/orm-tracker";
import { analyzePendingVideosForTarget } from "@/modules/pipeline/analyze-video";
import {
  refreshVideoStats,
  type RefreshStatsSummary,
} from "@/modules/stats/refresh";

const logger = createLogger("monitoring-runner");

let activeCyclePromise: Promise<MonitoringCycleReport> | null = null;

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
    super("A monitoring cycle is already running in this process.");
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
    // Best-effort: if the guard row cannot be read, do not block the cycle.
    return true;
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

  return !updateError;
}

async function releaseCycleLease(targetId: string): Promise<void> {
  const admin = createAdminSupabaseClient();
  const { data: target } = await admin
    .from("targets")
    .select("metadata")
    .eq("id", targetId)
    .single();

  const metadata = target?.metadata;
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    return;
  }

  const nextMetadata = { ...(metadata as Record<string, unknown>) };
  if (!(CYCLE_LEASE_METADATA_KEY in nextMetadata)) {
    return;
  }
  delete nextMetadata[CYCLE_LEASE_METADATA_KEY];

  await admin
    .from("targets")
    .update({ metadata: nextMetadata as Json })
    .eq("id", targetId);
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
      await releaseCycleLease(leaseTargetId).catch(() => undefined);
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
    logger.warn(
      "Skipped monitoring cycle: another process holds an active DB lease",
      { targetId: target.id, target: target.slug },
    );
    throw new MonitoringCycleInProgressError();
  }
  activeLeaseTargetId = target.id;

  const scans: ScanExecutionSummary[] = [];

  if (envStatus.youtubeConfigured) {
    const ytScan = await runDiscoveryScan({
      targetId: target.id,
      platform: "youtube",
      maxResultsPerQuery: options?.maxResultsPerQuery ?? 10,
      maxQueriesPerRun:
        options?.maxQueriesPerRun ?? env.YOUTUBE_MAX_QUERIES_PER_CYCLE,
      order: "date",
      triggeredBy: null,
      triggerType: "scheduled",
      incremental: true,
    });
    scans.push(ytScan);
  } else {
    logger.info("Skipping YouTube scheduled scan: YOUTUBE_DATA_API_KEY not set");
  }

  if (envStatus.metaConfigured && process.env.META_IG_USER_ID?.trim()) {
    const igScan = await runDiscoveryScan({
      targetId: target.id,
      platform: "instagram",
      maxResultsPerQuery: options?.maxResultsPerQuery ?? 10,
      maxQueriesPerRun: options?.maxQueriesPerRun,
      triggeredBy: null,
      triggerType: "scheduled",
      incremental: true,
    });
    scans.push(igScan);
  } else {
    logger.info(
      "Skipping Instagram automated hashtag scan: META_ACCESS_TOKEN or META_IG_USER_ID not set",
    );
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

  if (envStatus.sarvamConfigured || envStatus.openaiConfigured || envStatus.geminiConfigured) {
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
      "Neither SARVAM_API_KEY, OPENAI_API_KEY, nor GEMINI_API_KEY is configured.";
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
  const xlsxBuffer = await buildOrmTrackerXlsxBuffer(allTargetItems);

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

