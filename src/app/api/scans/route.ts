import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { recordAuditEvent } from "@/modules/audit/service";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";
import { ensureClientTarget, StartScanInputSchema } from "@/modules/discovery/service";
import { enqueueJob } from "@/modules/queue/service";

const logger = createLogger("api-scans");

/**
 * Sprint 3 golden path: start a scan for a Search config. The run is recorded
 * immediately (status "queued") so Screen B2 has a stable id to poll, then the
 * background worker performs the platform calls.
 */
export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = StartScanInputSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid scan payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { searchId, platform, maxResultsPerQuery } = parsed.data;
    const admin = createAdminSupabaseClient();

    let targetId = parsed.data.targetId ?? null;
    let clientId: string | null = null;

    if (searchId) {
      const { data: search } = await actor.supabase
        .from("search")
        .select("id, client_id")
        .eq("id", searchId)
        .maybeSingle();
      if (!search) {
        return NextResponse.json({ error: "Search not found" }, { status: 404 });
      }
      clientId = search.client_id;
      // Legacy targets pre-date the Client split; provision one for config-only clients.
      targetId = await ensureClientTarget(admin, clientId);
    } else if (targetId) {
      const { data: target } = await actor.supabase
        .from("targets")
        .select("client_id")
        .eq("id", targetId)
        .maybeSingle();
      clientId = target?.client_id ?? null;
    }

    if (!targetId) {
      return NextResponse.json({ error: "A searchId or targetId is required" }, { status: 400 });
    }

    const { data: scanRun, error: runError } = await admin
      .from("scan_runs")
      .insert({
        target_id: targetId,
        client_id: clientId,
        search_id: searchId ?? null,
        platform,
        trigger_type: "manual",
        triggered_by: actor.userId,
        status: "queued",
      })
      .select("id")
      .single();

    if (runError || !scanRun) {
      throw new Error(runError?.message ?? "Failed to create scan run.");
    }

    // Use the service-role client so the job RLS never blocks the enqueue.
    const job = await enqueueJob(admin, {
      queue: "discovery",
      jobType: "discovery.scan",
      clientId,
      payload: {
        targetId,
        platform,
        maxResultsPerQuery,
        searchId: searchId ?? null,
        scanRunId: scanRun.id,
        triggeredBy: actor.userId,
      },
    });

    await recordAuditEvent(actor.supabase, {
      action: "scan.requested",
      clientId,
      actorId: actor.userId,
      entityType: "scan",
      entityId: scanRun.id,
      detail: { platform, maxResultsPerQuery, searchId, jobId: job.id },
    });

    return NextResponse.json(
      { jobId: job.id, scanRunId: scanRun.id, status: "queued" },
      { status: 202 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scan failed";
    logger.error("POST /api/scans failed", { error: message });
    const quotaResponse = clientQuotaErrorResponse(error);
    if (quotaResponse) {
      return NextResponse.json({ error: quotaResponse.error }, { status: quotaResponse.status });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
