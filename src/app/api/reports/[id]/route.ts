import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { enqueueJob } from "@/modules/queue/service";

const ActionSchema = z.object({
  action: z.enum(["submit", "approve", "reject", "generate", "cancel"]),
  reason: z.string().trim().max(2000).nullable().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const parsed = ActionSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid report action", details: parsed.error.flatten() }, { status: 400 });
  }

  const { id } = await context.params;
  const { data: report, error: reportError } = await actor.supabase
    .from("period_report")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (reportError) return NextResponse.json({ error: reportError.message }, { status: 500 });
  if (!report) return NextResponse.json({ error: "Report not found" }, { status: 404 });

  const action = parsed.data.action;
  if ((action === "approve" || action === "reject" || action === "cancel") && !isAdmin(actor)) {
    return NextResponse.json({ error: "Team-lead role required" }, { status: 403 });
  }

  if (action === "submit") {
    if (!["draft", "failed"].includes(report.status)) {
      return NextResponse.json({ error: `Cannot submit report in ${report.status} status` }, { status: 409 });
    }
    const admin = createAdminSupabaseClient();
    const { error } = await admin
      .from("period_report")
      .update({ status: "pending_approval", error: parsed.data.reason ?? null })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  } else if (action === "approve") {
    const { error } = await actor.supabase
      .from("period_report")
      .update({
        status: "approved",
        approved_by: actor.userId,
        approved_at: new Date().toISOString(),
        error: null,
      })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  } else if (action === "reject") {
    const { error } = await actor.supabase
      .from("period_report")
      .update({ status: "draft", error: parsed.data.reason ?? "Rejected by team lead" })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  } else if (action === "cancel") {
    const { error } = await actor.supabase
      .from("period_report")
      .update({ status: "cancelled", error: parsed.data.reason ?? null })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  } else {
    if (report.status !== "approved") {
      return NextResponse.json({ error: "Report must be team-lead approved first" }, { status: 409 });
    }
    const admin = createAdminSupabaseClient();
    await enqueueJob(admin, {
      queue: "export",
      jobType: "export.report",
      clientId: report.client_id,
      payload: { reportId: id },
    });
  }

  const { error: auditError } = await actor.supabase.from("export_audit").insert({
    client_id: report.client_id,
    actor_id: actor.userId,
    report_id: id,
    action: `report.${action}`,
    filter: report.filters,
  });
  if (auditError) return NextResponse.json({ error: auditError.message }, { status: 500 });

  const { data: refreshed, error: refreshError } = await actor.supabase
    .from("period_report")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (refreshError) return NextResponse.json({ error: refreshError.message }, { status: 500 });
  return NextResponse.json({ report: refreshed });
}
