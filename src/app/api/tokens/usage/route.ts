import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { getTokenAccountAndLedger } from "@/modules/billing/tokens";

const logger = createLogger("api-tokens-usage");

export async function GET(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const url = new URL(request.url);
    const requestedClientId = url.searchParams.get("clientId");
    const limitParam = Number(url.searchParams.get("limit") ?? 50);
    const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 100) : 50;

    const clientId = requestedClientId ?? actor.primaryClientId;
    if (!clientId) {
      return NextResponse.json({ error: "No workspace found for user" }, { status: 404 });
    }
    if (requestedClientId && !(await canManageClient(actor, clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const usage = await getTokenAccountAndLedger(actor.supabase, clientId, limit);
    return NextResponse.json({ clientId, ...usage }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load token usage";
    logger.error("GET /api/tokens/usage failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
