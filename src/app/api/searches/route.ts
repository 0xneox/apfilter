import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/lib/supabase/types";
import { recordAuditEvent } from "@/modules/audit/service";
import {
  assertAgentConfigAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { collectOfficialExclusions, listProtectedEntities } from "@/modules/clients/service";
import { clientQuotaErrorResponse } from "@/modules/clients/quota-errors";
import { createSearchSchema } from "@/modules/search/schema";
import {
  createSearch,
  getSearchByClientAndName,
  listSearches,
} from "@/modules/search/service";

const logger = createLogger("api-searches");

export async function GET(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const clientId = new URL(request.url).searchParams.get("clientId") ?? undefined;
    const searches = await listSearches(actor.supabase, clientId);
    return NextResponse.json({ searches }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load searches";
    logger.error("GET /api/searches failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** SC-1..SC-7: create a category-defined search (admin only). CS-4: the
 *  client's official accounts are auto-added to the exclusions. */
export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = createSearchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid search payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    if (!(await canManageClient(actor, parsed.data.clientId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (await isBilledUserWorkspace(actor.supabase, parsed.data.clientId)) {
      const entitlements = await getWorkspaceEntitlements(actor.supabase, parsed.data.clientId);
      assertAgentConfigAllowed(entitlements, {
        targetStatus: "draft",
        monitoredNamesCount: 1,
        platforms: parsed.data.platforms,
        schedule: parsed.data.schedule,
        intervalHours: parsed.data.intervalHours,
      });
    }

    const entities = await listProtectedEntities(actor.supabase, parsed.data.clientId);
    const autoExclusions = collectOfficialExclusions(entities);
    const input = {
      ...parsed.data,
      exclusionAccounts: [...new Set([...parsed.data.exclusionAccounts, ...autoExclusions])],
    };

    let search: Database["public"]["Tables"]["search"]["Row"];
    try {
      search = await createSearch(actor.supabase, input);
    } catch (error) {
      if (error instanceof AppError && error.code === "SEARCH_NAME_CONFLICT") {
        const existingSearch = await getSearchByClientAndName(
          actor.supabase,
          parsed.data.clientId,
          parsed.data.name,
        );
        return NextResponse.json(
          { error: error.message, existingSearch },
          { status: error.statusCode },
        );
      }
      throw error;
    }

    await recordAuditEvent(actor.supabase, {
      action: "search.created",
      clientId: search.client_id,
      actorId: actor.userId,
      entityType: "search",
      entityId: search.id,
      detail: { name: search.name, category: search.category, autoExclusions: autoExclusions.length },
    });

    logger.info("Created search", { userId: actor.userId, searchId: search.id });
    return NextResponse.json({ search }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create search";
    logger.error("POST /api/searches failed", { error: message });
    const quotaResponse = clientQuotaErrorResponse(error);
    if (quotaResponse) {
      return NextResponse.json({ error: quotaResponse.error }, { status: quotaResponse.status });
    }
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
