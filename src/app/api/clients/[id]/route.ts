import { NextResponse } from "next/server";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { updateClientSchema } from "@/modules/clients/schema";
import { getClient, updateClient } from "@/modules/clients/service";

const logger = createLogger("api-client-detail");

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const client = await getClient(actor.supabase, id);
    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 });
    }
    return NextResponse.json({ client }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load client";
    logger.error("GET /api/clients/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** CS-1 / CS-3: update a client's config or quotas (admin only). */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id } = await context.params;
    const parsed = updateClientSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid client payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const client = await updateClient(actor.supabase, id, parsed.data);
    await recordAuditEvent(actor.supabase, {
      action: "client.updated",
      clientId: client.id,
      actorId: actor.userId,
      entityType: "client",
      entityId: client.id,
      detail: { changed: Object.keys(parsed.data), status: client.status },
    });

    return NextResponse.json({ client }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update client";
    logger.error("PATCH /api/clients/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Archive a client (admin only). Offboarding hard-delete is a later sprint. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id } = await context.params;
    const client = await updateClient(actor.supabase, id, { status: "archived" });
    await recordAuditEvent(actor.supabase, {
      action: "client.archived",
      clientId: client.id,
      actorId: actor.userId,
      entityType: "client",
      entityId: client.id,
    });

    return NextResponse.json({ client }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to archive client";
    logger.error("DELETE /api/clients/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
