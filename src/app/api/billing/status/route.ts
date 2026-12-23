import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { TOKEN_COSTS } from "@/modules/billing/pricing";
import { listAvailablePlans } from "@/modules/billing/service";
import { getTokenAccountAndLedger } from "@/modules/billing/tokens";

const logger = createLogger("api-billing-status");

export async function GET(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const requestedClientId = new URL(request.url).searchParams.get("clientId");
    const clientId = requestedClientId ?? actor.primaryClientId;
    if (!clientId) {
      return NextResponse.json({ error: "No workspace found for user" }, { status: 404 });
    }
    if (requestedClientId && !(await canManageClient(actor, clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [plans, entitlements, usage, eventsRes] = await Promise.all([
      listAvailablePlans(actor.supabase),
      getWorkspaceEntitlements(actor.supabase, clientId),
      getTokenAccountAndLedger(actor.supabase, clientId, 25),
      actor.supabase
        .from("billing_events")
        .select("*")
        .eq("client_id", clientId)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    return NextResponse.json(
      {
        clientId,
        plans,
        entitlements,
        tokenAccount: usage.account,
        ledger: usage.ledger,
        billingEvents: eventsRes.data ?? [],
        tokenCosts: TOKEN_COSTS,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load billing status";
    logger.error("GET /api/billing/status failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
