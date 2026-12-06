import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  deleteSearchQuery,
  toggleSearchQuery,
} from "@/modules/targets/service";
import { ToggleSearchQuerySchema } from "@/modules/targets/types";

const logger = createLogger("api-target-queries");

export async function PATCH(
  request: Request,
  context: { params: Promise<{ queryId: string }> },
) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { queryId } = await context.params;
    const body = await request.json();
    const parsed = ToggleSearchQuerySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid query toggle payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const query = await toggleSearchQuery(queryId, parsed.data.isEnabled);
    logger.info("Toggled search query", {
      userId: user.id,
      queryId,
      isEnabled: query.isEnabled,
    });

    return NextResponse.json({ query }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update query";
    logger.error("PATCH /api/targets/queries/[queryId] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ queryId: string }> },
) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { queryId } = await context.params;
    await deleteSearchQuery(queryId);
    logger.info("Deleted search query", { userId: user.id, queryId });

    return NextResponse.json({ deleted: true }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete query";
    logger.error("DELETE /api/targets/queries/[queryId] failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

