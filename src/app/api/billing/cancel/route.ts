import { NextResponse } from "next/server";
import { z } from "zod";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { cancelWorkspaceSubscription } from "@/modules/billing/service";

const logger = createLogger("api-billing-cancel");

const CancelSchema = z.object({
  clientId: z.string().uuid().optional(),
  immediate: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = CancelSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid cancellation payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const clientId = parsed.data.clientId ?? actor.primaryClientId;
    if (!clientId) {
      return NextResponse.json({ error: "No workspace found for user" }, { status: 404 });
    }
    if (!(await canManageClient(actor, clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminSupabaseClient();
    const subscription = await cancelWorkspaceSubscription(admin, {
      clientId,
      userId: actor.userId,
      immediate: parsed.data.immediate,
    });
    const entitlements = await getWorkspaceEntitlements(admin, clientId);

    return NextResponse.json({ subscription, entitlements }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Cancellation failed";
    logger.error("POST /api/billing/cancel failed", { error: message });
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
