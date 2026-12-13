import JSZip from "jszip";
import { getServerEnv } from "@/lib/env";
import { AppError, ValidationError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/server";
import { getCaseById, updateCase, type RemovalCase } from "@/modules/cases/service";

const logger = createLogger("evidence-pack");

export const EVIDENCE_PACK_SCHEMA_VERSION = "1.0";
export const EVIDENCE_PACK_BUCKET = "video-artifacts";
export const NOTICE_FILE_NAME = "notice.html";
export const MANIFEST_FILE_NAME = "manifest.json";
export const DEFAULT_MAX_FRAMES = 12;

export interface EvidencePackStatistics {
  viewCount?: number | null;
  likeCount?: number | null;
  commentCount?: number | null;
}

export interface EvidencePackVideoInput {
  id: string;
  title: string;
  canonicalUrl: string;
  platform: string;
  platformVideoId: string;
  channelName: string | null;
  channelId: string | null;
  channelCountry?: string | null;
  publishedAt: string | null;
  discoveredAt: string;
  accessMethod: string;
  description: string;
  statistics: EvidencePackStatistics | null;
}

export interface EvidencePackAnalysisInput {
  id: string;
  category: string;
  categoryConfidence: number | null;
  isAboutTarget: boolean;
  identityConfidence: number | null;
  summary: string;
  reasoning: string;
  isAiGenerated: boolean | null;
  aiLikelihood: string | null;
  manipulationType: string | null;
  manipulationEvidence: unknown;
  modelProvider: string | null;
  modelName: string | null;
  promptVersion: string | null;
  createdAt: string;
}

export interface EvidencePackEvidenceInput {
  evidenceType: string;
  excerpt: string;
  timestampStartMs: number | null;
  timestampEndMs: number | null;
  sourceUrl: string | null;
  confidence: number | null;
}

export interface EvidencePackExhibitInput {
  fileName: string;
  assetType: string;
  storagePath: string;
  mimeType: string | null;
  sha256Hash: string | null;
  timestampMs: number | null;
  ocrText: string | null;
}

export interface EvidencePackManifest {
  schemaVersion: string;
  generatedAt: string;
  generatedBy: string;
  platformName: string;
  noticeFileName: string;
  case: {
    id: string;
    status: string;
    noticeSentAt: string | null;
    platformResponseAt: string | null;
    strikeDate: string | null;
    removalDate: string | null;
    reported: boolean;
    removed: boolean;
    billingTag: string | null;
    platformTicketId: string | null;
    notes: string;
    createdAt: string;
    updatedAt: string;
  };
  video: EvidencePackVideoInput;
  analysis: EvidencePackAnalysisInput | null;
  evidence: EvidencePackEvidenceInput[];
  exhibits: EvidencePackExhibitInput[];
  summary: {
    category: string;
    adversarial: boolean;
    aiGenerated: boolean | null;
    aiLikelihood: string | null;
    evidenceCount: number;
    exhibitCount: number;
  };
}

const ADVERSE_CATEGORIES = new Set([
  "MEME",
  "TROLL",
  "PERSONAL_ATTACK",
  "NEGATIVE_COMMENTARY",
  "ALLEGATION",
  "MISLEADING_CONTEXT",
]);

export function resolvePlatformName(): string {
  const env = getServerEnv();
  return env.PAF_PLATFORM_NAME?.trim() || "YouTube / Instagram";
}

export function formatTimestampMs(ms: number | null): string {
  if (ms === null || ms < 0) return "N/A";
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  const mm = String(hours > 0 ? remMinutes : minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function sanitizeFileName(input: string, fallback = "file"): string {
  const cleaned = input
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}

function frameFileName(index: number, timestampMs: number | null, mimeType: string | null): string {
  const ext = mimeType?.includes("png")
    ? "png"
    : mimeType?.includes("webp")
      ? "webp"
      : "jpg";
  const position =
    timestampMs === null ? "" : `-${String(Math.round(timestampMs / 1000)).padStart(5, "0")}s`;
  return `frame-${String(index).padStart(3, "0")}${position}.${ext}`;
}

export function buildEvidencePackManifest(input: {
  removalCase: RemovalCase;
  video: EvidencePackVideoInput;
  analysis: EvidencePackAnalysisInput | null;
  evidence: EvidencePackEvidenceInput[];
  exhibits: EvidencePackExhibitInput[];
  generatedAt: string;
  generatedBy: string;
  platformName: string;
}): EvidencePackManifest {
  const category = input.analysis?.category ?? "UNANALYZED";
  return {
    schemaVersion: EVIDENCE_PACK_SCHEMA_VERSION,
    generatedAt: input.generatedAt,
    generatedBy: input.generatedBy,
    platformName: input.platformName,
    noticeFileName: NOTICE_FILE_NAME,
    case: {
      id: input.removalCase.id,
      status: input.removalCase.status,
      noticeSentAt: input.removalCase.noticeSentAt,
      platformResponseAt: input.removalCase.platformResponseAt,
      strikeDate: input.removalCase.strikeDate,
      removalDate: input.removalCase.removalDate,
      reported: input.removalCase.reported,
      removed: input.removalCase.removed,
      billingTag: input.removalCase.billingTag,
      platformTicketId: input.removalCase.platformTicketId,
      notes: input.removalCase.notes,
      createdAt: input.removalCase.createdAt,
      updatedAt: input.removalCase.updatedAt,
    },
    video: input.video,
    analysis: input.analysis,
    evidence: input.evidence,
    exhibits: input.exhibits,
    summary: {
      category,
      adversarial: ADVERSE_CATEGORIES.has(category),
      aiGenerated: input.analysis?.isAiGenerated ?? null,
      aiLikelihood: input.analysis?.aiLikelihood ?? null,
      evidenceCount: input.evidence.length,
      exhibitCount: input.exhibits.length,
    },
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatManipulationEvidence(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry)).filter(Boolean).join("; ");
  }
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function renderStatisticsRow(stats: EvidencePackStatistics | null): string {
  if (!stats) return "";
  const parts: string[] = [];
  if (stats.viewCount !== null && stats.viewCount !== undefined) {
    parts.push(`Views: ${stats.viewCount.toLocaleString("en-US")}`);
  }
  if (stats.likeCount !== null && stats.likeCount !== undefined) {
    parts.push(`Likes: ${stats.likeCount.toLocaleString("en-US")}`);
  }
  if (stats.commentCount !== null && stats.commentCount !== undefined) {
    parts.push(`Comments: ${stats.commentCount.toLocaleString("en-US")}`);
  }
  return parts.length > 0
    ? `<tr><th>Captured metrics</th><td>${escapeHtml(parts.join(" &middot; ").replaceAll("&middot;", "·"))}</td></tr>`
    : "";
}

export function renderNoticeHtml(manifest: EvidencePackManifest): string {
  const { case: caseRecord, video, analysis, evidence, exhibits, platformName } = manifest;

  const aiLine =
    analysis?.isAiGenerated === true
      ? `Likely AI-generated / synthetic media (${analysis.aiLikelihood ?? "unspecified"}${analysis.manipulationType ? `, ${analysis.manipulationType}` : ""})`
      : "Not flagged as synthetic media";

  const evidenceList =
    evidence.length === 0
      ? "<li><em>No verbatim evidence excerpts were captured for this video.</em></li>"
      : evidence
          .map((ev) => {
            const span =
              ev.timestampStartMs !== null
                ? ` &mdash; @ ${formatTimestampMs(ev.timestampStartMs)}${
                    ev.timestampEndMs !== null && ev.timestampEndMs !== ev.timestampStartMs
                      ? `&ndash;${formatTimestampMs(ev.timestampEndMs)}`
                      : ""
                  }`
                : "";
            const confidence =
              ev.confidence !== null ? ` (confidence ${Math.round(ev.confidence * 100)}%)` : "";
            return `<li><strong>[${escapeHtml(ev.evidenceType)}]</strong>${span}${confidence}<br/>"${escapeHtml(
              ev.excerpt,
            )}"${
              ev.sourceUrl
                ? `<br/><span class="muted">Source: ${escapeHtml(ev.sourceUrl)}</span>`
                : ""
            }</li>`;
          })
          .join("\n");

  const exhibitRows =
    exhibits.length === 0
      ? `<tr><td colspan="4"><em>No frame captures were available for this video.</em></td></tr>`
      : exhibits
          .map(
            (ex) => `<tr>
        <td>${escapeHtml(ex.fileName)}</td>
        <td>${escapeHtml(ex.assetType)}</td>
        <td>${ex.timestampMs !== null ? formatTimestampMs(ex.timestampMs) : "N/A"}</td>
        <td class="hash">${escapeHtml(ex.sha256Hash ?? "N/A")}</td>
      </tr>`,
          )
          .join("\n");

  const manipulation = analysis ? formatManipulationEvidence(analysis.manipulationEvidence) : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Removal Notice — ${escapeHtml(video.title)}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #1a1a1a; margin: 40px; line-height: 1.5; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  h2 { font-size: 15px; margin-top: 28px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }
  .muted { color: #666; font-size: 12px; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; font-size: 13px; }
  th, td { border: 1px solid #bbb; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f2f2f2; width: 190px; }
  ul { padding-left: 20px; }
  li { margin-bottom: 10px; font-size: 13px; }
  .hash { font-family: "Courier New", monospace; font-size: 11px; word-break: break-all; }
  .declaration { margin-top: 36px; font-size: 13px; }
  .signature { margin-top: 48px; }
</style>
</head>
<body>
<h1>Content Removal Notice</h1>
<p class="muted">Prepared for ${escapeHtml(platformName)} &middot; Generated ${escapeHtml(
    manifest.generatedAt,
  )} &middot; Case ${escapeHtml(caseRecord.id)}</p>

<h2>Subject</h2>
<p>Formal request to review and remove the following content, which targets the protected individual and violates platform policy on harassment, defamation, and/or manipulated media.</p>

<h2>Content details</h2>
<table>
  <tr><th>Title</th><td>${escapeHtml(video.title)}</td></tr>
  <tr><th>Source URL</th><td>${escapeHtml(video.canonicalUrl)}</td></tr>
  <tr><th>Platform</th><td>${escapeHtml(video.platform)}</td></tr>
  <tr><th>Platform video ID</th><td>${escapeHtml(video.platformVideoId)}</td></tr>
  <tr><th>Channel / Account</th><td>${escapeHtml(video.channelName ?? "Unknown")}</td></tr>
  ${video.platform === "youtube" && video.channelCountry
    ? `<tr><th>Channel country</th><td>${escapeHtml(video.channelCountry)}</td></tr>`
    : ""}
  <tr><th>Published</th><td>${escapeHtml(video.publishedAt ?? "Unknown")}</td></tr>
  <tr><th>Discovered</th><td>${escapeHtml(video.discoveredAt)}</td></tr>
  <tr><th>Access method</th><td>${escapeHtml(video.accessMethod)}</td></tr>
  ${renderStatisticsRow(video.statistics)}
</table>

<h2>Why it is actionable</h2>
<table>
  <tr><th>Content category</th><td>${escapeHtml(manifest.summary.category)}</td></tr>
  <tr><th>Synthetic media</th><td>${escapeHtml(aiLine)}</td></tr>
  ${
    analysis
      ? `<tr><th>Identity confidence</th><td>${Math.round(
          (analysis.identityConfidence ?? 0) * 100,
        )}%</td></tr>
  <tr><th>Category confidence</th><td>${Math.round(
    (analysis.categoryConfidence ?? 0) * 100,
  )}%</td></tr>`
      : ""
  }
</table>

<h2>Assessment summary</h2>
<p>${escapeHtml(analysis?.summary ?? "No analysis summary available.")}</p>
${
  analysis?.reasoning
    ? `<p class="muted">${escapeHtml(analysis.reasoning)}</p>`
    : ""
}
${
  manipulation
    ? `<p><strong>Manipulation signals:</strong> ${escapeHtml(manipulation)}</p>`
    : ""
}

<h2>Evidence excerpts</h2>
<ul>
${evidenceList}
</ul>

<h2>Visual exhibits (frame captures &amp; hashes)</h2>
<table>
  <tr><th>File</th><th>Type</th><th>Timestamp</th><th>SHA-256</th></tr>
  ${exhibitRows}
</table>

<h2>Case tracking</h2>
<table>
  <tr><th>Case status</th><td>${escapeHtml(caseRecord.status)}</td></tr>
  <tr><th>Notice sent</th><td>${escapeHtml(caseRecord.noticeSentAt ?? "Not yet sent")}</td></tr>
  <tr><th>Platform response</th><td>${escapeHtml(caseRecord.platformResponseAt ?? "Pending")}</td></tr>
  <tr><th>Strike date</th><td>${escapeHtml(caseRecord.strikeDate ?? "N/A")}</td></tr>
  <tr><th>Removal date</th><td>${escapeHtml(caseRecord.removalDate ?? "N/A")}</td></tr>
  <tr><th>Reported</th><td>${caseRecord.reported ? "Yes" : "No"}</td></tr>
  <tr><th>Removed</th><td>${caseRecord.removed ? "Yes" : "No"}</td></tr>
  ${
    caseRecord.platformTicketId
      ? `<tr><th>Platform ticket</th><td>${escapeHtml(caseRecord.platformTicketId)}</td></tr>`
      : ""
  }
  ${caseRecord.billingTag ? `<tr><th>Billing tag</th><td>${escapeHtml(caseRecord.billingTag)}</td></tr>` : ""}
</table>

<div class="declaration">
<p>I declare that the information above is accurate to the best of my knowledge and that this notice is submitted in good faith on behalf of the affected individual. The attached exhibits preserve the original frame captures and their cryptographic hashes as evidence of the content as it appeared at the time of capture.</p>
<div class="signature">
<p>Signature: ____________________________</p>
<p>Name / Title: ____________________________</p>
<p>Date: ${escapeHtml(manifest.generatedAt.slice(0, 10))}</p>
</div>
</div>
</body>
</html>`;
}

export interface EvidencePackFrame {
  fileName: string;
  buffer: Buffer;
  mimeType: string;
}

export async function buildEvidencePackArchive(input: {
  manifest: EvidencePackManifest;
  noticeHtml: string;
  frames: EvidencePackFrame[];
}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(MANIFEST_FILE_NAME, JSON.stringify(input.manifest, null, 2));
  zip.file(NOTICE_FILE_NAME, input.noticeHtml);

  if (input.frames.length > 0) {
    const framesFolder = zip.folder("frames");
    if (framesFolder) {
      for (const frame of input.frames) {
        framesFolder.file(frame.fileName, frame.buffer);
      }
    }
  }

  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

function extractStatistics(rawMetadata: unknown): EvidencePackStatistics | null {
  if (!rawMetadata || typeof rawMetadata !== "object") return null;
  const stats = (rawMetadata as { statistics?: unknown }).statistics;
  if (!stats || typeof stats !== "object") return null;
  const record = stats as Record<string, unknown>;
  const asNumber = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value)
      ? value
      : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
        ? Number(value)
        : null;
  return {
    viewCount: asNumber(record.viewCount),
    likeCount: asNumber(record.likeCount),
    commentCount: asNumber(record.commentCount),
  };
}

export interface GenerateEvidencePackResult {
  caseId: string;
  storageBucket: string;
  storagePath: string;
  byteSize: number;
  frameCount: number;
  evidenceCount: number;
  manifest: EvidencePackManifest;
}

/**
 * Assemble a notice-ready evidence pack for a removal case: a ZIP containing a
 * machine-readable manifest, a print-ready notice HTML, and the video's frame
 * captures. The archive is uploaded to the private `video-artifacts` bucket and
 * the resulting storage path is recorded on the case (`evidence_pack_path`).
 */
export async function generateEvidencePack(
  caseId: string,
  options: { maxFrames?: number; generatedBy?: string } = {},
): Promise<GenerateEvidencePackResult> {
  const admin = createAdminSupabaseClient();
  const { removalCase, error: caseError } = await getCaseById(caseId, admin);
  if (caseError) {
    throw new AppError(caseError, { code: "CASE_LOOKUP_ERROR", statusCode: 500 });
  }
  if (!removalCase) {
    throw new ValidationError(`Removal case ${caseId} was not found.`);
  }

  const { data: video, error: videoError } = await admin
    .from("discovered_videos")
    .select("*")
    .eq("id", removalCase.videoId)
    .maybeSingle();
  if (videoError || !video) {
    throw new ValidationError(
      videoError?.message ?? `Video ${removalCase.videoId} for case ${caseId} was not found.`,
    );
  }

  let analysisQuery = admin.from("analyses").select("*").eq("video_id", video.id);
  if (removalCase.analysisId) {
    analysisQuery = analysisQuery.eq("id", removalCase.analysisId);
  }
  const { data: analysisRows } = await analysisQuery
    .order("created_at", { ascending: false })
    .limit(1);
  const analysisRow = analysisRows?.[0] ?? null;

  const { data: evidenceRows } = await admin
    .from("evidence")
    .select("*")
    .eq("video_id", video.id)
    .order("timestamp_start_ms", { ascending: true });

  const { data: assetRows } = await admin
    .from("video_assets")
    .select("*")
    .eq("video_id", video.id)
    .in("asset_type", ["frame", "thumbnail"])
    .order("timestamp_ms", { ascending: true });

  const maxFrames = Math.min(Math.max(options.maxFrames ?? DEFAULT_MAX_FRAMES, 1), 50);
  const frameAssets = (assetRows ?? []).filter((a) => a.asset_type === "frame");
  const thumbnailAssets = (assetRows ?? []).filter((a) => a.asset_type === "thumbnail");
  const selectedAssets = (frameAssets.length > 0 ? frameAssets : thumbnailAssets).slice(
    0,
    maxFrames,
  );

  const frames: EvidencePackFrame[] = [];
  const exhibits: EvidencePackExhibitInput[] = [];

  for (let i = 0; i < selectedAssets.length; i += 1) {
    const asset = selectedAssets[i];
    if (!asset) continue;
    try {
      const { data: blob, error: downloadError } = await admin.storage
        .from(asset.storage_bucket)
        .download(asset.storage_path);
      if (downloadError || !blob) {
        logger.warn("Evidence pack frame download failed", {
          caseId,
          storagePath: asset.storage_path,
          error: downloadError?.message ?? "empty blob",
        });
        continue;
      }
      const arrayBuffer = await blob.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const fileName = frameFileName(i, asset.timestamp_ms, asset.mime_type);
      frames.push({ fileName, buffer, mimeType: asset.mime_type ?? "image/jpeg" });
      exhibits.push({
        fileName,
        assetType: asset.asset_type,
        storagePath: asset.storage_path,
        mimeType: asset.mime_type,
        sha256Hash: asset.sha256_hash,
        timestampMs: asset.timestamp_ms,
        ocrText: asset.ocr_text,
      });
    } catch (downloadErr) {
      logger.warn("Evidence pack frame download threw", {
        caseId,
        storagePath: asset.storage_path,
        error: downloadErr instanceof Error ? downloadErr.message : "unknown",
      });
    }
  }

  const evidenceInputs: EvidencePackEvidenceInput[] = (evidenceRows ?? []).map((ev) => ({
    evidenceType: ev.evidence_type,
    excerpt: ev.excerpt,
    timestampStartMs: ev.timestamp_start_ms,
    timestampEndMs: ev.timestamp_end_ms,
    sourceUrl: ev.source_url,
    confidence: ev.confidence,
  }));

  const videoInput: EvidencePackVideoInput = {
    id: video.id,
    title: video.title,
    canonicalUrl: video.canonical_url,
    platform: video.platform,
    platformVideoId: video.platform_video_id,
    channelName: video.channel_name,
    channelId: video.channel_id,
    channelCountry:
      video.platform === "youtube" && video.raw_metadata && typeof video.raw_metadata === "object"
        && !Array.isArray(video.raw_metadata)
        && typeof (video.raw_metadata as Record<string, unknown>).channelCountry === "string"
        ? (video.raw_metadata as Record<string, string>).channelCountry
        : null,
    publishedAt: video.published_at,
    discoveredAt: video.discovered_at,
    accessMethod: video.access_method,
    description: video.description,
    statistics: extractStatistics(video.raw_metadata),
  };

  const analysisInput: EvidencePackAnalysisInput | null = analysisRow
    ? {
        id: analysisRow.id,
        category: analysisRow.category,
        categoryConfidence: analysisRow.category_confidence,
        isAboutTarget: analysisRow.is_about_target,
        identityConfidence: analysisRow.identity_confidence,
        summary: analysisRow.summary,
        reasoning: analysisRow.reasoning,
        isAiGenerated: analysisRow.is_ai_generated,
        aiLikelihood: analysisRow.ai_likelihood,
        manipulationType: analysisRow.manipulation_type,
        manipulationEvidence: analysisRow.manipulation_evidence,
        modelProvider: analysisRow.model_provider,
        modelName: analysisRow.model_name,
        promptVersion: analysisRow.prompt_version,
        createdAt: analysisRow.created_at,
      }
    : null;

  const manifest = buildEvidencePackManifest({
    removalCase,
    video: videoInput,
    analysis: analysisInput,
    evidence: evidenceInputs,
    exhibits,
    generatedAt: new Date().toISOString(),
    generatedBy: options.generatedBy ?? "system",
    platformName: resolvePlatformName(),
  });

  const archive = await buildEvidencePackArchive({
    manifest,
    noticeHtml: renderNoticeHtml(manifest),
    frames,
  });

  const storagePath = `${caseId}/evidence-pack.zip`;
  const { error: uploadError } = await admin.storage
    .from(EVIDENCE_PACK_BUCKET)
    .upload(storagePath, archive, { contentType: "application/zip", upsert: true });

  if (uploadError) {
    throw new AppError(`Failed to upload evidence pack: ${uploadError.message}`, {
      code: "EVIDENCE_PACK_UPLOAD_ERROR",
      statusCode: 500,
    });
  }

  await updateCase(caseId, { evidencePackPath: storagePath }, admin);

  logger.info("Generated evidence pack", {
    caseId,
    storagePath,
    byteSize: archive.byteLength,
    frameCount: frames.length,
    evidenceCount: evidenceInputs.length,
  });

  return {
    caseId,
    storageBucket: EVIDENCE_PACK_BUCKET,
    storagePath,
    byteSize: archive.byteLength,
    frameCount: frames.length,
    evidenceCount: evidenceInputs.length,
    manifest,
  };
}
