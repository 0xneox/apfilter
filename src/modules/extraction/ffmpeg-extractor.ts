import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { computeImagePerceptualHashWithFfmpeg } from "@/modules/dedup/phash";
import type {
  ExtractedAudioArtifact,
  ExtractedFrameArtifact,
  ExtractionBundle,
  ExtractionSourceDescriptor,
  MediaExtractionProvider,
} from "@/modules/providers/extraction";
import type { ProviderHealth } from "@/modules/providers/types";

const execFileAsync = promisify(execFile);
const logger = createLogger("ffmpeg-extractor");

async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync("ffmpeg", ["-version"], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Worker-capable media extractor using FFmpeg to extract representative frames
 * (interval + scene-change), compute 64-bit perceptual hashes, and extract audio tracks
 * from permitted local/storage/Meta-API media inputs into Supabase Storage `video-artifacts`.
 */
export class FfmpegMediaExtractionProvider implements MediaExtractionProvider {
  public readonly name = "ffmpeg-local-worker";

  async healthCheck(): Promise<ProviderHealth> {
    const available = await isFfmpegAvailable();
    return {
      providerName: this.name,
      configured: available,
      ready: available,
      details: available
        ? "ffmpeg binary is available on host."
        : "ffmpeg binary not found (expected on Vercel serverless; run media extraction on worker host).",
    };
  }

  async extractFromLocalFile(
    source: ExtractionSourceDescriptor,
    localMediaPath: string,
    options?: { frameIntervalSeconds?: number; includeSceneChanges?: boolean },
  ): Promise<ExtractionBundle> {
    const available = await isFfmpegAvailable();
    if (!available) {
      throw new AppError("ffmpeg binary is not available in this runtime.", {
        code: "FFMPEG_UNAVAILABLE",
        statusCode: 501,
      });
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), `rie-${source.videoId}-`));
    const interval = Math.max(options?.frameIntervalSeconds ?? 3, 1);
    const includeSceneChanges = options?.includeSceneChanges ?? true;

    try {
      const audioPath = path.join(workDir, "audio.mp3");
      const intervalPattern = path.join(workDir, "frame-%04d.jpg");
      const scenePattern = path.join(workDir, "scene-%04d.jpg");

      // Audio extraction may fail cleanly if the source clip has no audio stream.
      let audioExtracted = false;
      try {
        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-i",
            localMediaPath,
            "-vn",
            "-acodec",
            "libmp3lame",
            "-ar",
            "16000",
            "-ac",
            "1",
            audioPath,
          ],
          { timeout: 120_000 },
        );
        audioExtracted = true;
      } catch (audioErr) {
        logger.info("No audio stream extracted from media", {
          videoId: source.videoId,
          error: audioErr instanceof Error ? audioErr.message : "unknown",
        });
      }

      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-i",
          localMediaPath,
          "-vf",
          `fps=1/${interval},scale=768:-1`,
          "-frames:v",
          "20",
          "-q:v",
          "4",
          intervalPattern,
        ],
        { timeout: 120_000 },
      );

      if (includeSceneChanges) {
        try {
          await execFileAsync(
            "ffmpeg",
            [
              "-y",
              "-i",
              localMediaPath,
              "-vf",
              "select='gt(scene,0.35)',scale=768:-1",
              "-vsync",
              "vfr",
              "-frames:v",
              "10",
              "-q:v",
              "4",
              scenePattern,
            ],
            { timeout: 120_000 },
          );
        } catch {
          // Scene-change extraction is best-effort alongside interval frames.
        }
      }

      const admin = createAdminSupabaseClient();
      const bucket = "video-artifacts";

      let audioArtifact: ExtractedAudioArtifact | null = null;
      if (audioExtracted) {
        const audioBuffer = await fs.readFile(audioPath);
        if (audioBuffer.byteLength > 0) {
          const audioHash = crypto
            .createHash("sha256")
            .update(audioBuffer)
            .digest("hex");
          const audioStoragePath = `${source.videoId}/audio.mp3`;

          const { error: uploadErr } = await admin.storage
            .from(bucket)
            .upload(audioStoragePath, audioBuffer, {
              contentType: "audio/mpeg",
              upsert: true,
            });
          if (uploadErr) {
            throw new Error(`Failed to persist extracted audio: ${uploadErr.message}`);
          }

          audioArtifact = {
            storageBucket: bucket,
            storagePath: audioStoragePath,
            mimeType: "audio/mpeg",
            byteSize: audioBuffer.byteLength,
            sha256Hash: audioHash,
            durationSeconds: null,
          };
        }
      }

      const dirEntries = await fs.readdir(workDir);
      const intervalFiles = dirEntries
        .filter((file) => file.startsWith("frame-") && file.endsWith(".jpg"))
        .sort();
      const sceneFiles = dirEntries
        .filter((file) => file.startsWith("scene-") && file.endsWith(".jpg"))
        .sort();

      const frames: ExtractedFrameArtifact[] = [];
      const seenSha256 = new Set<string>();

      const processFrameFile = async (
        fileName: string,
        timestampMs: number,
        sceneChangeDetected: boolean,
      ) => {
        const localFramePath = path.join(workDir, fileName);
        const frameBuffer = await fs.readFile(localFramePath);
        const sha256Hash = crypto
          .createHash("sha256")
          .update(frameBuffer)
          .digest("hex");

        if (seenSha256.has(sha256Hash)) {
          return;
        }
        seenSha256.add(sha256Hash);

        const perceptualHash =
          await computeImagePerceptualHashWithFfmpeg(localFramePath);
        const storagePath = `${source.videoId}/${fileName}`;

        const { error: frameErr } = await admin.storage
          .from(bucket)
          .upload(storagePath, frameBuffer, {
            contentType: "image/jpeg",
            upsert: true,
          });

        if (frameErr) {
          throw new Error(`Failed to persist extracted frame: ${frameErr.message}`);
        }
        frames.push({
          timestampMs,
          storageBucket: bucket,
          storagePath,
          mimeType: "image/jpeg",
          byteSize: frameBuffer.byteLength,
          sha256Hash,
          perceptualHash,
          sceneChangeDetected,
        });
      };

      for (let i = 0; i < intervalFiles.length; i += 1) {
        await processFrameFile(intervalFiles[i]!, i * interval * 1000, false);
      }
      for (let i = 0; i < sceneFiles.length; i += 1) {
        await processFrameFile(sceneFiles[i]!, i * 1000, true);
      }

      return {
        audio: audioArtifact,
        frames,
        ocrObservations: [],
        metadataSnapshot: {
          extractor: this.name,
          frameIntervalSeconds: interval,
          includeSceneChanges,
          frameCount: frames.length,
        },
      };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  }

  async extractContent(
    source: ExtractionSourceDescriptor,
    options?: { frameIntervalSeconds?: number; includeSceneChanges?: boolean },
  ): Promise<ExtractionBundle> {
    const available = await isFfmpegAvailable();
    if (!available) {
      throw new AppError("ffmpeg binary is not available in this runtime.", {
        code: "FFMPEG_UNAVAILABLE",
        statusCode: 501,
      });
    }

    const admin = createAdminSupabaseClient();

    // 1. Check for operator-uploaded permitted video clip in Supabase Storage.
    const { data: uploadedClip, error: uploadedClipError } = await admin
      .from("video_assets")
      .select("storage_bucket, storage_path")
      .eq("video_id", source.videoId)
      .eq("asset_type", "video_clip")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (uploadedClipError) {
      throw new Error(`Failed to look up uploaded media: ${uploadedClipError.message}`);
    }

    if (uploadedClip) {
      const { data: blob, error } = await admin.storage
        .from(uploadedClip.storage_bucket)
        .download(uploadedClip.storage_path);

      if (error || !blob) {
        throw new Error(`Failed to download uploaded media: ${error?.message ?? "No file returned."}`);
      }
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), `rie-clip-${source.videoId}-`));
      const ext = path.extname(uploadedClip.storage_path) || ".mp4";
      const localPath = path.join(tempDir, `source${ext}`);
      try {
        await fs.writeFile(localPath, Buffer.from(await blob.arrayBuffer()));
        return await this.extractFromLocalFile(source, localPath, options);
      } finally {
        await fs.rm(tempDir, { recursive: true, force: true });
      }
    }

    // 2. Check for permitted Meta Graph mediaUrl in raw_metadata.
    if (source.accessMethod === "meta_permitted_api") {
      const { data: videoRow, error: videoRowError } = await admin
        .from("discovered_videos")
        .select("raw_metadata")
        .eq("id", source.videoId)
        .maybeSingle();
      if (videoRowError) {
        throw new Error(`Failed to load permitted Meta media metadata: ${videoRowError.message}`);
      }

      const rawMeta =
        videoRow?.raw_metadata && typeof videoRow.raw_metadata === "object"
          ? (videoRow.raw_metadata as { mediaUrl?: unknown })
          : null;
      const mediaUrl =
        typeof rawMeta?.mediaUrl === "string" ? rawMeta.mediaUrl : null;

      if (mediaUrl) {
        const res = await fetch(mediaUrl, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(`Failed to download permitted Meta media: HTTP ${res.status}.`);
        }
        const tempDir = await fs.mkdtemp(
          path.join(os.tmpdir(), `rie-meta-${source.videoId}-`),
        );
        const localPath = path.join(tempDir, "meta-media.mp4");
        try {
          await fs.writeFile(localPath, Buffer.from(await res.arrayBuffer()));
          return await this.extractFromLocalFile(source, localPath, options);
        } finally {
          await fs.rm(tempDir, { recursive: true, force: true });
        }
      }
    }

    throw new AppError(
      `No permitted media clip or Meta media_url is stored for ${source.canonicalUrl}. Upload a permitted clip or supply local media on the worker host.`,
      {
        code: "PERMITTED_MEDIA_REQUIRED",
        statusCode: 501,
      },
    );
  }
}
