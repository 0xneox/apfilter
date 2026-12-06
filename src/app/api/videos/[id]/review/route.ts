import { NextResponse } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ContentCategorySchema } from "@/modules/providers/types";

const logger = createLogger("api-video-review");

const CreateReviewSchema = z.object({
  analysisId: z.string().uuid().nullable().optional(),
  decision: z.enum([
    "CONFIRMED",
    "DISMISSED",
    "RECLASSIFIED",
    "NEEDS_FOLLOWUP",
    "ESCALATED",
  ]),
  overrideCategory: ContentCategorySchema.nullable().optional(),
  notes: z.string().trim().max(2000).default(""),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { id: videoId } = await context.params;
    const body = await request.json();
    const parsed = CreateReviewSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid review payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { data, error } = await supabase
      .from("review_actions")
      .insert({
        video_id: videoId,
        analysis_id: parsed.data.analysisId ?? null,
        reviewer_id: user.id,
        decision: parsed.data.decision,
        override_category: parsed.data.overrideCategory ?? null,
        notes: parsed.data.notes,
      })
      .select("*")
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message ?? "Failed to save review decision" },
        { status: 500 },
      );
    }

    logger.info("Saved human review decision", {
      videoId,
      decision: data.decision,
      reviewerId: user.id,
    });

    return NextResponse.json({ review: data }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save review";
    logger.error("POST /api/videos/[id]/review failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

