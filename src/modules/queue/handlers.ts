import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/lib/supabase/types";
import type { JobRow, QueueName } from "@/modules/queue/service";

const logger = createLogger("queue-handler");

export interface JobHandlerContext {
  supabase: SupabaseClient<Database>;
  job: JobRow;
}

export interface JobHandlerResult {
  note?: string;
}

export type JobHandler = (ctx: JobHandlerContext) => Promise<JobHandlerResult | void>;

/**
 * Handler stub for a job type whose real implementation lands in a later
 * sprint. It logs and returns without touching anything, so the queue can be
 * exercised end-to-end (enqueue → claim → complete) before the work exists.
 */
function stub(queue: QueueName, jobType: string): JobHandler {
  return async ({ job }) => {
    logger.info("Queue handler stub invoked (no-op until its sprint lands)", {
      queue,
      jobType,
      jobId: job.id,
      clientId: job.client_id,
    });
    return { note: `stub:${jobType}` };
  };
}

/**
 * Job-type → handler registry. Sprint 0 ships stubs only; later sprints replace
 * each stub with the real implementation behind the same interface.
 */
export const JOB_HANDLERS: Record<string, JobHandler> = {
  "discovery.scan": stub("discovery", "discovery.scan"),
  "extract.media": stub("extract", "extract.media"),
  "transcribe.audio": stub("transcribe", "transcribe.audio"),
  "detect.analyze": stub("detect", "detect.analyze"),
  "evidence.capture": stub("evidence", "evidence.capture"),
  "export.report": stub("export", "export.report"),
};

export function resolveHandler(jobType: string): JobHandler | null {
  return JOB_HANDLERS[jobType] ?? null;
}
