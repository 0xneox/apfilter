import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { getApiActor } from "@/lib/api/guard";
import { loadConnectorHealth } from "@/modules/connectors/health";

const logger = createLogger("api-connectors");

export const dynamic = "force-dynamic";

/** Per-platform connector health (SN-7): last success, error rate, quota left. */
export async function GET() {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const connectors = await loadConnectorHealth(actor.supabase);
    return NextResponse.json({ connectors }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load connector health";
    logger.error("GET /api/connectors failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
