import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { recordAuditEvent } from "@/modules/audit/service";
import { recordBulkDecisions } from "@/modules/review/service";
import { isValidDismissReason } from "@/modules/review/taxonomy";

const logger = createLogger("api-match-bulk");

const BulkSchema = z.object({
  matchIds: z.array(z.string().uuid()).min(1).max(200),
  decision: z.enum(["confirmed", "dismissed", "escalated", "reopened"]),
  reasonCode: z.string().trim().max(64).nullable().optional(),
  reason: z.string().trim().max(2000).nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(64)).max(20).nullable().optional(),
});

/** RV-6 — apply the same decision to many matches, with a per-item audit row. */
export async function POST(request: Request) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const parsed = BulkSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid bulk decision payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { matchIds, decision, reasonCode, reason, labels } = parsed.data;
    if (decision === "dismissed" && reasonCode && !isValidDismissReason(reasonCode)) {
      return NextResponse.json({ error: "Unknown dismissal reason" }, { status: 400 });
    }

    const result = await recordBulkDecisions(actor.supabase, matchIds, {
      actorId: actor.userId,
      decision,
      reasonCode: reasonCode ?? null,
      reason: reason ?? "",
      labels: labels ?? [],
    });

    // One summary audit event; each match also has its own decision row (RV-6).
    await recordAuditEvent(actor.supabase, {
      action: `match.bulk.${decision}`,
      actorId: actor.userId,
      entityType: "match",
      detail: { requested: matchIds.length, updated: result.updated, failed: result.failed },
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to apply bulk decision";
    logger.error("POST /api/matches/bulk failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
