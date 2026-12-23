import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/errors";
import { getEnvironmentStatus } from "@/lib/env";
import { createLogger } from "@/lib/logger";
import type { Database, Json } from "@/lib/supabase/types";
import { FfmpegMediaExtractionProvider } from "@/modules/extraction/ffmpeg-extractor";
import {
  getWorkspaceEntitlements,
  isBilledUserWorkspace,
} from "@/modules/billing/entitlements";
import { TOKEN_COSTS } from "@/modules/billing/pricing";
import { consumeUsageCredits } from "@/modules/billing/tokens";
import {
  ensureRemoteThumbnailAsset,
  ensureYouTubeThumbnailAsset,
} from "@/modules/extraction/youtube-thumbnails";
import type { EnqueueJobInput } from "@/modules/queue/service";
import { enqueueJob } from "@/modules/queue/service";
import type { SourcePlatform } from "@/modules/providers/types";
import { fetchYouTubeCaptions } from "@/modules/extraction/youtube-captions";
import type { TranscriptSegment } from "@/modules/providers/transcription";
import type { VisionAnalysisResult, VisionProvider } from "@/modules/providers/vision";
import { SarvamTranscriptionProvider } from "@/modules/transcription/sarvam-stt";
import { SarvamVisionProvider } from "@/modules/vision/sarvam-vision";
import { collectTerms, parseBooleanQuery } from "@/modules/search/boolean-query";

const logger = createLogger("media-enrichment");

type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type AssetRow = Database["public"]["Tables"]["video_assets"]["Row"];
type TranscriptInsert = Database["public"]["Tables"]["transcripts"]["Insert"];

export interface EnrichmentJobContext {
  contentItemId: string;
  searchId: string;
  clientId: string | null;
  scanRunId: string | null;
}

export function buildTranscriptionJobInput(input: EnrichmentJobContext): EnqueueJobInput {
  return {
    queue: "transcribe",
    jobType: "transcribe.audio",
    clientId: input.clientId,
    payload: { ...input },
  };
}

export function buildDetectionJobInput(input: EnrichmentJobContext): EnqueueJobInput {
  return {
    queue: "detect",
    jobType: "detect.analyze",
    clientId: input.clientId,
    payload: { ...input },
  };
}

function isAppErrorWithCode(error: unknown, code: string): error is AppError {
  return error instanceof AppError && error.code === code;
}

function configuredVisionProvider(): VisionProvider | null {
  const env = getEnvironmentStatus();
  return env.sarvamConfigured ? new SarvamVisionProvider() : null;
}

export function shouldExtractPermittedMedia(input: {
  accessMethod: VideoRow["access_method"];
  rawMetadata: Json;
  assetTypes: AssetRow["asset_type"][];
}): boolean {
  if (input.assetTypes.includes("video_clip")) return true;
  if (input.accessMethod !== "meta_permitted_api") return false;
  if (!input.rawMetadata || typeof input.rawMetadata !== "object" || Array.isArray(input.rawMetadata)) {
    return false;
  }
  const mediaUrl = (input.rawMetadata as Record<string, Json>).mediaUrl;
  return typeof mediaUrl === "string" && Boolean(mediaUrl.trim());
}

async function loadVideo(
  supabase: SupabaseClient<Database>,
  contentItemId: string,
): Promise<VideoRow> {
  const { data, error } = await supabase
    .from("discovered_videos")
    .select("*")
    .eq("id", contentItemId)
    .maybeSingle();
  if (error || !data) throw new Error(error?.message ?? `Content item ${contentItemId} not found.`);
  return data;
}

async function loadAssets(
  supabase: SupabaseClient<Database>,
  contentItemId: string,
): Promise<AssetRow[]> {
  const { data, error } = await supabase
    .from("video_assets")
    .select("*")
    .eq("video_id", contentItemId)
    .order("timestamp_ms", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function persistTranscript(
  supabase: SupabaseClient<Database>,
  videoId: string,
  transcript: {
    provider: string;
    modelName: string | null;
    language: string | null;
    fullText: string;
    segments: TranscriptSegment[];
    confidence: number | null;
  },
): Promise<void> {
  const row: TranscriptInsert = {
    video_id: videoId,
    provider: transcript.provider,
    model_name: transcript.modelName,
    language: transcript.language,
    full_text: transcript.fullText,
    segments: transcript.segments as unknown as Json,
    confidence: transcript.confidence,
  };
  const { error } = await supabase.from("transcripts").insert(row);
  if (error) throw new Error(`Failed to persist transcript: ${error.message}`);
}

function stringValuesFromJson(value: Json): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.values(value).flatMap((entry) => {
    if (typeof entry === "string") return [entry];
    if (!Array.isArray(entry)) return [];
    return entry.filter((item): item is string => typeof item === "string");
  });
}

async function loadTranscriptionKeyterms(
  supabase: SupabaseClient<Database>,
  input: EnrichmentJobContext,
): Promise<string[]> {
  let searchQuery = supabase
    .from("search")
    .select("id, client_id, name, keywords, approved_variants, linked_entity_ids")
    .eq("id", input.searchId);
  if (input.clientId) searchQuery = searchQuery.eq("client_id", input.clientId);
  const { data: search, error: searchError } = await searchQuery.maybeSingle();
  if (searchError || !search) {
    throw new Error(searchError?.message ?? `Search ${input.searchId} not found.`);
  }

  const parsed = parseBooleanQuery(search.keywords ?? "");
  const queryTerms = parsed.ok && parsed.ast ? collectTerms(parsed.ast) : [];
  const approvedVariants =
    search.approved_variants &&
    typeof search.approved_variants === "object" &&
    !Array.isArray(search.approved_variants)
      ? Object.values(search.approved_variants).flatMap((value) =>
          Array.isArray(value)
            ? value.filter((term): term is string => typeof term === "string")
            : [],
        )
      : [];
  const entityIds = Array.isArray(search.linked_entity_ids)
    ? search.linked_entity_ids
    : [];
  let entityTerms: string[] = [];
  if (entityIds.length > 0) {
    const { data, error } = await supabase
      .from("protected_entity")
      .select("name, aliases, handles, official_accounts")
      .eq("client_id", search.client_id)
      .in("id", entityIds);
    if (error) throw new Error(error.message);
    entityTerms = (data ?? []).flatMap((entity) => [
      entity.name,
      ...(entity.aliases ?? []),
      ...stringValuesFromJson(entity.handles),
      ...stringValuesFromJson(entity.official_accounts),
    ]);
  }

  return [search.name, ...queryTerms, ...approvedVariants, ...entityTerms];
}

async function persistExtractedAssets(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
): Promise<number> {
  const extractor = new FfmpegMediaExtractionProvider();
  const bundle = await extractor.extractContent({
    videoId: video.id,
    platform: video.platform as SourcePlatform,
    platformVideoId: video.platform_video_id,
    canonicalUrl: video.canonical_url,
    accessMethod: video.access_method,
  }, { frameIntervalSeconds: 3, includeSceneChanges: true });

  const existing = await loadAssets(supabase, video.id);
  const existingPaths = new Set(existing.map((asset) => `${asset.storage_bucket}/${asset.storage_path}`));
  const newRows: Database["public"]["Tables"]["video_assets"]["Insert"][] = [];

  if (bundle.audio && !existingPaths.has(`${bundle.audio.storageBucket}/${bundle.audio.storagePath}`)) {
    newRows.push({
      video_id: video.id,
      asset_type: "audio",
      storage_bucket: bundle.audio.storageBucket,
      storage_path: bundle.audio.storagePath,
      mime_type: bundle.audio.mimeType,
      byte_size: bundle.audio.byteSize,
      sha256_hash: bundle.audio.sha256Hash,
      metadata: bundle.metadataSnapshot as Json,
    });
  }

  for (const frame of bundle.frames) {
    if (existingPaths.has(`${frame.storageBucket}/${frame.storagePath}`)) continue;
    newRows.push({
      video_id: video.id,
      asset_type: "frame",
      storage_bucket: frame.storageBucket,
      storage_path: frame.storagePath,
      mime_type: frame.mimeType,
      byte_size: frame.byteSize,
      sha256_hash: frame.sha256Hash,
      perceptual_hash: frame.perceptualHash,
      timestamp_ms: frame.timestampMs,
      metadata: {
        sceneChangeDetected: frame.sceneChangeDetected,
        extractor:
          typeof bundle.metadataSnapshot.extractor === "string"
            ? bundle.metadataSnapshot.extractor
            : "ffmpeg-local-worker",
      },
    });
  }

  if (newRows.length > 0) {
    const { error } = await supabase.from("video_assets").insert(newRows);
    if (error) throw new Error(`Failed to persist extracted media: ${error.message}`);
  }

  return newRows.length;
}

async function enrichVisualAssets(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
  assets: AssetRow[],
): Promise<{ ocrCount: number; warning?: string }> {
  let currentAssets = assets;
  if (!currentAssets.some((asset) => asset.asset_type === "frame" || asset.asset_type === "thumbnail")) {
    if (video.platform === "youtube") {
      await ensureYouTubeThumbnailAsset({
        videoId: video.id,
        platformVideoId: video.platform_video_id,
        rawMetadata: video.raw_metadata,
      });
    } else if (video.raw_metadata && typeof video.raw_metadata === "object" && !Array.isArray(video.raw_metadata)) {
      const thumbnailUrl = (video.raw_metadata as Record<string, unknown>).thumbnailUrl;
      if (typeof thumbnailUrl === "string" && thumbnailUrl.trim()) {
        await ensureRemoteThumbnailAsset({ videoId: video.id, thumbnailUrl });
      }
    }
    currentAssets = await loadAssets(supabase, video.id);
  }

  const visualAssets = currentAssets.filter(
    (asset) => asset.asset_type === "frame" || asset.asset_type === "thumbnail",
  );
  const vision = configuredVisionProvider();
  if (visualAssets.length === 0 || !vision) return { ocrCount: 0 };

  if (await isBilledUserWorkspace(supabase, video.client_id)) {
    const clientId = video.client_id!;
    const entitlements = await getWorkspaceEntitlements(supabase, clientId);
    if (!entitlements.subscriptionActive || !entitlements.plan.features.aiClassification) {
      return { ocrCount: 0, warning: "Visual OCR skipped: active paid plan required." };
    }
    try {
      await consumeUsageCredits(supabase, {
        clientId,
        tokens: TOKEN_COSTS.AI_VISION_TOKENS,
        queries: 0,
        action: "ai.vision",
        referenceType: "discovered_video",
        referenceId: video.id,
      });
    } catch (creditError) {
      return {
        ocrCount: 0,
        warning:
          creditError instanceof Error ? creditError.message : "Visual OCR skipped: token balance exhausted.",
      };
    }
  }

  let result: VisionAnalysisResult;
  try {
    result = await vision.analyzeFrames({
      videoId: video.id,
      title: video.title,
      frames: visualAssets.slice(0, 8).map((asset) => ({
        timestampMs: asset.timestamp_ms ?? 0,
        storageBucket: asset.storage_bucket,
        storagePath: asset.storage_path,
        mimeType: asset.mime_type ?? "image/jpeg",
      })),
    });
  } catch (error) {
    const warning = error instanceof Error ? error.message : "Vision provider failed.";
    logger.error("Visual analysis provider failed", { contentItemId: video.id, error: warning });
    return { ocrCount: 0, warning };
  }

  let updated = 0;
  for (const finding of result.frameFindings) {
    const text = finding.onScreenText.map((item) => item.trim()).filter(Boolean).join(" | ");
    if (!text) continue;
    const asset = visualAssets.find((item) => (item.timestamp_ms ?? 0) === finding.timestampMs);
    if (!asset || asset.ocr_text?.trim()) continue;
    const { error } = await supabase
      .from("video_assets")
      .update({ ocr_text: text })
      .eq("id", asset.id);
    if (error) throw new Error(`Failed to persist visual OCR: ${error.message}`);
    updated += 1;
  }
  return { ocrCount: updated };
}

export async function extractMediaForDetection(
  supabase: SupabaseClient<Database>,
  input: EnrichmentJobContext,
): Promise<{
  assetCount: number;
  transcriptReady: boolean;
  ocrCount: number;
  warnings: string[];
}> {
  const video = await loadVideo(supabase, input.contentItemId);
  const { error: statusError } = await supabase
    .from("discovered_videos")
    .update({ ingestion_status: "extracting", last_error: null })
    .eq("id", video.id);
  if (statusError) throw new Error(`Failed to mark content as extracting: ${statusError.message}`);

  let assetCount = 0;
  const warnings: string[] = [];
  try {
    const existingAssets = await loadAssets(supabase, video.id);
    const hasAudio = existingAssets.some((asset) => asset.asset_type === "audio");
    const hasFrames = existingAssets.some((asset) => asset.asset_type === "frame");
    if (!hasAudio || !hasFrames) {
      const hasPermittedMedia = shouldExtractPermittedMedia({
        accessMethod: video.access_method,
        rawMetadata: video.raw_metadata,
        assetTypes: existingAssets.map((asset) => asset.asset_type),
      });

      if (hasPermittedMedia) {
        try {
          assetCount += await persistExtractedAssets(supabase, video);
        } catch (error) {
          if (
            !isAppErrorWithCode(error, "PERMITTED_MEDIA_REQUIRED")
            && !isAppErrorWithCode(error, "FFMPEG_UNAVAILABLE")
          ) {
            throw error;
          }
          const warning = error.message;
          warnings.push(warning);
          logger.warn("Media extraction unavailable; continuing with permitted metadata/captions", {
            contentItemId: video.id,
            platform: video.platform,
            reason: warning,
          });
        }
      } else {
        const warning = "No operator-uploaded or permitted API media is available for extraction.";
        warnings.push(warning);
        logger.info("Using captions/thumbnail/metadata without source-media extraction", {
          contentItemId: video.id,
          platform: video.platform,
        });
      }
    }

    let transcriptReady = false;
    const { data: transcript, error: transcriptError } = await supabase
      .from("transcripts")
      .select("id, full_text")
      .eq("video_id", video.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (transcriptError) throw new Error(transcriptError.message);
    transcriptReady = Boolean(transcript?.full_text.trim());

    if (!transcriptReady && video.platform === "youtube") {
      const captions = await fetchYouTubeCaptions(video.platform_video_id);
      if (captions?.fullText.trim()) {
        await persistTranscript(supabase, video.id, captions);
        transcriptReady = true;
      }
    }

    const assets = await loadAssets(supabase, video.id);
    const visualEnrichment = await enrichVisualAssets(supabase, video, assets);
    if (visualEnrichment.warning) warnings.push(visualEnrichment.warning);
    const ocrCount = visualEnrichment.ocrCount;
    assetCount = assets.length;

    const { error: completeError } = await supabase
      .from("discovered_videos")
      .update({ ingestion_status: "extracted", last_error: null })
      .eq("id", video.id);
    if (completeError) throw new Error(`Failed to mark content extracted: ${completeError.message}`);

    await enqueueJob(supabase, buildTranscriptionJobInput(input));
    return { assetCount, transcriptReady, ocrCount, warnings };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Media extraction failed.";
    const { error: failureStatusError } = await supabase
      .from("discovered_videos")
      .update({
        ingestion_status: "failed",
        retry_count: video.retry_count + 1,
        last_error: message,
      })
      .eq("id", video.id);
    if (failureStatusError) {
      throw new Error(`${message}; failed to persist extraction failure status: ${failureStatusError.message}`);
    }
    throw error;
  }
}

export async function transcribeForDetection(
  supabase: SupabaseClient<Database>,
  input: EnrichmentJobContext,
): Promise<{ transcriptCreated: boolean; note: string }> {
  const video = await loadVideo(supabase, input.contentItemId);
  const { data: transcript, error: transcriptError } = await supabase
    .from("transcripts")
    .select("id, full_text")
    .eq("video_id", video.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (transcriptError) throw new Error(transcriptError.message);

  let transcriptCreated = false;
  let note = "No transcript available; detection will use metadata and OCR.";
  if (!transcript?.full_text.trim()) {
    const { data: audio, error: assetError } = await supabase
      .from("video_assets")
      .select("storage_bucket, storage_path")
      .eq("video_id", video.id)
      .eq("asset_type", "audio")
      .limit(1)
      .maybeSingle();
    if (assetError) throw new Error(assetError.message);

    if (audio) {
      const env = getEnvironmentStatus();
      if (env.sarvamConfigured) {
        let canTranscribe = true;
        if (await isBilledUserWorkspace(supabase, video.client_id)) {
          const clientId = video.client_id!;
          const entitlements = await getWorkspaceEntitlements(supabase, clientId);
          if (!entitlements.subscriptionActive || !entitlements.plan.features.aiClassification) {
            canTranscribe = false;
            note = "Sarvam transcription skipped: active paid plan required.";
          } else {
            try {
              await consumeUsageCredits(supabase, {
                clientId,
                tokens: TOKEN_COSTS.AI_STT_TOKENS,
                queries: 0,
                action: "ai.stt",
                referenceType: "discovered_video",
                referenceId: video.id,
              });
            } catch (creditError) {
              canTranscribe = false;
              note =
                creditError instanceof Error
                  ? `Transcription skipped: ${creditError.message}`
                  : "Transcription skipped: insufficient tokens.";
            }
          }
        }

        if (canTranscribe) {
          const provider = new SarvamTranscriptionProvider();
          try {
            const keyterms = await loadTranscriptionKeyterms(supabase, input);
            const result = await provider.transcribeAudio({
              videoId: video.id,
              audioStorageBucket: audio.storage_bucket,
              audioStoragePath: audio.storage_path,
              languageHint: video.language ?? undefined,
              keyterms,
            });
            if (result.fullText.trim()) {
              await persistTranscript(supabase, video.id, result);
              transcriptCreated = true;
              note = `Transcript created with ${provider.name}.`;
            }
          } catch (error) {
            note = `Sarvam transcription failed; detection continues without transcript: ${
              error instanceof Error ? error.message : "unknown provider error"
            }`;
            logger.error(note, { contentItemId: video.id });
          }
        }
      }
    }
  } else {
    note = "Transcript already available.";
  }

  await enqueueJob(supabase, buildDetectionJobInput(input));
  return { transcriptCreated, note };
}
