import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { updateTargetProfile } from "@/modules/targets/service";
import { UpdateTargetProfileSchema } from "@/modules/targets/types";

const logger = createLogger("api-target-detail");

export async function PATCH(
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

    const { id } = await context.params;
    const body = await request.json();
    const parsed = UpdateTargetProfileSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid target profile payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const target = await updateTargetProfile(id, parsed.data);
    logger.info("Updated target profile", {
      userId: user.id,
      targetId: target.id,
      primaryName: target.primaryName,
    });

    return NextResponse.json({ target }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update target";
    logger.error("PATCH /api/targets/[id] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

