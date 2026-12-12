import { NextResponse } from "next/server";
import { getApiActor, isAdmin } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";
import { updateSearchSchema } from "@/modules/search/schema";
import { deleteSearch, getSearch, updateSearch } from "@/modules/search/service";

const logger = createLogger("api-search-detail");

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const search = await getSearch(actor.supabase, id);
    if (!search) {
      return NextResponse.json({ error: "Search not found" }, { status: 404 });
    }
    return NextResponse.json({ search }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load search";
    logger.error("GET /api/searches/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Update a search's configuration or status (admin only). */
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
    const parsed = updateSearchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid search payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const search = await updateSearch(actor.supabase, id, parsed.data);
    await recordAuditEvent(actor.supabase, {
      action: "search.updated",
      clientId: search.client_id,
      actorId: actor.userId,
      entityType: "search",
      entityId: search.id,
      detail: { changed: Object.keys(parsed.data), status: search.status },
    });

    return NextResponse.json({ search }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update search";
    logger.error("PATCH /api/searches/[id] failed", { error: message });
    const quotaResponse = clientQuotaErrorResponse(error);
    if (quotaResponse) {
      return NextResponse.json({ error: quotaResponse.error }, { status: quotaResponse.status });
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
    if (!isAdmin(actor)) {
      return NextResponse.json({ error: "Admin role required" }, { status: 403 });
    }

    const { id } = await context.params;
    const search = await getSearch(actor.supabase, id);
    await deleteSearch(actor.supabase, id);
    await recordAuditEvent(actor.supabase, {
      action: "search.deleted",
      clientId: search?.client_id ?? null,
      actorId: actor.userId,
      entityType: "search",
      entityId: id,
    });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete search";
    logger.error("DELETE /api/searches/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
