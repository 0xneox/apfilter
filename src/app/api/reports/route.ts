import { NextResponse } from "next/server";
import { z } from "zod";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import {
  assertFeatureAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { enqueueJob } from "@/modules/queue/service";
import { ExportFiltersSchema } from "@/modules/export/schema";
import type { Json } from "@/lib/supabase/types";

const CreateReportSchema = z.object({
  clientId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  periodStart: z.string().datetime(),
  periodEnd: z.string().datetime(),
  searchId: z.string().uuid().nullable().optional(),
  presetId: z.string().uuid().nullable().optional(),
  filters: ExportFiltersSchema.optional(),
  generateNow: z.boolean().optional(),
}).strict();

export async function GET() {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const { data, error } = await actor.supabase
    .from("period_report")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ reports: data ?? [] });
}

export async function POST(request: Request) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const parsed = CreateReportSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid report payload", details: parsed.error.flatten() }, { status: 400 });
  }
  const body = parsed.data;
  if (new Date(body.periodStart) > new Date(body.periodEnd)) {
    return NextResponse.json({ error: "periodStart must be before periodEnd" }, { status: 400 });
  }
  if (!(await canManageClient(actor, body.clientId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (await isBilledUserWorkspace(actor.supabase, body.clientId)) {
    const entitlements = await getWorkspaceEntitlements(actor.supabase, body.clientId);
    try {
      assertFeatureAllowed(entitlements, "exports", "report generation");
    } catch (err) {
      if (err instanceof AppError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: err.statusCode },
        );
      }
      throw err;
    }
  }
  // Workspace owners (canManageClient) and admins are authorized to approve & generate.
  if (body.searchId) {
    const { data: search, error: searchError } = await actor.supabase
      .from("search")
      .select("id")
      .eq("id", body.searchId)
      .eq("client_id", body.clientId)
      .maybeSingle();
    if (searchError) return NextResponse.json({ error: searchError.message }, { status: 500 });
    if (!search) return NextResponse.json({ error: "Search not found for this client" }, { status: 404 });
  }
  if (body.presetId) {
    const { data: preset, error: presetError } = await actor.supabase
      .from("export_preset")
      .select("id")
      .eq("id", body.presetId)
      .eq("client_id", body.clientId)
      .maybeSingle();
    if (presetError) return NextResponse.json({ error: presetError.message }, { status: 500 });
    if (!preset) return NextResponse.json({ error: "Preset not found for this client" }, { status: 404 });
  }

  const { data: report, error } = await actor.supabase
    .from("period_report")
    .insert({
      client_id: body.clientId,
      search_id: body.searchId ?? null,
      title: body.title,
      period_start: body.periodStart,
      period_end: body.periodEnd,
      preset_id: body.presetId ?? null,
      status: "draft",
      filters: (body.filters ?? {}) as unknown as Json,
      created_by: actor.userId,
    })
    .select("*")
    .single();
  if (error || !report) {
    return NextResponse.json({ error: error?.message ?? "Failed to create report" }, { status: 500 });
  }
  const { error: auditError } = await actor.supabase.from("export_audit").insert({
    client_id: body.clientId,
    actor_id: actor.userId,
    report_id: report.id,
    action: "report.created",
    filter: (body.filters ?? {}) as unknown as Json,
  });
  if (auditError) return NextResponse.json({ error: auditError.message }, { status: 500 });

  let responseReport = report;
  if (body.generateNow) {
    const admin = createAdminSupabaseClient();
    const { data: approvedReport, error: approvalError } = await admin
      .from("period_report")
      .update({ status: "approved", approved_by: actor.userId, approved_at: new Date().toISOString() })
      .eq("id", report.id)
      .select("*")
      .single();
    if (approvalError || !approvedReport) {
      return NextResponse.json({ error: approvalError?.message ?? "Report approval failed" }, { status: 500 });
    }
    responseReport = approvedReport;
    await enqueueJob(admin, {
      queue: "export",
      jobType: "export.report",
      clientId: body.clientId,
      payload: { reportId: report.id },
    });
  }

  return NextResponse.json({ report: responseReport }, { status: 201 });
}
