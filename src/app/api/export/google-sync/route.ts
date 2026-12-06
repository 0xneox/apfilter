import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { queryFilteredDiscoveries } from "@/modules/discovery/queries";
import { syncOrmTrackerToGoogleDrive } from "@/modules/export/google-drive-sync";
import { recordGoogleSyncResult } from "@/modules/export/google-sync-status";

const logger = createLogger("api-google-sync");

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = (await request.json().catch(() => ({}))) as { targetId?: string };
    const admin = createAdminSupabaseClient();

    const { data: target, error: targetError } = body.targetId
      ? await admin.from("targets").select("*").eq("id", body.targetId).single()
      : await admin
          .from("targets")
          .select("*")
          .eq("is_active", true)
          .order("created_at", { ascending: true })
          .limit(1)
          .single();

    if (targetError || !target) {
      return NextResponse.json(
        { error: targetError?.message ?? "No active target found." },
        { status: 404 },
      );
    }

    const { items, error } = await queryFilteredDiscoveries(
      { targetId: target.id, limit: 5000 },
      admin,
    );
    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    const report = await syncOrmTrackerToGoogleDrive({
      targetSlug: target.slug,
      targetName: target.primary_name,
      items,
    });

    await recordGoogleSyncResult({
      targetId: target.id,
      targetSlug: target.slug,
      report,
    });

    return NextResponse.json({ report }, { status: 200 });
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message = error instanceof Error ? error.message : "Google sync failed";
    logger.error("POST /api/export/google-sync failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
