import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { analyzePendingVideosForTarget } from "@/modules/pipeline/analyze-video";

const logger = createLogger("api-analyze-pending");

const AnalyzePendingSchema = z.object({
  targetId: z.string().uuid(),
  limit: z.number().int().min(1).max(100).default(20),
  reverifyOutdatedTrolls: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = AnalyzePendingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const summary = await analyzePendingVideosForTarget(parsed.data);
    return NextResponse.json(summary, { status: 200 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "Batch analysis failed";
    logger.error("POST /api/videos/analyze-pending failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}

