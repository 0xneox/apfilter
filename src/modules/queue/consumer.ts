import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/lib/supabase/types";
import { resolveHandler } from "@/modules/queue/handlers";
import {
  claimJobs,
  completeJob,
  failJob,
  QUEUE_NAMES,
  type JobRow,
} from "@/modules/queue/service";

const logger = createLogger("queue-consumer");

export interface ProcessQueueOptions {
  workerId?: string;
  /** Max jobs to claim from each queue per pass. */
  limitPerQueue?: number;
}

export interface ProcessQueueSummary {
  processed: number;
  succeeded: number;
  failed: number;
}

/**
 * Drain every queue once: claim a batch from each, dispatch to its handler, and
 * complete or fail (with back-off). Returns a per-pass summary. Requires the
 * service-role client because the queue and claim_jobs() are service-only.
 */
export async function processQueueOnce(
  supabase: SupabaseClient<Database>,
  options: ProcessQueueOptions = {},
): Promise<ProcessQueueSummary> {
  const workerId = options.workerId ?? "worker";
  const limit = options.limitPerQueue ?? 1;
  const summary: ProcessQueueSummary = { processed: 0, succeeded: 0, failed: 0 };

  for (const queue of QUEUE_NAMES) {
    let jobs: JobRow[];
    try {
      jobs = await claimJobs(supabase, queue, { limit, worker: workerId });
    } catch (error) {
      logger.error("Failed to claim jobs", {
        queue,
        error: error instanceof Error ? error.message : "unknown",
      });
      continue;
    }

    for (const job of jobs) {
      summary.processed += 1;
      const outcome = await runJob(supabase, job);
      if (outcome === "done") {
        summary.succeeded += 1;
      } else {
        summary.failed += 1;
      }
    }
  }

  return summary;
}

async function runJob(
  supabase: SupabaseClient<Database>,
  job: JobRow,
): Promise<"done" | "failed"> {
  const handler = resolveHandler(job.job_type);

  if (!handler) {
    const outcome = await failJob(
      supabase,
      job,
      `No handler registered for job_type "${job.job_type}".`,
    );
    logger.error("No handler for job", { jobId: job.id, jobType: job.job_type, outcome });
    return "failed";
  }

  try {
    const result = await handler({ supabase, job });
    await completeJob(supabase, job.id, result ? { ...result } : {});
    logger.info("Job completed", {
      jobId: job.id,
      queue: job.queue,
      jobType: job.job_type,
      note: result?.note ?? null,
    });
    return "done";
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    const outcome = await failJob(supabase, job, message);
    logger.error("Job handler failed", {
      jobId: job.id,
      jobType: job.job_type,
      outcome,
      error: message,
    });
    return "failed";
  }
}
