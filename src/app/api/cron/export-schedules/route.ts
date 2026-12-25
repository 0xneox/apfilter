import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { nextScheduledRun } from "@/modules/export/report";
import { enqueueJob } from "@/modules/queue/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const logger = createLogger("api-cron-export-schedules");

function secretsMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  return providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);
}

async function handleRequest(request: Request) {
  const env = getServerEnv();
  if (!env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : request.headers.get("x-cron-secret")?.trim();
  if (!token || !secretsMatch(token, env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminSupabaseClient();
  const now = new Date();
  const { data: schedules, error } = await admin
    .from("export_schedule")
    .select("*")
    .eq("enabled", true)
    .lte("next_run_at", now.toISOString())
    .order("next_run_at", { ascending: true })
    .limit(100);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let processed = 0;
  const failures: string[] = [];
  for (const schedule of schedules ?? []) {
    try {
      const periodEnd = now;
      const periodStart = new Date(now);
      periodStart.setUTCDate(periodStart.getUTCDate() - (schedule.cadence === "weekly" ? 7 : 1));

      const { data: preset, error: presetError } = await admin
        .from("export_preset")
        .select("id, filters")
        .eq("id", schedule.preset_id)
        .eq("client_id", schedule.client_id)
        .maybeSingle();
      if (presetError || !preset) {
        throw new Error(presetError?.message ?? "Export preset not found.");
      }

      const { data: report, error: reportError } = await admin
        .from("period_report")
        .insert({
          client_id: schedule.client_id,
          title: schedule.name,
          period_start: periodStart.toISOString(),
          period_end: periodEnd.toISOString(),
          preset_id: preset.id,
          status: "approved",
          approved_at: now.toISOString(),
          filters: preset.filters,
          created_by: schedule.created_by,
        })
        .select("id")
        .single();
      if (reportError || !report) {
        throw new Error(reportError?.message ?? "Failed to create scheduled report.");
      }

      await enqueueJob(admin, {
        queue: "export",
        jobType: "export.report",
        clientId: schedule.client_id,
        payload: { reportId: report.id, scheduledExportId: schedule.id },
      });

      const nextRun = nextScheduledRun(schedule.cadence, now, schedule.hour_utc, schedule.weekday);
      const { error: updateError } = await admin
        .from("export_schedule")
        .update({ last_run_at: now.toISOString(), next_run_at: nextRun.toISOString() })
        .eq("id", schedule.id);
      if (updateError) throw new Error(updateError.message);
      processed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Scheduled export failed.";
      failures.push(`${schedule.id}: ${message}`);
      logger.error("Scheduled export failed", { scheduleId: schedule.id, error: message });
    }
  }

  return NextResponse.json(
    { ok: failures.length === 0, processed, failures },
    { status: failures.length ? 207 : 200 },
  );
}

export async function GET(request: Request) {
  return handleRequest(request);
}

export async function POST(request: Request) {
  return handleRequest(request);
}
