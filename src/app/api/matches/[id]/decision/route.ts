import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { recordAuditEvent } from "@/modules/audit/service";
import { enqueueJob } from "@/modules/queue/service";
import { recordDecision } from "@/modules/review/service";
import { isValidDismissReason } from "@/modules/review/taxonomy";

const logger = createLogger("api-match-decision");

const DecisionSchema = z.object({
  decision: z.enum(["confirmed", "dismissed", "escalated", "reopened"]),
  reasonCode: z.string().trim().max(64).nullable().optional(),
  reason: z.string().trim().max(2000).nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(64)).max(20).nullable().optional(),
});

/** RV-4/RV-5 — record a decision on one match (audited, changeable). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const parsed = DecisionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid decision payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { decision, reasonCode, reason, labels } = parsed.data;
    if (decision === "dismissed" && reasonCode && !isValidDismissReason(reasonCode)) {
      return NextResponse.json({ error: "Unknown dismissal reason" }, { status: 400 });
    }

    const result = await recordDecision(actor.supabase, {
      matchId: id,
      actorId: actor.userId,
      decision,
      reasonCode: reasonCode ?? null,
      reason: reason ?? "",
      labels: labels ?? [],
    });

    await recordAuditEvent(actor.supabase, {
      action: `match.${decision}`,
      clientId: result.decision.client_id,
      actorId: actor.userId,
      entityType: "match",
      entityId: id,
      detail: { reasonCode: reasonCode ?? null, labels: result.labels },
    });

    // Sprint 6 (EV-1): confirming a match triggers a background evidence
    // capture so the analyst gets a write-once, hash-stamped pack. The capture
    // runs in the worker, never in the request.
    let evidenceJobId: number | null = null;
    if (decision === "confirmed") {
      try {
        const admin = createAdminSupabaseClient();
        const job = await enqueueJob(admin, {
          queue: "evidence",
          jobType: "evidence.capture",
          clientId: result.decision.client_id,
          payload: { matchId: id, capturedBy: actor.userId },
        });
        evidenceJobId = job.id;
      } catch (enqueueError) {
        logger.error("Failed to enqueue evidence capture", {
          matchId: id,
          error: enqueueError instanceof Error ? enqueueError.message : "unknown",
        });
      }
    }

    return NextResponse.json(
      {
        decision: result.decision,
        status: result.status,
        labels: result.labels,
        suggestedExclusion: result.suggestedExclusion,
        evidenceJobId,
      },
      { status: 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to record decision";
    logger.error("POST /api/matches/[id]/decision failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
