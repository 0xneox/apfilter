import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { UpdateAgentSchema } from "@/modules/agents/schema";
import { updateAgent } from "@/modules/agents/service";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";
import { deleteSearch, getSearch } from "@/modules/search/service";

const logger = createLogger("api-agent-detail");

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const agent = await getSearch(actor.supabase, id);
    if (!agent) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }

    return NextResponse.json({ agent }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load agent";
    logger.error("GET /api/agents/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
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

    const parsed = UpdateAgentSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid agent update", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const entitlements = await getWorkspaceEntitlements(actor.supabase, existing.client_id);
    const updated = await updateAgent(actor.supabase, entitlements, id, parsed.data);

    await recordAuditEvent(actor.supabase, {
      action: "agent.updated",
      clientId: updated.client_id,
      actorId: actor.userId,
      entityType: "search",
      entityId: updated.id,
      detail: { changed: Object.keys(parsed.data), status: updated.status },
    });

    return NextResponse.json({ agent: updated }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update agent";
    logger.error("PATCH /api/agents/[id] failed", { error: message });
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

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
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

    await deleteSearch(actor.supabase, id);
    await recordAuditEvent(actor.supabase, {
      action: "agent.deleted",
      clientId: existing.client_id,
      actorId: actor.userId,
      entityType: "search",
      entityId: id,
    });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete agent";
    logger.error("DELETE /api/agents/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
