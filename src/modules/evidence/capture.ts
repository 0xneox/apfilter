/**
 * Sprint 6 — Evidence capture orchestrator (EV-1, EV-2, EV-3).
 *
 * Runs in the background worker (never in a web request). For a confirmed
 * match it:
 *   1. determines the next write-once version number,
 *   2. captures each artefact kind (screenshot, HTML, media, metadata,
 *      comments), hashing each with SHA-256,
 *   3. uploads every file to a versioned storage path (never overwritten),
 *   4. inserts the write-once evidence_pack + evidence_file rows,
 *   5. builds the manifest + India certificate, zips them with the files,
 *      and uploads the pack.
 *
 * Re-capture always creates a new version (EV-3); no existing file or pack is
 * ever mutated.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import { AppError } from "@/lib/errors";
import type { Database, AssetType, EvidenceFileKind, Json } from "@/lib/supabase/types";
import { recordAuditEvent } from "@/modules/audit/service";
import { buildEvidenceManifest } from "./manifest";
import { renderEvidenceCertificate } from "./certificate";
import { buildEvidencePackArchive, sha256Hex, type PackedEvidenceFile } from "./pack";
import {
  EVIDENCE_PACK_BUCKET,
  type EvidenceCaptureContext,
  type EvidenceAnalysisSnapshot,
  type EvidenceFileRecord,
  type EvidencePostMetadata,
} from "./types";

const logger = createLogger("evidence-capture");

/** Tool version stamped into every pack manifest (EV-2). */
export const EVIDENCE_TOOL_VERSION = "scanning-tools-evidence-v1";

const MAX_MEDIA_FILES = 6;
const HTML_FETCH_TIMEOUT_MS = 15_000;

type MatchRow = Database["public"]["Tables"]["match"]["Row"];
type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type SignalRow = Database["public"]["Tables"]["signal"]["Row"];
type DecisionRow = Database["public"]["Tables"]["match_decision"]["Row"];
type VideoAssetRow = Database["public"]["Tables"]["video_assets"]["Row"];

export interface CaptureEvidenceInput {
  matchId: string;
  /** The user who triggered the capture (the confirmer). */
  capturedBy: string | null;
}

export interface CaptureEvidenceResult {
  packId: string;
  version: number;
  storageBucket: string;
  storagePath: string;
  byteSize: number;
  fileCount: number;
  sha256: string;
}

/**
 * Capture evidence for a match and persist a write-once evidence pack.
 * Intended to run on the worker via the `evidence.capture` queue job.
 */
export async function captureEvidenceForMatch(
  supabase: SupabaseClient<Database>,
  input: CaptureEvidenceInput,
): Promise<CaptureEvidenceResult> {
  const { matchId, capturedBy } = input;

  // ---- 1. Load the match + its content + signals + latest decision -------
  const { match, video, signals, decision, analysis } = await loadMatchContext(supabase, matchId);
  if (!match || !video) {
    throw new AppError(`Match ${matchId} or its content item was not found.`, {
      code: "EVIDENCE_MATCH_NOT_FOUND",
      statusCode: 404,
    });
  }

  // ---- 2. Determine the next write-once version (EV-3) -------------------
  const version = await nextVersionForMatch(supabase, matchId);

  // ---- 3. Capture artefacts ---------------------------------------------
  const capturedAt = new Date().toISOString();
  const context: EvidenceCaptureContext = {
    matchId,
    clientId: match.client_id,
    version,
    capturedBy,
    capturedAt,
    toolVersion: EVIDENCE_TOOL_VERSION,
    platform: video.platform,
    contentUrl: video.canonical_url,
    post: buildPostMetadata(video),
    analysis,
    signals: signals.map((s) => ({
      signalType: s.signal_type,
      strength: Number(s.strength),
      weight: Number(s.weight),
      contribution: Number(s.contribution),
    })),
    decision: {
      decision: decision?.decision ?? "confirmed",
      decidedBy: decision?.actor_id ?? null,
      decidedAt: decision?.created_at ?? capturedAt,
      reason: decision?.reason ?? null,
      labels: decision?.labels ?? [],
    },
  };

  const files = await captureAllFiles(supabase, video, context);

  // ---- 4. Insert the write-once pack + file rows -------------------------
  const pack = await insertPack(supabase, context);

  const fileRecords: EvidenceFileRecord[] = [];
  for (const file of files) {
    await insertEvidenceFile(supabase, {
      packId: pack.id,
      ...file,
    });
    fileRecords.push(file);
  }

  // ---- 5. Build manifest + certificate + ZIP -----------------------------
  const manifest = buildEvidenceManifest(context, fileRecords);
  const certificateHtml = renderEvidenceCertificate(manifest);

  const packed: PackedEvidenceFile[] = files.map((file) => ({
    record: file,
    buffer: file.buffer,
  }));

  const archive = await buildEvidencePackArchive({
    manifest,
    certificateHtml,
    files: packed,
  });

  // ---- 6. Upload the ZIP to a versioned path (never overwritten) ---------
  const zipPath = versionedStoragePath(match.client_id, matchId, version, "evidence-pack.zip");
  const { error: uploadError } = await supabase.storage
    .from(EVIDENCE_PACK_BUCKET)
    .upload(zipPath, archive.buffer, {
      contentType: "application/zip",
      // Write-once: fail if the path already exists.
      upsert: false,
    });

  if (uploadError) {
    logger.error("Evidence pack ZIP upload failed", {
      matchId,
      version,
      error: uploadError.message,
    });
    throw new AppError(`Failed to upload evidence pack: ${uploadError.message}`, {
      code: "EVIDENCE_PACK_UPLOAD_ERROR",
      statusCode: 500,
    });
  }

  // ---- 7. Record the ZIP location + manifest on the pack (write-once:
  //         this is the single permitted update — completing the pack). ----
  const { data: completedPack, error: completionError } = await supabase
    .from("evidence_pack")
    .update({
      storage_bucket: EVIDENCE_PACK_BUCKET,
      storage_path: zipPath,
      byte_size: archive.byteSize,
      manifest: manifest as unknown as Json,
    })
    .eq("id", pack.id)
    .select("id")
    .maybeSingle();
  if (completionError || !completedPack) {
    throw new AppError(
      completionError?.message ?? "Evidence pack could not be marked complete.",
      {
        code: "EVIDENCE_PACK_COMPLETION_ERROR",
        statusCode: 500,
      },
    );
  }

  // ---- 8. Audit event ----------------------------------------------------
  await recordAuditEvent(supabase, {
    action: "evidence.captured",
    clientId: match.client_id,
    actorId: capturedBy,
    entityType: "evidence_pack",
    entityId: pack.id,
    detail: { matchId, version, fileCount: fileRecords.length, sha256: archive.sha256 },
  });

  logger.info("Evidence pack captured", {
    matchId,
    version,
    fileCount: fileRecords.length,
    byteSize: archive.byteSize,
    sha256: archive.sha256,
  });

  return {
    packId: pack.id,
    version,
    storageBucket: EVIDENCE_PACK_BUCKET,
    storagePath: zipPath,
    byteSize: archive.byteSize,
    fileCount: fileRecords.length,
    sha256: archive.sha256,
  };
}

// ---------------------------------------------------------------------------
// Context loading
// ---------------------------------------------------------------------------

async function loadMatchContext(
  supabase: SupabaseClient<Database>,
  matchId: string,
): Promise<{
  match: MatchRow | null;
  video: VideoRow | null;
  signals: SignalRow[];
  decision: DecisionRow | null;
  analysis: EvidenceAnalysisSnapshot | null;
}> {
  const [matchRes, signalsRes, decisionsRes] = await Promise.all([
    supabase.from("match").select("*").eq("id", matchId).maybeSingle(),
    supabase.from("signal").select("*").eq("match_id", matchId),
    supabase
      .from("match_decision")
      .select("*")
      .eq("match_id", matchId)
      .order("created_at", { ascending: false })
      .limit(1),
  ]);
  const loadError = matchRes.error ?? signalsRes.error ?? decisionsRes.error;
  if (loadError) {
    throw new AppError(`Failed to load evidence context: ${loadError.message}`, {
      code: "EVIDENCE_CONTEXT_LOAD_ERROR",
      statusCode: 500,
    });
  }
  const match = matchRes.data;

  let video: VideoRow | null = null;
  let analysis: EvidenceAnalysisSnapshot | null = null;
  if (match) {
    const videoRes = await supabase
      .from("discovered_videos")
      .select("*")
      .eq("id", match.content_item_id)
      .maybeSingle();
    if (videoRes.error) {
      throw new AppError(`Failed to load evidence content: ${videoRes.error.message}`, {
        code: "EVIDENCE_CONTEXT_LOAD_ERROR",
        statusCode: 500,
      });
    }
    video = videoRes.data ?? null;
    if (video) {
      const [analysisRes, transcriptRes] = await Promise.all([
        supabase
          .from("analyses")
          .select("*")
          .eq("video_id", video.id)
          .order("created_at", { ascending: false })
          .limit(1),
        supabase
          .from("transcripts")
          .select("*")
          .eq("video_id", video.id)
          .order("created_at", { ascending: false })
          .limit(1),
      ]);
      const contextError = analysisRes.error ?? transcriptRes.error;
      if (contextError) {
        throw new AppError(`Failed to load analysis evidence: ${contextError.message}`, {
          code: "EVIDENCE_CONTEXT_LOAD_ERROR",
          statusCode: 500,
        });
      }
      const latestAnalysis = analysisRes.data?.[0];
      const transcript = transcriptRes.data?.[0];
      if (latestAnalysis) {
        const [evidenceRes, claimsRes] = await Promise.all([
          supabase
            .from("evidence")
            .select("*")
            .eq("video_id", video.id)
            .eq("analysis_id", latestAnalysis.id)
            .order("timestamp_start_ms", { ascending: true }),
          supabase
            .from("claims")
            .select("*")
            .eq("video_id", video.id)
            .eq("analysis_id", latestAnalysis.id),
        ]);
        const relatedContextError = evidenceRes.error ?? claimsRes.error;
        if (relatedContextError) {
          throw new AppError(`Failed to load analysis evidence: ${relatedContextError.message}`, {
            code: "EVIDENCE_CONTEXT_LOAD_ERROR",
            statusCode: 500,
          });
        }
        const evidence = evidenceRes.data ?? [];
        const claims = claimsRes.data ?? [];
        analysis = {
          analysisId: latestAnalysis.id,
          analyzedAt: latestAnalysis.created_at,
          modelProvider: latestAnalysis.model_provider,
          modelName: latestAnalysis.model_name,
          promptVersion: latestAnalysis.prompt_version,
          isAboutTarget: latestAnalysis.is_about_target,
          identityConfidence: Number(latestAnalysis.identity_confidence),
          category: latestAnalysis.category,
          categoryConfidence: Number(latestAnalysis.category_confidence),
          summary: latestAnalysis.summary,
          reasoning: latestAnalysis.reasoning,
          isAiGenerated: latestAnalysis.is_ai_generated,
          aiLikelihood: latestAnalysis.ai_likelihood,
          manipulationType: latestAnalysis.manipulation_type,
          manipulationEvidence: latestAnalysis.manipulation_evidence,
          rawOutput: latestAnalysis.raw_output,
          transcript: transcript
            ? {
                provider: transcript.provider,
                modelName: transcript.model_name,
                language: transcript.language,
                confidence: transcript.confidence,
                fullText: transcript.full_text,
                segments: transcript.segments,
                createdAt: transcript.created_at,
              }
            : null,
          evidence: evidence.map((item) => ({
            type: item.evidence_type,
            excerpt: item.excerpt,
            timestampStartMs: item.timestamp_start_ms,
            timestampEndMs: item.timestamp_end_ms,
            sourceUrl: item.source_url,
            confidence: Number(item.confidence),
          })),
          claims: claims.map((claim) => ({
            claimText: claim.claim_text,
            verificationStatus: claim.verification_status,
            supportingEvidence: claim.supporting_evidence,
            contradictingEvidence: claim.contradicting_evidence,
            unknowns: claim.unknowns,
            confidence: Number(claim.confidence),
          })),
        };
      }
    }
  }

  return {
    match,
    video,
    signals: signalsRes.data ?? [],
    decision: decisionsRes.data?.[0] ?? null,
    analysis,
  };
}

/** Next write-once version = current max version + 1 (EV-3). */
export async function nextVersionForMatch(
  supabase: SupabaseClient<Database>,
  matchId: string,
): Promise<number> {
  const { data } = await supabase
    .from("evidence_pack")
    .select("version")
    .eq("match_id", matchId)
    .order("version", { ascending: false })
    .limit(1);

  const maxVersion = data && data.length > 0 ? Number(data[0]!.version) : 0;
  return maxVersion + 1;
}

// ---------------------------------------------------------------------------
// Post metadata
// ---------------------------------------------------------------------------

function buildPostMetadata(video: VideoRow): EvidencePostMetadata {
  const raw = video.raw_metadata as { statistics?: Record<string, unknown> } | null;
  const stats = raw?.statistics ?? null;
  const asNumber = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value)
      ? value
      : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
        ? Number(value)
        : null;

  return {
    platform: video.platform,
    platformContentId: video.platform_video_id,
    canonicalUrl: video.canonical_url,
    title: video.title,
    description: video.description,
    accountName: video.channel_name,
    accountId: video.channel_id,
    publishedAt: video.published_at,
    discoveredAt: video.discovered_at,
    accessMethod: video.access_method,
    statistics: stats
      ? {
          viewCount: asNumber(stats.viewCount),
          likeCount: asNumber(stats.likeCount),
          commentCount: asNumber(stats.commentCount),
        }
      : null,
    rawMetadata: video.raw_metadata,
  };
}

// ---------------------------------------------------------------------------
// File capture
// ---------------------------------------------------------------------------

interface CapturedFile extends EvidenceFileRecord {
  buffer: Buffer;
}

/**
 * Capture every artefact kind for the content item. Each file is hashed with
 * SHA-256 before being returned; the caller persists + uploads them.
 */
async function captureAllFiles(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
  context: EvidenceCaptureContext,
): Promise<CapturedFile[]> {
  const files: CapturedFile[] = [];

  // --- screenshot: best available thumbnail/frame from video_assets -------
  const screenshot = await captureScreenshot(supabase, video, context);
  if (screenshot) files.push(screenshot);

  // --- HTML archive of the public page (best-effort) ---------------------
  const html = await capturePageHtml(video, context);
  if (html) files.push(html);

  // --- media: thumbnails/frames already stored lawfully (A8) -------------
  const media = await captureMediaFiles(supabase, video, context);
  files.push(...media);

  // --- metadata: post + account JSON -------------------------------------
  files.push(captureMetadataFile(context));

  // --- comments: best-effort snapshot ------------------------------------
  const comments = await captureCommentsFile(supabase, video, context);
  files.push(comments);

  return files;
}

async function captureScreenshot(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
  context: EvidenceCaptureContext,
): Promise<CapturedFile | null> {
  const assets = await loadAssets(supabase, video.id, ["frame", "thumbnail"] as AssetType[]);
  const asset = assets[0]; // newest frame or thumbnail
  if (asset) {
    const buffer = await downloadAsset(supabase, asset);
    if (buffer) {
      return makeFile("screenshot", "screenshot.jpg", buffer, asset.mime_type ?? "image/jpeg", context);
    }
  }

  // Fallback: fetch the platform thumbnail URL directly.
  const thumbUrl = resolveThumbnailUrl(video);
  if (thumbUrl) {
    const buffer = await fetchBuffer(thumbUrl);
    if (buffer) {
      return makeFile("screenshot", "screenshot.jpg", buffer, "image/jpeg", context);
    }
  }
  return null;
}

async function capturePageHtml(
  video: VideoRow,
  context: EvidenceCaptureContext,
): Promise<CapturedFile | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTML_FETCH_TIMEOUT_MS);
    const res = await fetch(video.canonical_url, {
      signal: controller.signal,
      headers: { "User-Agent": "ScanningToolsEvidence/1.0 (+court-submittable capture)" },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const text = await res.text();
    if (!text) return null;
    return makeFile("html", "page.html", Buffer.from(text, "utf8"), "text/html", context);
  } catch (error) {
    logger.warn("Page HTML capture failed", {
      matchId: context.matchId,
      url: video.canonical_url,
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

async function captureMediaFiles(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
  context: EvidenceCaptureContext,
): Promise<CapturedFile[]> {
  const assets = await loadAssets(supabase, video.id, ["frame", "thumbnail"] as AssetType[]);
  const picked = assets.slice(0, MAX_MEDIA_FILES);
  const files: CapturedFile[] = [];
  for (let i = 0; i < picked.length; i += 1) {
    const asset = picked[i]!;
    const buffer = await downloadAsset(supabase, asset);
    if (!buffer) continue;
    const ext = asset.mime_type?.includes("png") ? "png" : "jpg";
    files.push(
      makeFile("media", `media-${String(i + 1).padStart(2, "0")}.${ext}`, buffer, asset.mime_type ?? "image/jpeg", context),
    );
  }
  return files;
}

function captureMetadataFile(context: EvidenceCaptureContext): CapturedFile {
  const payload = {
    capturedAt: context.capturedAt,
    capturedBy: context.capturedBy,
    toolVersion: context.toolVersion,
    post: context.post,
    signals: context.signals,
    decision: context.decision,
    analysis: context.analysis,
  };
  const buffer = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
  return makeFile("metadata", "metadata.json", buffer, "application/json", context);
}

async function captureCommentsFile(
  supabase: SupabaseClient<Database>,
  video: VideoRow,
  context: EvidenceCaptureContext,
): Promise<CapturedFile> {
  const stats = context.post.statistics;
  const { data: reviewComments } = await supabase
    .from("match_comment")
    .select("author_id, body, created_at")
    .eq("match_id", context.matchId)
    .order("created_at", { ascending: true });
  const payload = {
    capturedAt: context.capturedAt,
    platform: video.platform,
    contentUrl: video.canonical_url,
    commentCount: stats?.commentCount ?? null,
    platformComments: [],
    reviewComments: (reviewComments ?? []).map((comment) => ({
      authorId: comment.author_id,
      body: comment.body,
      createdAt: comment.created_at,
    })),
    note:
      (reviewComments?.length ?? 0) > 0
        ? "Platform comments were not exposed by the current connector; internal review comments are included."
        : "Platform comments were not exposed by the current connector; no internal review comments were present.",
  };
  const buffer = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
  return makeFile("comments", "comments.json", buffer, "application/json", context);
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

async function loadAssets(
  supabase: SupabaseClient<Database>,
  videoId: string,
  types: AssetType[],
): Promise<VideoAssetRow[]> {
  const { data } = await supabase
    .from("video_assets")
    .select("*")
    .eq("video_id", videoId)
    .in("asset_type", types)
    .order("timestamp_ms", { ascending: true });
  return data ?? [];
}

async function downloadAsset(
  supabase: SupabaseClient<Database>,
  asset: VideoAssetRow,
): Promise<Buffer | null> {
  try {
    const { data: blob, error } = await supabase.storage
      .from(asset.storage_bucket)
      .download(asset.storage_path);
    if (error || !blob) return null;
    return Buffer.from(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

async function fetchBuffer(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

function resolveThumbnailUrl(video: VideoRow): string | null {
  if (video.platform === "youtube") {
    return `https://i.ytimg.com/vi/${video.platform_video_id}/hqdefault.jpg`;
  }
  const meta = video.raw_metadata as { thumbnailUrl?: string; thumbnails?: { high?: { url?: string } } } | null;
  return meta?.thumbnailUrl ?? meta?.thumbnails?.high?.url ?? null;
}

/** Build a versioned storage path that can never collide with an earlier version. */
export function versionedStoragePath(
  clientId: string,
  matchId: string,
  version: number,
  fileName: string,
): string {
  return `evidence/${clientId}/${matchId}/v${version}/${fileName}`;
}

function makeFile(
  kind: EvidenceFileKind,
  fileName: string,
  buffer: Buffer,
  mimeType: string | null,
  context: EvidenceCaptureContext,
): CapturedFile {
  const sha256 = sha256Hex(buffer);
  const storagePath = versionedStoragePath(context.clientId, context.matchId, context.version, fileName);
  return {
    kind,
    fileName,
    sha256,
    byteSize: buffer.byteLength,
    mimeType,
    storageBucket: EVIDENCE_PACK_BUCKET,
    storagePath,
    buffer,
  };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

async function insertPack(
  supabase: SupabaseClient<Database>,
  context: EvidenceCaptureContext,
): Promise<{ id: string }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await supabase
      .from("evidence_pack")
      .insert({
        match_id: context.matchId,
        client_id: context.clientId,
        version: context.version,
        captured_by: context.capturedBy,
        captured_at: context.capturedAt,
        tool_version: context.toolVersion,
      })
      .select("id")
      .single();

    if (!error && data) return data;
    if (error?.code === "23505") {
      throw new AppError("Evidence pack version changed concurrently; retry capture.", {
        code: "EVIDENCE_PACK_VERSION_CONFLICT",
        statusCode: 409,
      });
    }
    throw new AppError(error?.message ?? "Failed to create evidence pack.", {
      code: "EVIDENCE_PACK_INSERT_ERROR",
      statusCode: 500,
    });
  }
  throw new AppError("Could not allocate a unique evidence pack version.", {
    code: "EVIDENCE_PACK_VERSION_CONFLICT",
    statusCode: 409,
  });
}

async function insertEvidenceFile(
  supabase: SupabaseClient<Database>,
  params: { packId: string; buffer: Buffer } & EvidenceFileRecord,
): Promise<void> {
  // Upload the raw file to its versioned path first (write-once: upsert=false).
  const { error: uploadError } = await supabase.storage
    .from(params.storageBucket)
    .upload(params.storagePath, params.buffer, {
      contentType: params.mimeType ?? "application/octet-stream",
      upsert: false,
    });

  if (uploadError) {
    throw new AppError(`Failed to upload evidence file: ${uploadError.message}`, {
      code: "EVIDENCE_FILE_UPLOAD_ERROR",
      statusCode: 500,
    });
  }

  const { error } = await supabase.from("evidence_file").insert({
    pack_id: params.packId,
    kind: params.kind,
    file_name: params.fileName,
    storage_bucket: params.storageBucket,
    storage_path: params.storagePath,
    mime_type: params.mimeType,
    sha256: params.sha256,
    byte_size: params.byteSize,
  });

  if (error) {
    throw new AppError(`Failed to record evidence file: ${error.message}`, {
      code: "EVIDENCE_FILE_INSERT_ERROR",
      statusCode: 500,
    });
  }
}
