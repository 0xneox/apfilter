import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { recordAuditEvent } from "@/modules/audit/service";
import { triggerAgentRunNow } from "@/modules/agents/service";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";
import { getSearch } from "@/modules/search/service";

const logger = createLogger("api-agent-run");

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const existing = await getSearch(actor.supabase, id);
    if (!existing) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }
    if (!(await canManageClient(actor, existing.client_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminSupabaseClient();
    const entitlements = await getWorkspaceEntitlements(admin, existing.client_id);
    const result = await triggerAgentRunNow(
      actor.supabase,
      admin,
      entitlements,
      id,
      actor.userId,
    );

    await recordAuditEvent(actor.supabase, {
      action: "agent.run_triggered",
      clientId: existing.client_id,
      actorId: actor.userId,
      entityType: "search",
      entityId: id,
      detail: { runs: result.runs },
    });

    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to run agent";
    logger.error("POST /api/agents/[id]/run failed", { error: message });
    const quota = clientQuotaErrorResponse(error);
    if (quota) {
      return NextResponse.json({ error: quota.error }, { status: quota.status });
    }
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
