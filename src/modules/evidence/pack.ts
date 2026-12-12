/**
 * Sprint 6 — Evidence pack ZIP builder (EV-4).
 *
 * Assembles the downloadable evidence pack: a ZIP containing
 * `manifest.json`, `certificate.html`, and every captured file. The archive
 * itself is then hashed and uploaded to versioned storage.
 */
import crypto from "node:crypto";
import JSZip from "jszip";
import type { EvidenceFileRecord, EvidenceManifest } from "./types";
import { EVIDENCE_CERTIFICATE_FILE, EVIDENCE_MANIFEST_FILE } from "./types";
import { serializeManifest } from "./manifest";
import { renderEvidenceCertificate } from "./certificate";

export interface PackedEvidenceFile {
  record: EvidenceFileRecord;
  buffer: Buffer;
}

export interface BuildPackResult {
  buffer: Buffer;
  sha256: string;
  byteSize: number;
}

/**
 * Build the ZIP archive for an evidence pack. The manifest and certificate are
 * always present; captured files are added at their logical names.
 */
export async function buildEvidencePackArchive(params: {
  manifest: EvidenceManifest;
  certificateHtml: string;
  files: PackedEvidenceFile[];
}): Promise<BuildPackResult> {
  const zip = new JSZip();

  zip.file(EVIDENCE_MANIFEST_FILE, serializeManifest(params.manifest));
  zip.file(EVIDENCE_CERTIFICATE_FILE, params.certificateHtml);

  for (const file of params.files) {
    zip.file(file.record.fileName, file.buffer);
  }

  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const sha256 = sha256Hex(buffer);
  return { buffer, sha256, byteSize: buffer.byteLength };
}

/** Compute the SHA-256 hex digest of a buffer (EV-2). */
export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/** Render the certificate for a manifest (convenience for callers). */
export function certificateFor(manifest: EvidenceManifest): string {
  return renderEvidenceCertificate(manifest);
}
