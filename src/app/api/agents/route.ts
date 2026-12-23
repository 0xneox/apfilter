import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { CreateAgentSchema } from "@/modules/agents/schema";
import { createAgent, listAgents } from "@/modules/agents/service";
import { getWorkspaceEntitlements } from "@/modules/billing/entitlements";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";

const logger = createLogger("api-agents");

export async function GET(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const requestedClientId = new URL(request.url).searchParams.get("clientId");
    const clientId = requestedClientId ?? actor.primaryClientId;
    if (!clientId) {
      return NextResponse.json({ error: "No workspace found" }, { status: 404 });
    }
    if (requestedClientId && !(await canManageClient(actor, clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [agents, entitlements] = await Promise.all([
      listAgents(actor.supabase, clientId),
      getWorkspaceEntitlements(actor.supabase, clientId),
    ]);

    return NextResponse.json({ agents, entitlements }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load agents";
    logger.error("GET /api/agents failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = CreateAgentSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid agent configuration", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const clientId = parsed.data.clientId ?? actor.primaryClientId;
    if (!clientId) {
      return NextResponse.json({ error: "No workspace found" }, { status: 404 });
    }
    if (!(await canManageClient(actor, clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const entitlements = await getWorkspaceEntitlements(actor.supabase, clientId);
    const agent = await createAgent(actor.supabase, entitlements, {
      ...parsed.data,
      clientId,
      ownerId: actor.userId,
    });

    await recordAuditEvent(actor.supabase, {
      action: "agent.created",
      clientId,
      actorId: actor.userId,
      entityType: "search",
      entityId: agent.id,
      detail: {
        name: agent.name,
        monitoredNames: agent.monitoredNames,
        schedule: agent.schedule,
        status: agent.status,
      },
    });

    return NextResponse.json({ agent }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create agent";
    logger.error("POST /api/agents failed", { error: message });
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
