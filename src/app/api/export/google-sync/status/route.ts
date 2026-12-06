import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getGoogleSyncStatus } from "@/modules/export/google-sync-status";

const logger = createLogger("api-google-sync-status");

export async function GET(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const targetId = searchParams.get("targetId") ?? undefined;
    const verify = searchParams.get("verify") === "true";

    const status = await getGoogleSyncStatus({ targetId, verify });
    return NextResponse.json({ status }, { status: 200 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message =
      error instanceof Error ? error.message : "Failed to read Google sync status";
    logger.error("GET /api/export/google-sync/status failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
