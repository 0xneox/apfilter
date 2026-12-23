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
import { nextScheduledRun } from "@/modules/export/report";

const ScheduleSchema = z.object({
  clientId: z.string().uuid(),
  presetId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  cadence: z.enum(["daily", "weekly"]),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  hourUtc: z.number().int().min(0).max(23).optional(),
});

export async function GET() {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const { data, error } = await actor.supabase
    .from("export_schedule")
    .select("*")
    .order("next_run_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ schedules: data ?? [] });
}

export async function POST(request: Request) {
  const actor = await getApiActor();
  if (!actor) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  const parsed = ScheduleSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid schedule", details: parsed.error.flatten() }, { status: 400 });
  }
  const body = parsed.data;
  if (!(await canManageClient(actor, body.clientId))) {
    return NextResponse.json({ error: "Workspace owner or team-lead role required" }, { status: 403 });
  }
  if (await isBilledUserWorkspace(actor.supabase, body.clientId)) {
    const entitlements = await getWorkspaceEntitlements(actor.supabase, body.clientId);
    try {
      assertFeatureAllowed(entitlements, "exports", "scheduled exports");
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
  const { data: preset, error: presetError } = await actor.supabase
    .from("export_preset")
    .select("id")
    .eq("id", body.presetId)
    .eq("client_id", body.clientId)
    .maybeSingle();
  if (presetError) return NextResponse.json({ error: presetError.message }, { status: 500 });
  if (!preset) return NextResponse.json({ error: "Preset not found for this client" }, { status: 404 });
  const hour = body.hourUtc ?? 6;
  const nextRunAt = nextScheduledRun(body.cadence, new Date(), hour, body.weekday);

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("export_schedule")
    .insert({
      client_id: body.clientId,
      preset_id: body.presetId,
      name: body.name,
      enabled: true,
      cadence: body.cadence,
      weekday: body.weekday ?? null,
      hour_utc: hour,
      next_run_at: nextRunAt.toISOString(),
      created_by: actor.userId,
    })
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Failed to create schedule" }, { status: 500 });
  }
  return NextResponse.json({ schedule: data }, { status: 201 });
}
