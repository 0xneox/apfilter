import fs from "node:fs";
import path from "node:path";
import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { captureException, initTelemetry } from "@/lib/telemetry";
import { runScheduledMonitoringCycles } from "@/modules/monitoring/runner";
import { processQueueOnce } from "@/modules/queue/consumer";
import { enqueueDueSchedules } from "@/modules/export/report";

const logger = createLogger("worker-daemon");

const QUEUE_POLL_INTERVAL_MS = 5_000;
const MAX_DRAIN_PASSES_PER_BURST = 25;

function loadEnvFiles(): void {
  const candidates = [".env.local", ".env"];
  for (const filename of candidates) {
    const fullPath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(fullPath)) continue;
    try {
      if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(fullPath);
      }
    } catch (error) {
      logger.warn("Could not load env file", {
        filename,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function drainQueuesUntilIdle(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  workerId: string,
  signal: AbortSignal,
  once: boolean,
): Promise<{ processed: number; succeeded: number; failed: number }> {
  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  for (let pass = 0; pass < MAX_DRAIN_PASSES_PER_BURST; pass += 1) {
    if (signal.aborted) break;
    const summary = await processQueueOnce(admin, { workerId, limitPerQueue: 10 });
    processed += summary.processed;
    succeeded += summary.succeeded;
    failed += summary.failed;

    if (summary.processed === 0 || (once && pass >= 10)) {
      break;
    }
  }

  if (processed > 0) {
    logger.info("Processed background jobs", { processed, succeeded, failed });
  }
  return { processed, succeeded, failed };
}

async function main(): Promise<void> {
  loadEnvFiles();
  const telemetryEnabled = initTelemetry();

  const admin = createAdminSupabaseClient();
  const workerId = `worker-${process.pid}`;

  const once = process.argv.includes("--once");
  const env = getServerEnv();
  const intervalMs = env.SCAN_INTERVAL_MINUTES * 60 * 1000;
  const controller = new AbortController();

  const shutdown = (signalName: string) => {
    logger.info("Shutdown signal received; stopping worker loop", {
      signal: signalName,
    });
    controller.abort();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  logger.info("24/7 Reputation Intelligence worker started", {
    once,
    scanIntervalMinutes: env.SCAN_INTERVAL_MINUTES,
    queuePollIntervalSeconds: QUEUE_POLL_INTERVAL_MS / 1000,
    youtubeMaxQueriesPerCycle: env.YOUTUBE_MAX_QUERIES_PER_CYCLE,
    exportOutputDir: env.EXPORT_OUTPUT_DIR ?? null,
    logFilePath: env.LOG_FILE_PATH ?? null,
    telemetryEnabled,
  });

  let nextScheduledCycleAt = 0;

  while (!controller.signal.aborted) {
    const now = Date.now();
    if (now >= nextScheduledCycleAt) {
      nextScheduledCycleAt = now + intervalMs;

      try {
        const report = await runScheduledMonitoringCycles();
        logger.info("Worker scheduled monitoring batch completed", {
          targetsProcessed: report.cycles.length,
          targetsSkipped: report.skippedTargets.length,
          failures: report.failures,
          cycles: report.cycles.map((cycle) => ({
            target: cycle.targetName,
            scans: cycle.scans.map((scan) => ({
              platform: scan.platform,
              status: scan.status,
              discovered: scan.videosDiscovered,
              duplicates: scan.duplicatesSkipped,
              quota: scan.quotaUnitsUsed,
            })),
            analyzed: cycle.analysis.succeeded,
            newlyFlagged: cycle.analysis.newlyFlaggedAdverseCount,
            adverseTotal: cycle.exportSnapshot.adverseCount,
            localCsvPath: cycle.exportSnapshot.localCsvPath,
            localXlsxPath: cycle.exportSnapshot.localXlsxPath,
          })),
        });
        if (once && report.failures.length > 0) process.exitCode = 1;
      } catch (error) {
        logger.error("Worker monitoring cycle failed", {
          error: error instanceof Error ? error.message : "unknown",
        });
        captureException(error, { phase: "monitoring_cycle" });
        if (once) {
          process.exitCode = 1;
        }
      }

      try {
        const scheduled = await enqueueDueSchedules(admin);
        if (scheduled.checked > 0) {
          logger.info("Checked scheduled reports", { ...scheduled });
        }
      } catch (error) {
        logger.error("Scheduled report check failed", {
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }

    try {
      await drainQueuesUntilIdle(admin, workerId, controller.signal, once);
    } catch (error) {
      logger.error("Queue drain failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
      captureException(error, { phase: "queue_drain" });
      if (once) {
        process.exitCode = 1;
      }
    }

    if (once || controller.signal.aborted) {
      break;
    }

    await sleep(QUEUE_POLL_INTERVAL_MS, controller.signal);
  }

  logger.info("Worker exited cleanly");
}

void main().catch((error) => {
  logger.error("Worker crashed during startup", {
    error: error instanceof Error ? error.message : "unknown",
  });
  captureException(error, { phase: "worker_startup" });
  process.exitCode = 1;
});
