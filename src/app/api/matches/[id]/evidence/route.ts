import { NextResponse } from "next/server";
import { getApiActor } from "@/lib/api/guard";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import {
  assertFeatureAllowed,
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { enqueueJob } from "@/modules/queue/service";
import { listEvidencePacks } from "@/modules/evidence/service";

const logger = createLogger("api-match-evidence");

/**
 * Sprint 6 (EV-3, EV-4): list evidence packs for a match, or trigger a new
 * write-once capture (re-capture creates a new version).
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const { packs, error } = await listEvidencePacks(actor.supabase, id);
    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }
    return NextResponse.json({ packs }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to list evidence packs";
    logger.error("GET /api/matches/[id]/evidence failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Trigger a new evidence capture (creates a new write-once version, EV-3). */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;

    // Resolve the match's client so the job is tenant-scoped.
    const { data: match } = await actor.supabase
      .from("match")
      .select("id, client_id")
      .eq("id", id)
      .maybeSingle();
    if (!match) {
      return NextResponse.json({ error: "Match not found" }, { status: 404 });
    }

    if (await isBilledUserWorkspace(actor.supabase, match.client_id)) {
      const entitlements = await getWorkspaceEntitlements(actor.supabase, match.client_id);
      try {
        assertFeatureAllowed(entitlements, "evidencePacks", "evidence packs");
      } catch (err) {
        if (err instanceof AppError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: err.statusCode },
          );
        }
        throw err;
      }
    }

    const admin = createAdminSupabaseClient();
    const job = await enqueueJob(admin, {
      queue: "evidence",
      jobType: "evidence.capture",
      clientId: match.client_id,
      payload: { matchId: id, capturedBy: actor.userId },
    });

    return NextResponse.json({ jobId: job.id, status: "queued" }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to trigger evidence capture";
    logger.error("POST /api/matches/[id]/evidence failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
