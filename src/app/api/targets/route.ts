import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  createSearchQuery,
  getActiveTargetWorkspace,
} from "@/modules/targets/service";
import { CreateSearchQuerySchema } from "@/modules/targets/types";

const logger = createLogger("api-targets");

export async function GET() {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const workspace = await getActiveTargetWorkspace();
    return NextResponse.json(workspace, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load targets";
    logger.error("GET /api/targets failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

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
    const parsed = CreateSearchQuerySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid search query payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const query = await createSearchQuery(parsed.data);
    logger.info("Created search query", {
      userId: user.id,
      targetId: query.targetId,
      platform: query.platform,
    });

    return NextResponse.json({ query }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create search query";
    logger.error("POST /api/targets failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

