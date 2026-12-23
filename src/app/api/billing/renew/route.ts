import { NextResponse } from "next/server";
import { z } from "zod";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { renewWorkspaceSubscription } from "@/modules/billing/service";

const logger = createLogger("api-billing-renew");

const RenewSchema = z.object({
  clientId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = RenewSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const clientId = parsed.data.clientId ?? actor.primaryClientId;
    if (!clientId) {
      return NextResponse.json({ error: "No workspace found for user" }, { status: 404 });
    }
    if (!(await canManageClient(actor, clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminSupabaseClient();
    const result = await renewWorkspaceSubscription(admin, {
      clientId,
      userId: actor.userId,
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
    const message = error instanceof Error ? error.message : "Renewal failed";
    logger.error("POST /api/billing/renew failed", { error: message });
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
