import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import {
  assertFeatureAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { nextScheduledRun } from "@/modules/export/report";
import { SchedulePatchSchema } from "@/modules/export/schedule-schema";

type RouteContext = { params: Promise<{ id: string }> };

async function loadManageableSchedule(id: string) {
  const actor = await getApiActor();
  if (!actor) {
    return { response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  }

  const { data: schedule, error } = await actor.supabase
    .from("export_schedule")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    return { response: NextResponse.json({ error: error.message }, { status: 500 }) };
  }
  if (!schedule) {
    return { response: NextResponse.json({ error: "Schedule not found" }, { status: 404 }) };
  }
  if (!(await canManageClient(actor, schedule.client_id))) {
    return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { actor, schedule };
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const { id } = await params;
  const loaded = await loadManageableSchedule(id);
  if (loaded.response) return loaded.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = SchedulePatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid schedule update", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { actor, schedule } = loaded;
  const patch = parsed.data;
  if (patch.presetId) {
    const { data: preset, error } = await actor.supabase
      .from("export_preset")
      .select("id")
      .eq("id", patch.presetId)
      .eq("client_id", schedule.client_id)
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!preset) {
      return NextResponse.json({ error: "Preset not found for this workspace" }, { status: 404 });
    }
  }

  if (patch.enabled === true && await isBilledUserWorkspace(actor.supabase, schedule.client_id)) {
    const entitlements = await getWorkspaceEntitlements(actor.supabase, schedule.client_id);
    try {
      assertFeatureAllowed(entitlements, "exports", "scheduled exports");
    } catch (error) {
      if (error instanceof AppError) {
        return NextResponse.json(
          { error: error.message, code: error.code },
          { status: error.statusCode },
        );
      }
      throw error;
    }
  }

  const cadence = patch.cadence ?? schedule.cadence;
  const weekday = patch.weekday === undefined ? schedule.weekday : patch.weekday;
  const hourUtc = patch.hourUtc ?? schedule.hour_utc;
  const enabled = patch.enabled ?? schedule.enabled;
  const timingChanged =
    cadence !== schedule.cadence ||
    weekday !== schedule.weekday ||
    hourUtc !== schedule.hour_utc;

  const update: {
    preset_id?: string;
    name?: string;
    cadence?: "daily" | "weekly";
    weekday?: number | null;
    hour_utc?: number;
    enabled?: boolean;
    next_run_at?: string | null;
  } = {};
  if (patch.presetId !== undefined) update.preset_id = patch.presetId;
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.cadence !== undefined) update.cadence = patch.cadence;
  if (patch.weekday !== undefined) update.weekday = patch.weekday;
  if (patch.hourUtc !== undefined) update.hour_utc = patch.hourUtc;
  if (patch.enabled !== undefined) update.enabled = patch.enabled;

  if (!enabled) {
    update.next_run_at = null;
  } else if (patch.enabled === true || timingChanged) {
    update.next_run_at = nextScheduledRun(cadence, new Date(), hourUtc, weekday).toISOString();
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("export_schedule")
    .update(update)
    .eq("id", schedule.id)
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "Failed to update schedule" },
      { status: 500 },
    );
  }
  return NextResponse.json({ schedule: data });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { id } = await params;
  const loaded = await loadManageableSchedule(id);
  if (loaded.response) return loaded.response;

  const admin = createAdminSupabaseClient();
  const { error } = await admin
    .from("export_schedule")
    .delete()
    .eq("id", loaded.schedule.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
