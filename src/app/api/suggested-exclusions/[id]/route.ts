import { NextResponse } from "next/server";
import { z } from "zod";
import { canManageClient, getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { resolveSuggestedExclusion } from "@/modules/review/service";

const logger = createLogger("api-suggested-exclusion");

const ResolveSchema = z.object({
  action: z.enum(["accept", "reject"]),
});

/**
 * RV-8 — resolve a dismissal-derived suggested exclusion. Accepting writes the
 * value into the originating search's exclusion list (allowed for workspace
 * owners and admins).
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = ResolveSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid suggestion action", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { id } = await context.params;
    const { data: suggestion, error: readError } = await actor.supabase
      .from("suggested_exclusion")
      .select("id, client_id")
      .eq("id", id)
      .maybeSingle();
    if (readError) {
      return NextResponse.json({ error: readError.message }, { status: 500 });
    }
    if (!suggestion) {
      return NextResponse.json({ error: "Suggested exclusion not found" }, { status: 404 });
    }

    if (
      parsed.data.action === "accept" &&
      !(await canManageClient(actor, suggestion.client_id))
    ) {
      return NextResponse.json(
        { error: "Workspace owner or admin role required to change exclusions" },
        { status: 403 },
      );
    }

    const result = await resolveSuggestedExclusion(actor.supabase, {
      id,
      actorId: actor.userId,
      action: parsed.data.action,
    });

    await recordAuditEvent(actor.supabase, {
      action: `suggested_exclusion.${parsed.data.action}`,
      clientId: result.suggestion.client_id,
      actorId: actor.userId,
      entityType: "suggested_exclusion",
      entityId: id,
      detail: { ruleType: result.suggestion.rule_type, value: result.suggestion.rule_value },
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to resolve suggestion";
    logger.error("POST /api/suggested-exclusions/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
