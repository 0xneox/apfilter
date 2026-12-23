import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError, ValidationError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import {
  assertSubscriptionActive,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import {
  ensureClientTarget,
  ManualIntakeInputSchema,
  submitManualVideoUrl,
} from "@/modules/discovery/service";

const logger = createLogger("api-video-intake");

export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = ManualIntakeInputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid video intake payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const admin = createAdminSupabaseClient();
    let targetId = parsed.data.targetId ?? null;
    let clientId = parsed.data.clientId ?? actor.primaryClientId ?? null;

    if (parsed.data.searchId) {
      const { data: search } = await actor.supabase
        .from("search")
        .select("id, client_id")
        .eq("id", parsed.data.searchId)
        .maybeSingle();
      if (!search) {
        return NextResponse.json({ error: "Agent/search not found" }, { status: 404 });
      }
      clientId = search.client_id;
    } else if (targetId && !parsed.data.clientId) {
      const { data: target } = await actor.supabase
        .from("targets")
        .select("client_id")
        .eq("id", targetId)
        .maybeSingle();
      clientId = target?.client_id ?? clientId;
    }

    if (clientId) {
      if (!(await canManageClient(actor, clientId))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (await isBilledUserWorkspace(admin, clientId)) {
        const entitlements = await getWorkspaceEntitlements(admin, clientId);
        assertSubscriptionActive(entitlements);
      }
      if (!targetId) {
        targetId = await ensureClientTarget(admin, clientId);
      }
    }

    if (!targetId) {
      return NextResponse.json({ error: "Workspace target could not be resolved" }, { status: 400 });
    }

    const result = await submitManualVideoUrl({
      targetId,
      url: parsed.data.url,
      title: parsed.data.title,
      notes: parsed.data.notes,
      searchId: parsed.data.searchId,
    });
    return NextResponse.json(result, { status: result.inserted ? 201 : 200 });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    const statusCode = error instanceof ValidationError ? 400 : 500;
    const message = error instanceof Error ? error.message : "Video intake failed";
    logger.error("POST /api/videos/intake failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
