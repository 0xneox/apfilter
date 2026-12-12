import { NextResponse } from "next/server";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { updateProtectedEntitySchema } from "@/modules/clients/schema";
import { deleteProtectedEntity, updateProtectedEntity } from "@/modules/clients/service";

const logger = createLogger("api-client-entity-detail");

/** CS-4: update a protected entity (admin only). */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; entityId: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id, entityId } = await context.params;
    const parsed = updateProtectedEntitySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid protected entity payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const entity = await updateProtectedEntity(actor.supabase, entityId, parsed.data);
    await recordAuditEvent(actor.supabase, {
      action: "protected_entity.updated",
      clientId: id,
      actorId: actor.userId,
      entityType: "protected_entity",
      entityId: entity.id,
      detail: { changed: Object.keys(parsed.data) },
    });

    return NextResponse.json({ entity }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update protected entity";
    logger.error("PATCH /api/clients/[id]/entities/[entityId] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** CS-4: remove a protected entity (admin only). */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; entityId: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id, entityId } = await context.params;
    await deleteProtectedEntity(actor.supabase, entityId);
    await recordAuditEvent(actor.supabase, {
      action: "protected_entity.deleted",
      clientId: id,
      actorId: actor.userId,
      entityType: "protected_entity",
      entityId,
    });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete protected entity";
    logger.error("DELETE /api/clients/[id]/entities/[entityId] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
