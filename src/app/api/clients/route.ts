import { NextResponse } from "next/server";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { createClientSchema } from "@/modules/clients/schema";
import { createClient, listClients } from "@/modules/clients/service";

const logger = createLogger("api-clients");

export async function GET() {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const clients = await listClients(actor.supabase);
    return NextResponse.json({ clients }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load clients";
    logger.error("GET /api/clients failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** CS-1 / CS-3: create a client (admin only). */
export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const parsed = createClientSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid client payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const client = await createClient(actor.supabase, parsed.data);
    await recordAuditEvent(actor.supabase, {
      action: "client.created",
      clientId: client.id,
      actorId: actor.userId,
      entityType: "client",
      entityId: client.id,
      detail: { name: client.name, slug: client.slug, categories: client.categories },
    });

    logger.info("Created client", { userId: actor.userId, clientId: client.id });
    return NextResponse.json({ client }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create client";
    logger.error("POST /api/clients failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
