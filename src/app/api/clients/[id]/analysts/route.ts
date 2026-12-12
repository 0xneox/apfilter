import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import {
  assignAnalyst,
  listAssignments,
  unassignAnalyst,
} from "@/modules/clients/service";

const logger = createLogger("api-client-analysts");

const userIdSchema = z.object({ userId: z.string().uuid() });

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const assignments = await listAssignments(actor.supabase, id);
    return NextResponse.json({ assignments }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load analysts";
    logger.error("GET /api/clients/[id]/analysts failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** CS-2: assign an analyst to a client (admin only). */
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
    const parsed = userIdSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "A valid userId is required", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const assignment = await assignAnalyst(actor.supabase, {
      clientId: id,
      userId: parsed.data.userId,
    });
    await recordAuditEvent(actor.supabase, {
      action: "client.analyst.assigned",
      clientId: id,
      actorId: actor.userId,
      entityType: "user_client_assignment",
      entityId: assignment.id,
      detail: { userId: parsed.data.userId },
    });

    return NextResponse.json({ assignment }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to assign analyst";
    logger.error("POST /api/clients/[id]/analysts failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** CS-2: unassign an analyst from a client (admin only). */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id } = await context.params;
    const userId = new URL(request.url).searchParams.get("userId");
    const parsed = userIdSchema.safeParse({ userId });
    if (!parsed.success) {
      return NextResponse.json({ error: "A valid userId is required" }, { status: 400 });
    }

    await unassignAnalyst(actor.supabase, { clientId: id, userId: parsed.data.userId });
    await recordAuditEvent(actor.supabase, {
      action: "client.analyst.unassigned",
      clientId: id,
      actorId: actor.userId,
      entityType: "user_client_assignment",
      detail: { userId: parsed.data.userId },
    });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to unassign analyst";
    logger.error("DELETE /api/clients/[id]/analysts failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
