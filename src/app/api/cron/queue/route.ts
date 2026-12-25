import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { processQueueOnce } from "@/modules/queue/consumer";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const logger = createLogger("api-cron-queue");

// Discovery, extract, transcribe, detect, evidence and export jobs all live in
// the Postgres queue. Without a drainer, a manual scan stays "queued" forever.
// This endpoint is the serverless fallback for the long-running worker daemon
// (scripts/worker.ts): claim_jobs() uses FOR UPDATE SKIP LOCKED, so the cron and
// the daemon can run side by side without ever double-processing a job.
//
// The burst is bounded so one invocation always returns well within
// maxDuration; the next tick continues draining the backlog.
const MAX_DRAIN_PASSES = 10;
const LIMIT_PER_QUEUE = 10;

function secretsMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function extractCronToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const headerSecret = request.headers.get("x-cron-secret");
  return headerSecret ? headerSecret.trim() : null;
}

async function handleRequest(request: Request) {
  const env = getServerEnv();
  if (!env.CRON_SECRET) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 503 },
    );
  }

  const token = extractCronToken(request);
  if (!token || !secretsMatch(token, env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminSupabaseClient();
  const workerId = `cron-queue-${crypto.randomUUID().slice(0, 8)}`;
  const totals = { processed: 0, succeeded: 0, failed: 0 };

  try {
    for (let pass = 0; pass < MAX_DRAIN_PASSES; pass += 1) {
      const summary = await processQueueOnce(admin, {
        workerId,
        limitPerQueue: LIMIT_PER_QUEUE,
      });
      totals.processed += summary.processed;
      totals.succeeded += summary.succeeded;
      totals.failed += summary.failed;
      if (summary.processed === 0) break;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Queue drain failed";
    logger.error("Cron queue drain failed", { error: message });
    return NextResponse.json({ ok: false, ...totals, error: message }, { status: 500 });
  }

  if (totals.processed > 0) {
    logger.info("Cron queue drain completed", totals);
  }

  return NextResponse.json({ ok: totals.failed === 0, ...totals }, { status: 200 });
}

export async function GET(request: Request) {
  return handleRequest(request);
}

export async function POST(request: Request) {
  return handleRequest(request);
}
