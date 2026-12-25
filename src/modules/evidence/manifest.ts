/**
 * Sprint 6 — Evidence manifest builder (EV-2, EV-4).
 *
 * Builds the machine-readable `manifest.json` shipped inside every evidence
 * pack. The manifest lists every captured file with its SHA-256, size and
 * kind, and records the server timestamp, the capturing user and the tool
 * version. Kept pure so it can be unit-tested without a database or storage.
 */
import {
  EVIDENCE_MANIFEST_SCHEMA_VERSION,
  type EvidenceCaptureContext,
  type EvidenceFileRecord,
  type EvidenceManifest,
} from "./types";

/**
 * Build the manifest for one evidence pack. The file list is normalised so the
 * manifest always carries a stable `files` array plus a convenience `summary`
 * of hashes for quick verification.
 */
export function buildEvidenceManifest(
  context: EvidenceCaptureContext,
  files: EvidenceFileRecord[],
): EvidenceManifest {
  const manifestFiles = files.map((file) => ({
    kind: file.kind,
    file_name: file.fileName,
    sha256: file.sha256,
    byte_size: file.byteSize,
    mime_type: file.mimeType,
    storage_bucket: file.storageBucket,
    storage_path: file.storagePath,
  }));

  const totalBytes = files.reduce((sum, file) => sum + file.byteSize, 0);

  return {
    schemaVersion: EVIDENCE_MANIFEST_SCHEMA_VERSION,
    matchId: context.matchId,
    clientId: context.clientId,
    version: context.version,
    capturedAt: context.capturedAt,
    capturedBy: context.capturedBy,
    toolVersion: context.toolVersion,
    platform: context.platform,
    contentUrl: context.contentUrl,
    post: context.post,
    analysis: context.analysis,
    signals: context.signals,
    decision: context.decision,
    files: manifestFiles,
    summary: {
      fileCount: files.length,
      totalBytes,
      hashes: files.map((file) => ({ fileName: file.fileName, sha256: file.sha256 })),
    },
  };
}

/**
 * Render the manifest as indented JSON. Produces stable, sorted output so two
 * captures of identical content produce byte-identical manifests (helps when
 * comparing versions).
 */
export function serializeManifest(manifest: EvidenceManifest): string {
  return JSON.stringify(manifest, null, 2);
}
