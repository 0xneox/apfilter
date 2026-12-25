/**
 * Sprint 6 — India electronic-records certificate template (EV-5).
 *
 * Produces a print-ready certificate that may accompany an evidence pack when
 * electronic records are submitted as evidence in India. It follows the form
 * commonly used under section 65B of the Indian Evidence Act, 1872 (and the
 * s63(4) hash-disclosure practice): it identifies the tool, the capturing
 * user, the capture timestamp, and lists every file's SHA-256 hash.
 *
 * This is a TEMPLATE — counsel must review the wording and decide who signs
 * it (see delivery plan §10, external gates). It is not legal advice.
 */
import type { EvidenceManifest } from "./types";

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value.toFixed(exp === 0 ? 0 : 2)} ${units[exp]}`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Kolkata",
      timeZoneName: "short",
    });
  } catch {
    return iso;
  }
}

/**
 * Render the certificate as a self-contained HTML document. All untrusted
 * values are HTML-escaped; the certificate is deterministic given a manifest.
 */
export function renderEvidenceCertificate(manifest: EvidenceManifest): string {
  const analysisSection = manifest.analysis
    ? `
<h2>5. Automated analysis snapshot</h2>
<table>
  <tr><th>Category</th><td>${escapeHtml(manifest.analysis.category)} (${Math.round(manifest.analysis.categoryConfidence * 100)}%)</td></tr>
  <tr><th>About target</th><td>${manifest.analysis.isAboutTarget ? "Yes" : "No"} (${Math.round(manifest.analysis.identityConfidence * 100)}%)</td></tr>
  <tr><th>Model</th><td>${escapeHtml(manifest.analysis.modelProvider)} / ${escapeHtml(manifest.analysis.modelName)} (${escapeHtml(manifest.analysis.promptVersion)})</td></tr>
  <tr><th>Summary</th><td>${escapeHtml(manifest.analysis.summary)}</td></tr>
  <tr><th>Transcript captured</th><td>${manifest.analysis.transcript ? "Yes" : "No"}</td></tr>
  <tr><th>Evidence excerpts / claims</th><td>${manifest.analysis.evidence.length} / ${manifest.analysis.claims.length}</td></tr>
</table>
<p class="muted">Automated analysis is an aid for review and is not an independent verification of the content or its claims. Full stored analysis, transcript, evidence, and claims are included in manifest.json.</p>
`
    : `<h2>5. Automated analysis snapshot</h2><p class="muted">No analysis snapshot was available at capture time.</p>`;

  const hashRows = manifest.summary.hashes
    .map(
      (entry) => `
      <tr>
        <td>${escapeHtml(entry.fileName)}</td>
        <td class="hash">${escapeHtml(entry.sha256)}</td>
      </tr>`,
    )
    .join("\n");

  const signalRows =
    manifest.signals.length === 0
      ? `<tr><td colspan="4"><em>No detection signals recorded for this match.</em></td></tr>`
      : manifest.signals
          .map(
            (signal) => `
      <tr>
        <td>${escapeHtml(signal.signalType)}</td>
        <td>${(signal.strength ?? 0).toFixed(3)}</td>
        <td>${(signal.weight ?? 0).toFixed(3)}</td>
        <td>${(signal.contribution ?? 0).toFixed(3)}</td>
      </tr>`,
          )
          .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Electronic Evidence Certificate — ${escapeHtml(manifest.matchId)} v${manifest.version}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #1a1a1a; margin: 48px; line-height: 1.55; }
  h1 { font-size: 22px; text-align: center; margin-bottom: 4px; }
  h2 { font-size: 16px; margin-top: 28px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }
  .muted { color: #666; font-size: 12px; }
  .centre { text-align: center; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; font-size: 13px; }
  th, td { border: 1px solid #bbb; padding: 6px 8px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #f2f2f2; }
  .hash { font-family: "Courier New", monospace; font-size: 11px; word-break: break-all; }
  .declaration { margin-top: 36px; font-size: 13px; }
  .signature { margin-top: 56px; }
  .note { font-size: 11px; color: #555; margin-top: 24px; border-top: 1px solid #ddd; padding-top: 8px; }
</style>
</head>
<body>

<h1>Certificate Under Section 65B of the Indian Evidence Act, 1872</h1>
<p class="centre muted">In respect of electronic records comprising the evidence pack detailed below</p>

<h2>1. Identification of the electronic record</h2>
<table>
  <tr><th>Pack reference</th><td>${escapeHtml(manifest.matchId)} — version ${manifest.version}</td></tr>
  <tr><th>Match ID</th><td>${escapeHtml(manifest.matchId)}</td></tr>
  <tr><th>Client ID</th><td>${escapeHtml(manifest.clientId)}</td></tr>
  <tr><th>Platform</th><td>${escapeHtml(manifest.platform)}</td></tr>
  <tr><th>Source URL</th><td>${escapeHtml(manifest.contentUrl)}</td></tr>
  <tr><th>Captured at (server clock)</th><td>${escapeHtml(formatDate(manifest.capturedAt))}</td></tr>
  <tr><th>Captured by (user ID)</th><td>${escapeHtml(manifest.capturedBy ?? "system")}</td></tr>
  <tr><th>Tool &amp; version</th><td>${escapeHtml(manifest.toolVersion)}</td></tr>
  <tr><th>Decision at capture</th><td>${escapeHtml(manifest.decision.decision)}${
    manifest.decision.reason ? ` — ${escapeHtml(manifest.decision.reason)}` : ""
  }</td></tr>
  ${
    manifest.decision.labels.length > 0
      ? `<tr><th>Decision labels</th><td>${escapeHtml(manifest.decision.labels.join(", "))}</td></tr>`
      : ""
  }
</table>

<h2>2. Post &amp; account metadata</h2>
<table>
  <tr><th>Title</th><td>${escapeHtml(manifest.post.title)}</td></tr>
  <tr><th>Account</th><td>${escapeHtml(manifest.post.accountName ?? "Unknown")}${
    manifest.post.accountId ? ` (${escapeHtml(manifest.post.accountId)})` : ""
  }</td></tr>
  <tr><th>Published</th><td>${escapeHtml(manifest.post.publishedAt ?? "Unknown")}</td></tr>
  <tr><th>Discovered</th><td>${escapeHtml(formatDate(manifest.post.discoveredAt))}</td></tr>
  <tr><th>Access method</th><td>${escapeHtml(manifest.post.accessMethod)}</td></tr>
  <tr><th>Description</th><td>${escapeHtml(manifest.post.description)}</td></tr>
</table>

<h2>3. Integrity — SHA-256 hashes of all enclosed files</h2>
<p class="muted">Each file in this pack was hashed with SHA-256 at capture time. Recompute the hash of any enclosed file to verify it has not been altered.</p>
<table>
  <tr><th>File</th><th>SHA-256</th></tr>
  ${hashRows}
</table>
<p class="muted">Total: ${manifest.summary.fileCount} file(s), ${escapeHtml(formatBytes(manifest.summary.totalBytes))}.</p>

<h2>4. Detection signals (why this match was raised)</h2>
<table>
  <tr><th>Signal</th><th>Strength</th><th>Weight</th><th>Contribution</th></tr>
  ${signalRows}
</table>

  ${analysisSection}

<div class="declaration">
  <p>I, the undersigned, certify that the electronic records listed above were captured by the automated tool and version identified in this certificate, in the ordinary course of its operation, and that the SHA-256 hash values stated above were computed by that tool at the time of capture. The device and tool were operating properly throughout the period in which the information was gathered, and no unauthorised modification of the electronic record is apparent.</p>
  <p>This certificate is a template generated by the system; it must be reviewed, completed and signed by an authorised person before use in any proceeding.</p>
  <div class="signature">
    <p>Signature: ____________________________</p>
    <p>Name: ____________________________</p>
    <p>Designation: ____________________________</p>
    <p>Date: ____________________________</p>
    <p>Place: ____________________________</p>
  </div>
</div>

<p class="note">Template only — not legal advice. Counsel should confirm the wording and the signatory before relying on this certificate in court (see s65B, Indian Evidence Act, 1872, and s63(4) hash-disclosure practice).</p>
</body>
</html>`;
}
