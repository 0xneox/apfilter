import crypto from "node:crypto";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

const logger = createLogger("youtube-thumbnails");

interface ThumbnailMap {
  maxres?: { url?: string };
  standard?: { url?: string };
  high?: { url?: string };
  medium?: { url?: string };
}

export function resolveYouTubeThumbnailUrl(
  platformVideoId: string,
  rawMetadata: unknown,
): string {
  const meta =
    rawMetadata && typeof rawMetadata === "object"
      ? (rawMetadata as { thumbnails?: ThumbnailMap })
      : null;
  const thumbs = meta?.thumbnails;

  return (
    thumbs?.high?.url ??
    thumbs?.standard?.url ??
    thumbs?.maxres?.url ??
    thumbs?.medium?.url ??
    `https://i.ytimg.com/vi/${platformVideoId}/hqdefault.jpg`
  );
}

export async function ensureRemoteThumbnailAsset(options: {
  videoId: string;
  thumbnailUrl: string;
}): Promise<{
  storageBucket: string;
  storagePath: string;
  mimeType: string;
} | null> {
  const admin = createAdminSupabaseClient();

  const { data: existing } = await admin
    .from("video_assets")
    .select("storage_bucket, storage_path, mime_type")
    .eq("video_id", options.videoId)
    .eq("asset_type", "thumbnail")
    .limit(1)
    .maybeSingle();

  if (existing) {
    return {
      storageBucket: existing.storage_bucket,
      storagePath: existing.storage_path,
      mimeType: existing.mime_type ?? "image/jpeg",
    };
  }

  try {
    const res = await fetch(options.thumbnailUrl, { cache: "no-store" });
    if (!res.ok) {
      return null;
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength === 0) {
      return null;
    }

    const contentType = res.headers.get("content-type") ?? "image/jpeg";
    const bucket = "video-artifacts";
    const storagePath = `${options.videoId}/thumbnail.jpg`;
    const sha256Hash = crypto.createHash("sha256").update(buffer).digest("hex");

    const { error: uploadErr } = await admin.storage
      .from(bucket)
      .upload(storagePath, buffer, {
        contentType,
        upsert: true,
      });

    if (uploadErr) {
      logger.warn("Failed to upload thumbnail", {
        videoId: options.videoId,
        error: uploadErr.message,
      });
      return null;
    }

    await admin.from("video_assets").insert({
      video_id: options.videoId,
      asset_type: "thumbnail",
      storage_bucket: bucket,
      storage_path: storagePath,
      mime_type: contentType,
      byte_size: buffer.byteLength,
      sha256_hash: sha256Hash,
      timestamp_ms: 0,
      metadata: { sourceUrl: options.thumbnailUrl },
    });

    return {
      storageBucket: bucket,
      storagePath,
      mimeType: contentType,
    };
  } catch (error) {
    logger.warn("Thumbnail fetch failed", {
      videoId: options.videoId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

/**
 * Ingests the official YouTube thumbnail into `video-artifacts` and `video_assets`
 * so captionless YouTube Shorts/videos still receive visual/OCR inspection.
 */
export async function ensureYouTubeThumbnailAsset(options: {
  videoId: string;
  platformVideoId: string;
  rawMetadata: unknown;
}): Promise<{
  storageBucket: string;
  storagePath: string;
  mimeType: string;
} | null> {
  const url = resolveYouTubeThumbnailUrl(
    options.platformVideoId,
    options.rawMetadata,
  );
  return ensureRemoteThumbnailAsset({
    videoId: options.videoId,
    thumbnailUrl: url,
  });
}

