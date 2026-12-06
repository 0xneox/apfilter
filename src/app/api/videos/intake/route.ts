import { NextResponse } from "next/server";
import { ValidationError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  ManualIntakeInputSchema,
  submitManualVideoUrl,
} from "@/modules/discovery/service";

const logger = createLogger("api-video-intake");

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
    const parsed = ManualIntakeInputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid video intake payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const result = await submitManualVideoUrl(parsed.data);
    return NextResponse.json(result, { status: result.inserted ? 201 : 200 });
  } catch (error) {
    const statusCode = error instanceof ValidationError ? 400 : 500;
    const message = error instanceof Error ? error.message : "Video intake failed";
    logger.error("POST /api/videos/intake failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}

