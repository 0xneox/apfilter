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
    youtubeMaxQueriesPerCycle: env.YOUTUBE_MAX_QUERIES_PER_CYCLE,
    exportOutputDir: env.EXPORT_OUTPUT_DIR ?? null,
    logFilePath: env.LOG_FILE_PATH ?? null,
    telemetryEnabled,
  });

  while (!controller.signal.aborted) {
    const cycleStart = Date.now();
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
      const queueSummary = await processQueueOnce(admin, { workerId, limitPerQueue: 5 });
      if (queueSummary.processed > 0) {
        logger.info("Processed background jobs", { ...queueSummary });
      }
    } catch (error) {
      logger.error("Queue drain failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
      captureException(error, { phase: "queue_drain" });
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

    if (once || controller.signal.aborted) {
      break;
    }

    const elapsedMs = Date.now() - cycleStart;
    const waitMs = Math.max(intervalMs - elapsedMs, 10_000);
    logger.info("Sleeping until next scheduled monitoring cycle", {
      nextRunInSeconds: Math.round(waitMs / 1000),
    });
    await sleep(waitMs, controller.signal);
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

