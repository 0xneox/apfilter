import { NextResponse } from "next/server";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { createProtectedEntitySchema } from "@/modules/clients/schema";
import { createProtectedEntity, listProtectedEntities } from "@/modules/clients/service";

const logger = createLogger("api-client-entities");

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const entities = await listProtectedEntities(actor.supabase, id);
    return NextResponse.json({ entities }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load protected entities";
    logger.error("GET /api/clients/[id]/entities failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** CS-4: add a protected person/brand (admin only). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id } = await context.params;
    const body = await request.json();
    const parsed = createProtectedEntitySchema.safeParse({ ...body, clientId: id });
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid protected entity payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const entity = await createProtectedEntity(actor.supabase, parsed.data);
    await recordAuditEvent(actor.supabase, {
      action: "protected_entity.created",
      clientId: id,
      actorId: actor.userId,
      entityType: "protected_entity",
      entityId: entity.id,
      detail: { name: entity.name, entityType: entity.entity_type },
    });

    return NextResponse.json({ entity }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create protected entity";
    logger.error("POST /api/clients/[id]/entities failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
