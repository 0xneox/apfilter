import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/types";

/**
 * Postgres-backed background job queue (migration 0013). Heavy work runs in
 * workers, never in web requests: producers call enqueueJob(), consumers claim
 * rows with claimJobs() (SELECT ... FOR UPDATE SKIP LOCKED) and then either
 * completeJob() or failJob().
 */
export type QueueName =
  | "discovery"
  | "extract"
  | "transcribe"
  | "detect"
  | "evidence"
  | "export";

export const QUEUE_NAMES: readonly QueueName[] = [
  "discovery",
  "extract",
  "transcribe",
  "detect",
  "evidence",
  "export",
];

export type JobRow = Database["public"]["Tables"]["job_queue"]["Row"];
type JobInsert = Database["public"]["Tables"]["job_queue"]["Insert"];

const DEFAULT_PRIORITY = 100;
const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;

export interface EnqueueJobInput {
  queue: QueueName;
  jobType: string;
  clientId?: string | null;
  payload?: Record<string, unknown>;
  priority?: number;
  runAfter?: string | Date;
  maxAttempts?: number;
}

/** Build the insert row for a job, applying queue defaults. Pure for testing. */
export function buildJobRow(input: EnqueueJobInput): JobInsert {
  return {
    client_id: input.clientId ?? null,
    queue: input.queue,
    job_type: input.jobType,
    payload: (input.payload ?? {}) as Json,
    priority: input.priority ?? DEFAULT_PRIORITY,
    max_attempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    run_after: input.runAfter instanceof Date ? input.runAfter.toISOString() : input.runAfter,
  };
}

/**
 * Exponential back-off for a retry: 30s, 60s, 120s ... capped at 30 minutes.
 * attempts is the number of times the job has already been attempted.
 */
export function computeBackoffMs(attempts: number): number {
  const exponent = Math.max(1, Math.floor(attempts)) - 1;
  return Math.min(BASE_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS);
}

/** Durably enqueue a job. Requires the service-role client. */
export async function enqueueJob(
  supabase: SupabaseClient<Database>,
  input: EnqueueJobInput,
): Promise<JobRow> {
  const { data, error } = await supabase
    .from("job_queue")
    .insert(buildJobRow(input))
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to enqueue job.");
  }
  return data;
}

export interface ClaimOptions {
  limit?: number;
  worker?: string;
}

/** Atomically claim up to `limit` pending jobs for a queue. Service-role only. */
export async function claimJobs(
  supabase: SupabaseClient<Database>,
  queue: QueueName,
  options: ClaimOptions = {},
): Promise<JobRow[]> {
  const { data, error } = await supabase.rpc("claim_jobs", {
    p_queue: queue,
    p_limit: options.limit ?? 1,
    p_worker: options.worker ?? "worker",
  });

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as JobRow[];
}

/** Mark a claimed job done. */
export async function completeJob(
  supabase: SupabaseClient<Database>,
  jobId: number,
  result: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await supabase
    .from("job_queue")
    .update({ status: "done", result: result as Json, last_error: null })
    .eq("id", jobId);

  if (error) {
    throw new Error(error.message);
  }
}

export type FailureOutcome = "retry" | "dead";

/**
 * Record a failure. Re-queues with back-off while attempts remain, otherwise
 * moves the job to the terminal `dead` state.
 */
export async function failJob(
  supabase: SupabaseClient<Database>,
  job: Pick<JobRow, "id" | "attempts" | "max_attempts">,
  errorMessage: string,
  now: Date = new Date(),
): Promise<FailureOutcome> {
  if (job.attempts >= job.max_attempts) {
    const { error } = await supabase
      .from("job_queue")
      .update({ status: "dead", last_error: errorMessage })
      .eq("id", job.id);
    if (error) {
      throw new Error(error.message);
    }
    return "dead";
  }

  const runAfter = new Date(now.getTime() + computeBackoffMs(job.attempts)).toISOString();
  const { error } = await supabase
    .from("job_queue")
    .update({
      status: "pending",
      run_after: runAfter,
      last_error: errorMessage,
      locked_at: null,
      locked_by: null,
    })
    .eq("id", job.id);

  if (error) {
    throw new Error(error.message);
  }
  return "retry";
}
