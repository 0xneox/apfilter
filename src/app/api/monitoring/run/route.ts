import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  MonitoringCycleInProgressError,
  runMonitoringCycle,
} from "@/modules/monitoring/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const logger = createLogger("api-monitoring-run");

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    let targetId: string | undefined;
    try {
      const body = (await request.json()) as { targetId?: unknown };
      if (typeof body?.targetId === "string" && body.targetId.trim()) {
        targetId = body.targetId.trim();
      }
    } catch {
      // Optional JSON body
    }

    const report = await runMonitoringCycle({ targetId });
    return NextResponse.json({ report }, { status: 200 });
  } catch (error) {
    if (error instanceof MonitoringCycleInProgressError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    const message = error instanceof Error ? error.message : "Monitoring cycle failed";
    logger.error("POST /api/monitoring/run failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

