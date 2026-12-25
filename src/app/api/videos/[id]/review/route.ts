import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const logger = createLogger("api-video-review");

/**
 * Video-level review records are retained for history only. New decisions must
 * target a scored match so the review queue, discovery feed, and reports share
 * the same source of truth.
 */
export async function POST() {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    return NextResponse.json(
      {
        error:
          "Video-level review is no longer supported. Open a scored match in the Review queue to record a decision.",
      },
      { status: 409 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not verify the user.";
    logger.error("POST /api/videos/[id]/review failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
