import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  runDiscoveryScan,
  StartScanInputSchema,
} from "@/modules/discovery/service";

const logger = createLogger("api-scans");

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
    const parsed = StartScanInputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid scan payload", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const summary = await runDiscoveryScan({
      targetId: parsed.data.targetId,
      platform: parsed.data.platform,
      maxResultsPerQuery: parsed.data.maxResultsPerQuery,
      triggeredBy: user.id,
    });

    return NextResponse.json({ scan: summary }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scan failed";
    logger.error("POST /api/scans failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

