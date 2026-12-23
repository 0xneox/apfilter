import { NextResponse } from "next/server";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import {
  assertAgentConfigAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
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

/** Update a search's configuration or status. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const existing = await getSearch(actor.supabase, id);
    if (!existing) {
      return NextResponse.json({ error: "Search not found" }, { status: 404 });
    }
    if (!(await canManageClient(actor, existing.client_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const parsed = updateSearchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid search payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    if (await isBilledUserWorkspace(actor.supabase, existing.client_id)) {
      const entitlements = await getWorkspaceEntitlements(actor.supabase, existing.client_id);
      assertAgentConfigAllowed(entitlements, {
        targetStatus: parsed.data.status ?? existing.status,
        wasActive: existing.status === "active",
        monitoredNamesCount: Math.max(existing.monitored_names.length, 1),
        platforms: parsed.data.platforms ?? existing.platforms,
        schedule: parsed.data.schedule ?? existing.schedule,
        intervalHours:
          parsed.data.intervalHours !== undefined
            ? parsed.data.intervalHours
            : existing.interval_hours,
      });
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
    const search = await getSearch(actor.supabase, id);
    if (!search) {
      return NextResponse.json({ error: "Search not found" }, { status: 404 });
    }
    if (!(await canManageClient(actor, search.client_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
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
