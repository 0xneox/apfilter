import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import {
  MonitoringCycleInProgressError,
  runMonitoringCycle,
} from "@/modules/monitoring/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const logger = createLogger("api-cron-monitor");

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

async function handleCronMonitor(request: Request) {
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

  try {
    const report = await runMonitoringCycle();
    return NextResponse.json({ ok: true, report }, { status: 200 });
  } catch (error) {
    if (error instanceof MonitoringCycleInProgressError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    const message = error instanceof Error ? error.message : "Monitoring cycle failed";
    logger.error("Cron monitoring cycle failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handleCronMonitor(request);
}

export async function POST(request: Request) {
  return handleCronMonitor(request);
}

