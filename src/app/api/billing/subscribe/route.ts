import { NextResponse } from "next/server";
import { z } from "zod";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { subscribeWorkspace } from "@/modules/billing/service";

const logger = createLogger("api-billing-subscribe");

const SubscribeSchema = z.object({
  planId: z.string().trim().min(1).default("pro_15"),
  clientId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = SubscribeSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid subscription payload", details: parsed.error.flatten() },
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
    const result = await subscribeWorkspace(admin, {
      clientId,
      userId: actor.userId,
      planId: parsed.data.planId,
    });

    const entitlements = await getWorkspaceEntitlements(admin, clientId);

    return NextResponse.json(
      {
        subscription: result.subscription,
        plan: result.plan,
        tokenAccount: result.tokenAccount,
        entitlements,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Subscription failed";
    logger.error("POST /api/billing/subscribe failed", { error: message });
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
