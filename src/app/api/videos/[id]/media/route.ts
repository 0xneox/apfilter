import crypto from "node:crypto";
import path from "node:path";
import { NextResponse } from "next/server";
import { createLogger } from "@/lib/logger";
import {
  createAdminSupabaseClient,
  createServerSupabaseClient,
} from "@/lib/supabase/server";
import { buildExtractionJobInput } from "@/modules/discovery/service";
import { enqueueJob } from "@/modules/queue/service";

const logger = createLogger("api-video-media-upload");
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = ["video/", "audio/"];

export async function POST(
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
    const admin = createAdminSupabaseClient();

    const { data: video, error: videoError } = await admin
      .from("discovered_videos")
      .select("id, client_id, scan_run_id")
      .eq("id", id)
      .maybeSingle();

    if (videoError || !video) {
      return NextResponse.json({ error: "Video not found." }, { status: 404 });
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Attach a permitted video or audio file under field 'file'." },
        { status: 400 },
      );
    }

    if (file.size === 0 || file.size > MAX_MEDIA_BYTES) {
      return NextResponse.json(
        { error: "File must be between 1 byte and 50 MB." },
        { status: 400 },
      );
    }

    const mimeType = file.type || "video/mp4";
    if (!ALLOWED_MIME_PREFIXES.some((prefix) => mimeType.startsWith(prefix))) {
      return NextResponse.json(
        { error: `Unsupported media content type: ${mimeType}` },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const sha256Hash = crypto.createHash("sha256").update(buffer).digest("hex");
    const rawExt = path.extname(file.name || "").toLowerCase();
    const ext = /^\.[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : ".mp4";
    const bucket = "video-artifacts";
    const storagePath = `${video.id}/source${ext}`;

    const { error: uploadError } = await admin.storage
      .from(bucket)
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: true,
      });

    if (uploadError) {
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    const { data: assetRow, error: insertError } = await admin
      .from("video_assets")
      .insert({
        video_id: video.id,
        asset_type: "video_clip",
        storage_bucket: bucket,
        storage_path: storagePath,
        mime_type: mimeType,
        byte_size: buffer.byteLength,
        sha256_hash: sha256Hash,
        metadata: {
          uploadedBy: user.id,
          originalFilename: file.name,
        },
      })
      .select("id")
      .single();

    if (insertError || !assetRow) {
      return NextResponse.json(
        { error: insertError?.message ?? "Failed to record video asset." },
        { status: 500 },
      );
    }

    // Reset status to discovered so the worker or Run AI Analysis button picks up the newly supplied clip.
    await admin
      .from("discovered_videos")
      .update({ ingestion_status: "discovered", last_error: null })
      .eq("id", video.id);

    // discovered_videos has no search_id column; the owning search is derived
    // from the scan run that first discovered the video.
    let searchId: string | null = null;
    if (video.scan_run_id) {
      const { data: run } = await admin
        .from("scan_runs")
        .select("search_id")
        .eq("id", video.scan_run_id)
        .maybeSingle();
      searchId = run?.search_id ?? null;
    }

    const extractionJob = buildExtractionJobInput({
      contentItemId: video.id,
      searchId,
      clientId: video.client_id,
      scanRunId: video.scan_run_id,
    });
    if (extractionJob) {
      await enqueueJob(admin, extractionJob);
    }

    logger.info("Permitted media uploaded for video", {
      videoId: video.id,
      assetId: assetRow.id,
      byteSize: buffer.byteLength,
    });

    return NextResponse.json(
      {
        assetId: assetRow.id,
        storagePath,
        byteSize: buffer.byteLength,
      },
      { status: 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Media upload failed";
    logger.error("POST /api/videos/[id]/media failed", { error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

