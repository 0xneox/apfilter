/**
 * Sprint 6 — Evidence capture (EV-1 … EV-5).
 *
 * Shared types for the write-once evidence pack: every file a confirmed match
 * captures, the manifest that lists them with hashes, and the India
 * electronic-records certificate template.
 */
import type { EvidenceFileKind } from "@/lib/supabase/types";

export const EVIDENCE_MANIFEST_SCHEMA_VERSION = "1.1";
export const EVIDENCE_PACK_BUCKET = "video-artifacts";
export const EVIDENCE_MANIFEST_FILE = "manifest.json";
export const EVIDENCE_CERTIFICATE_FILE = "certificate.html";

/** A single captured artefact inside an evidence pack. */
export interface EvidenceFileRecord {
  kind: EvidenceFileKind;
  /** Logical name inside the ZIP, e.g. "screenshot.jpg". */
  fileName: string;
  sha256: string;
  byteSize: number;
  mimeType: string | null;
  /** Where the raw file lives in object storage (versioned path). */
  storageBucket: string;
  storagePath: string;
}

/** Post + account metadata captured alongside the content (EV-1). */
export interface EvidencePostMetadata {
  platform: string;
  platformContentId: string;
  canonicalUrl: string;
  title: string;
  description: string;
  accountName: string | null;
  accountId: string | null;
  publishedAt: string | null;
  discoveredAt: string;
  accessMethod: string;
  statistics: {
    viewCount?: number | null;
    likeCount?: number | null;
    commentCount?: number | null;
  } | null;
  /** Raw platform payload for forensic completeness. */
  rawMetadata: unknown;
}

export interface EvidenceAnalysisSnapshot {
  analysisId: string;
  analyzedAt: string;
  modelProvider: string;
  modelName: string;
  promptVersion: string;
  isAboutTarget: boolean;
  identityConfidence: number;
  category: string;
  categoryConfidence: number;
  summary: string;
  reasoning: string;
  isAiGenerated: boolean | null;
  aiLikelihood: string | null;
  manipulationType: string | null;
  manipulationEvidence: unknown;
  rawOutput: unknown;
  transcript: {
    provider: string;
    modelName: string | null;
    language: string | null;
    confidence: number | null;
    fullText: string;
    segments: unknown;
    createdAt: string;
  } | null;
  evidence: Array<{
    type: string;
    excerpt: string;
    timestampStartMs: number | null;
    timestampEndMs: number | null;
    sourceUrl: string | null;
    confidence: number;
  }>;
  claims: Array<{
    claimText: string;
    verificationStatus: string;
    supportingEvidence: string;
    contradictingEvidence: string;
    unknowns: string;
    confidence: number;
  }>;
}

/** One row in the manifest's files list. */
export interface EvidenceManifestFile {
  kind: EvidenceFileKind;
  file_name: string;
  sha256: string;
  byte_size: number;
  mime_type: string | null;
  storage_bucket: string;
  storage_path: string;
}

/**
 * The machine-readable manifest shipped inside every pack (EV-2, EV-4).
 * Every file carries its SHA-256; the pack records the server timestamp,
 * the capturing user and the tool version.
 */
export interface EvidenceManifest {
  schemaVersion: string;
  matchId: string;
  clientId: string;
  version: number;
  capturedAt: string;
  capturedBy: string | null;
  toolVersion: string;
  platform: string;
  contentUrl: string;
  post: EvidencePostMetadata;
  analysis: EvidenceAnalysisSnapshot | null;
  signals: {
    signalType: string;
    strength: number;
    weight: number;
    contribution: number;
  }[];
  decision: {
    decision: string;
    decidedBy: string | null;
    decidedAt: string | null;
    reason: string | null;
    labels: string[];
  };
  files: EvidenceManifestFile[];
  summary: {
    fileCount: number;
    totalBytes: number;
    hashes: { fileName: string; sha256: string }[];
  };
}

/** Inputs the capture orchestrator gathers before building the manifest. */
export interface EvidenceCaptureContext {
  matchId: string;
  clientId: string;
  version: number;
  capturedBy: string | null;
  capturedAt: string;
  toolVersion: string;
  platform: string;
  contentUrl: string;
  post: EvidencePostMetadata;
  analysis: EvidenceAnalysisSnapshot | null;
  signals: EvidenceManifest["signals"];
  decision: EvidenceManifest["decision"];
}
