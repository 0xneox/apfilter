import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import {
  createAdminSupabaseClient,
  createServerSupabaseClient,
} from "@/lib/supabase/server";
import { recordAuditEvent } from "@/modules/audit/service";
import {
  runDiscoveryScan,
  StartScanInputSchema,
} from "@/modules/discovery/service";
import { enqueueJob } from "@/modules/queue/service";

const logger = createLogger("api-scans");

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = StartScanInputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid scan payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { targetId, platform, maxResultsPerQuery } = parsed.data;

    // Resolve the owning client so the job is tenant-scoped.
    const { data: target } = await supabase
      .from("targets")
      .select("client_id")
      .eq("id", targetId)
      .maybeSingle();
    const clientId = target?.client_id ?? null;

    // Durably enqueue the scan job (service-role: the queue is service-only).
    // Until the consumer owns the work in Sprint 2 the scan also runs inline so
    // the prototype keeps behaving; the queued job is the pipeline hand-off.
    let jobId: number | null = null;
    try {
      const job = await enqueueJob(createAdminSupabaseClient(), {
        queue: "discovery",
        jobType: "discovery.scan",
        clientId,
        payload: { targetId, platform, maxResultsPerQuery, triggeredBy: user.id },
      });
      jobId = job.id;
    } catch (error) {
      logger.error("Failed to enqueue scan job", {
        error: error instanceof Error ? error.message : "unknown",
      });
    }

    await recordAuditEvent(supabase, {
      action: "scan.requested",
      clientId,
      actorId: user.id,
      entityType: "scan",
      entityId: targetId,
      detail: { platform, maxResultsPerQuery, jobId },
    });

    const summary = await runDiscoveryScan({
      targetId,
      platform,
      maxResultsPerQuery,
      triggeredBy: user.id,
    });

    return NextResponse.json({ scan: summary, jobId }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scan failed";
    logger.error("POST /api/scans failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
