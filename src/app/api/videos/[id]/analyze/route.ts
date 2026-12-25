import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import {
  createAdminSupabaseClient,
  createServerSupabaseClient,
} from "@/lib/supabase/server";
import { buildExtractionJobInput } from "@/modules/discovery/service";
import { enqueueJob } from "@/modules/queue/service";

const logger = createLogger("api-analyze-video");

// Enqueue-only endpoint. The heavy FFmpeg / Sarvam STT / vision / classifier work
// runs on the dedicated worker (`analyzePendingVideosForTarget`), never inside
// a serverless request. We simply reset the video to a pending state so the
// worker's next analyze-pending cycle picks it up, which avoids Vercel timeouts.
export async function POST(
  _request: Request,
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
    const admin = createAdminSupabaseClient();

    const { data: queued, error: queueError } = await admin
      .from("discovered_videos")
      .update({ ingestion_status: "discovered", last_error: null, retry_count: 0 })
      .eq("id", id)
      .select("id, client_id, scan_run_id")
      .maybeSingle();

    if (queueError) {
      return NextResponse.json({ error: queueError.message }, { status: 500 });
    }

    if (!queued) {
      return NextResponse.json({ error: "Video not found" }, { status: 404 });
    }

    // discovered_videos has no search_id column; the owning search is derived
    // from the scan run that first discovered the video.
    let searchId: string | null = null;
    if (queued.scan_run_id) {
      const { data: run } = await admin
        .from("scan_runs")
        .select("search_id")
        .eq("id", queued.scan_run_id)
        .maybeSingle();
      searchId = run?.search_id ?? null;
    }

    const extractionJob = buildExtractionJobInput({
      contentItemId: queued.id,
      searchId,
      clientId: queued.client_id,
      scanRunId: queued.scan_run_id,
    });
    if (extractionJob) {
      await enqueueJob(admin, extractionJob);
    }

    return NextResponse.json(
      {
        queued: true,
        videoId: id,
        message: "Analysis queued. The background worker will process it shortly.",
      },
      { status: 202 },
    );
  } catch (error) {
    const statusCode = error instanceof AppError ? error.statusCode : 500;
    const message =
      error instanceof Error ? error.message : "Analysis request failed";
    logger.error("POST /api/videos/[id]/analyze failed", { error: message });
    return NextResponse.json({ error: message }, { status: statusCode });
  }
}
