import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiActor } from "@/lib/api/guard";
import { createLogger } from "@/lib/logger";
import { addMatchComment } from "@/modules/review/service";

const logger = createLogger("api-match-comments");

const CommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

/** RV-9 — add an internal comment to a match, kept with its audit record. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getApiActor();
    if (!actor) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id } = await context.params;
    const parsed = CommentSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid comment payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const comment = await addMatchComment(actor.supabase, {
      matchId: id,
      authorId: actor.userId,
      body: parsed.data.body,
    });

    return NextResponse.json({ comment }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to add comment";
    logger.error("POST /api/matches/[id]/comments failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
