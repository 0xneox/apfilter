/**
 * Sprint 6 — Evidence capture tests (EV-1 … EV-5).
 *
 * Covers the pure, testable surface of the evidence module: manifest
 * construction, SHA-256 hashing, write-once version paths, the India
 * electronic-records certificate template, and the ZIP pack archive.
 */
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, EvidenceFileKind } from "@/lib/supabase/types";
import {
  EVIDENCE_MANIFEST_SCHEMA_VERSION,
  EVIDENCE_PACK_BUCKET,
  type EvidenceCaptureContext,
  type EvidenceFileRecord,
  type EvidencePostMetadata,
} from "@/modules/evidence/types";
import { buildEvidenceManifest, serializeManifest } from "@/modules/evidence/manifest";
import { renderEvidenceCertificate } from "@/modules/evidence/certificate";
import { buildEvidencePackArchive, sha256Hex } from "@/modules/evidence/pack";
import { nextVersionForMatch, versionedStoragePath } from "@/modules/evidence/capture";

function makePost(overrides: Partial<EvidencePostMetadata> = {}): EvidencePostMetadata {
  return {
    platform: "youtube",
    platformContentId: "pv-123",
    canonicalUrl: "https://www.youtube.com/watch?v=pv-123",
    title: "Defamatory clip about the target",
    description: "Maliciously edited content",
    accountName: "Troll Channel",
    accountId: "UC-troll",
    publishedAt: "2026-01-05T10:00:00.000Z",
    discoveredAt: "2026-01-06T09:00:00.000Z",
    accessMethod: "youtube_data_api",
    statistics: { viewCount: 12000, likeCount: 340, commentCount: 88 },
    rawMetadata: { thumbnails: { high: { url: "https://i.ytimg.com/vi/pv-123/hqdefault.jpg" } } },
    ...overrides,
  };
}

function makeContext(overrides: Partial<EvidenceCaptureContext> = {}): EvidenceCaptureContext {
  return {
    matchId: "match-1",
    clientId: "client-1",
    version: 1,
    capturedBy: "user-1",
    capturedAt: "2026-01-10T12:00:00.000Z",
    toolVersion: "scanning-tools-evidence-v1",
    platform: "youtube",
    contentUrl: "https://www.youtube.com/watch?v=pv-123",
    post: makePost(),
    analysis: null,
    signals: [
      { signalType: "keyword_match", strength: 0.9, weight: 0.5, contribution: 0.45 },
      { signalType: "named_entity", strength: 0.8, weight: 0.3, contribution: 0.24 },
    ],
    decision: {
      decision: "confirmed",
      decidedBy: "user-1",
      decidedAt: "2026-01-10T12:00:00.000Z",
      reason: "Multiple strong signals and named-entity match",
      labels: ["defamation", "manipulated_media"],
    },
    ...overrides,
  };
}

function makeFile(overrides: Partial<EvidenceFileRecord> = {}): EvidenceFileRecord {
  const kind = (overrides.kind ?? "screenshot") as EvidenceFileKind;
  const fileName = overrides.fileName ?? "screenshot.jpg";
  return {
    kind,
    fileName,
    sha256: "a".repeat(64),
    byteSize: 1024,
    mimeType: "image/jpeg",
    storageBucket: EVIDENCE_PACK_BUCKET,
    storagePath: `evidence/client-1/match-1/v1/${fileName}`,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Manifest builder (EV-2, EV-4)
// ---------------------------------------------------------------------------

describe("buildEvidenceManifest", () => {
  it("stamps the manifest schema version, ids, and tool version", () => {
    const manifest = buildEvidenceManifest(makeContext(), [makeFile()]);
    expect(manifest.schemaVersion).toBe(EVIDENCE_MANIFEST_SCHEMA_VERSION);
    expect(manifest.matchId).toBe("match-1");
    expect(manifest.clientId).toBe("client-1");
    expect(manifest.version).toBe(1);
    expect(manifest.toolVersion).toBe("scanning-tools-evidence-v1");
    expect(manifest.capturedBy).toBe("user-1");
  });

  it("lists every captured file with its SHA-256 and byte size", () => {
    const files = [
      makeFile({ kind: "screenshot", fileName: "screenshot.jpg", sha256: "1".repeat(64) }),
      makeFile({ kind: "html", fileName: "page.html", sha256: "2".repeat(64), byteSize: 4096 }),
      makeFile({ kind: "metadata", fileName: "metadata.json", sha256: "3".repeat(64), byteSize: 512 }),
    ];
    const manifest = buildEvidenceManifest(makeContext(), files);

    expect(manifest.files).toHaveLength(3);
    expect(manifest.files.map((f) => f.file_name)).toEqual([
      "screenshot.jpg",
      "page.html",
      "metadata.json",
    ]);
    expect(manifest.files.map((f) => f.kind)).toEqual(["screenshot", "html", "metadata"]);
    expect(manifest.files[0]!.sha256).toBe("1".repeat(64));
    expect(manifest.files[1]!.byte_size).toBe(4096);
  });

  it("summarises file count, total bytes, and a flat hash list for quick verification", () => {
    const files = [
      makeFile({ fileName: "a.jpg", sha256: "a".repeat(64), byteSize: 100 }),
      makeFile({ fileName: "b.jpg", sha256: "b".repeat(64), byteSize: 200 }),
    ];
    const manifest = buildEvidenceManifest(makeContext(), files);

    expect(manifest.summary.fileCount).toBe(2);
    expect(manifest.summary.totalBytes).toBe(300);
    expect(manifest.summary.hashes).toEqual([
      { fileName: "a.jpg", sha256: "a".repeat(64) },
      { fileName: "b.jpg", sha256: "b".repeat(64) },
    ]);
  });

  it("carries the decision signals through for forensic explainability", () => {
    const manifest = buildEvidenceManifest(makeContext(), []);
    expect(manifest.signals).toHaveLength(2);
    expect(manifest.signals[0]!.signalType).toBe("keyword_match");
    expect(manifest.signals[1]!.strength).toBeCloseTo(0.8);
    expect(manifest.decision.decision).toBe("confirmed");
    expect(manifest.decision.labels).toEqual(["defamation", "manipulated_media"]);
  });

  it("produces a stable JSON serialisation", () => {
    const manifest = buildEvidenceManifest(makeContext(), [makeFile()]);
    const json = serializeManifest(manifest);
    const reparsed = JSON.parse(json) as ReturnType<typeof buildEvidenceManifest>;
    expect(reparsed.matchId).toBe(manifest.matchId);
    expect(reparsed.files).toHaveLength(1);
    expect(json).toContain(`"schemaVersion": "1.1"`);
  });

  it("preserves analysis, transcript, evidence, and claim context in the manifest", () => {
    const analysis = {
      analysisId: "analysis-1",
      analyzedAt: "2026-01-10T10:00:00.000Z",
      modelProvider: "sarvam",
      modelName: "model-1",
      promptVersion: "v3",
      isAboutTarget: true,
      identityConfidence: 0.91,
      category: "ALLEGATION",
      categoryConfidence: 0.85,
      summary: "The clip makes an allegation about the target.",
      reasoning: "The target is named in the transcript.",
      isAiGenerated: false,
      aiLikelihood: "none",
      manipulationType: "none",
      manipulationEvidence: [],
      rawOutput: { summary: "The clip makes an allegation." },
      transcript: {
        provider: "sarvam",
        modelName: "transcription-1",
        language: "en",
        confidence: 0.9,
        fullText: "A transcript excerpt naming the target.",
        segments: [],
        createdAt: "2026-01-10T09:00:00.000Z",
      },
      evidence: [{
        type: "TRANSCRIPT_EXCERPT",
        excerpt: "naming the target",
        timestampStartMs: 1000,
        timestampEndMs: 2500,
        sourceUrl: null,
        confidence: 0.9,
      }],
      claims: [{
        claimText: "A claim about the target.",
        verificationStatus: "UNVERIFIED",
        supportingEvidence: "",
        contradictingEvidence: "",
        unknowns: "No independent source was found.",
        confidence: 0.6,
      }],
    };
    const manifest = buildEvidenceManifest(makeContext({ analysis }), []);
    expect(manifest.analysis).toEqual(analysis);
  });
});

// ---------------------------------------------------------------------------
// SHA-256 hashing (EV-2)
// ---------------------------------------------------------------------------

describe("sha256Hex", () => {
  it("computes a deterministic 64-char lowercase hex digest", () => {
    const digest = sha256Hex(Buffer.from("hello evidence", "utf8"));
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(sha256Hex(Buffer.from("hello evidence", "utf8")));
  });

  it("differentiates distinct inputs", () => {
    const a = sha256Hex(Buffer.from("version-1", "utf8"));
    const b = sha256Hex(Buffer.from("version-2", "utf8"));
    expect(a).not.toBe(b);
  });

  it("accepts strings directly", () => {
    expect(sha256Hex("same-input")).toBe(sha256Hex(Buffer.from("same-input", "utf8")));
  });
});

// ---------------------------------------------------------------------------
// Write-once versioning (EV-3)
// ---------------------------------------------------------------------------

describe("versionedStoragePath", () => {
  it("embeds client, match, version and file name so paths never collide", () => {
    const v1 = versionedStoragePath("client-1", "match-1", 1, "screenshot.jpg");
    const v2 = versionedStoragePath("client-1", "match-1", 2, "screenshot.jpg");
    expect(v1).toBe("evidence/client-1/match-1/v1/screenshot.jpg");
    expect(v2).toBe("evidence/client-1/match-1/v2/screenshot.jpg");
    expect(v1).not.toBe(v2);
  });

  it("keeps tenants isolated in the path", () => {
    const a = versionedStoragePath("client-A", "match-1", 1, "x.jpg");
    const b = versionedStoragePath("client-B", "match-1", 1, "x.jpg");
    expect(a.startsWith("evidence/client-A/")).toBe(true);
    expect(b.startsWith("evidence/client-B/")).toBe(true);
  });
});

describe("nextVersionForMatch", () => {
  function makeSupabaseWithVersions(versions: number[]): SupabaseClient<Database> {
    const rows = versions.map((version) => ({ version }));
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: rows.slice(0, 1), error: null }),
    };
    return {
      from: vi.fn().mockReturnValue(chain),
    } as unknown as SupabaseClient<Database>;
  }

  it("starts at version 1 when no pack exists yet", async () => {
    const supabase = makeSupabaseWithVersions([]);
    const version = await nextVersionForMatch(supabase, "match-1");
    expect(version).toBe(1);
  });

  it("increments from the highest existing version", async () => {
    const supabase = makeSupabaseWithVersions([3]);
    const version = await nextVersionForMatch(supabase, "match-1");
    expect(version).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// India electronic-records certificate (EV-5)
// ---------------------------------------------------------------------------

describe("renderEvidenceCertificate", () => {
  const manifest = buildEvidenceManifest(
    makeContext(),
    [makeFile({ fileName: "screenshot.jpg", sha256: "f".repeat(64) })],
  );

  it("renders the s65B heading and identifying fields", () => {
    const html = renderEvidenceCertificate(manifest);
    expect(html).toContain("Section 65B of the Indian Evidence Act, 1872");
    expect(html).toContain("match-1");
    expect(html).toContain("version 1");
    expect(html).toContain("scanning-tools-evidence-v1");
    expect(html).toContain("Captured by");
  });

  it("lists every file's SHA-256 hash for integrity verification", () => {
    const html = renderEvidenceCertificate(manifest);
    expect(html).toContain("screenshot.jpg");
    expect(html).toContain("f".repeat(64));
    expect(html).toContain("SHA-256");
  });

  it("shows the detection signals and the decision", () => {
    const html = renderEvidenceCertificate(manifest);
    expect(html).toContain("keyword_match");
    expect(html).toContain("named_entity");
    expect(html).toContain("confirmed");
    expect(html).toContain("defamation");
  });

  it("labels automated analysis as review context, not independent verification", () => {
    const html = renderEvidenceCertificate(buildEvidenceManifest(
      makeContext({
        analysis: {
          analysisId: "analysis-1",
          analyzedAt: "2026-01-10T10:00:00.000Z",
          modelProvider: "sarvam",
          modelName: "model-1",
          promptVersion: "v3",
          isAboutTarget: true,
          identityConfidence: 0.91,
          category: "ALLEGATION",
          categoryConfidence: 0.85,
          summary: "The clip makes an allegation.",
          reasoning: "The target is named.",
          isAiGenerated: false,
          aiLikelihood: "none",
          manipulationType: "none",
          manipulationEvidence: [],
          rawOutput: {},
          transcript: null,
          evidence: [],
          claims: [],
        },
      }),
      [],
    ));
    expect(html).toContain("Automated analysis is an aid for review");
    expect(html).toContain("model-1");
  });

  it("HTML-escapes untrusted values from the manifest", () => {
    const evilPost = makePost({
      title: "<script>alert(1)</script>",
      accountName: '<a href="evil">x</a>',
      description: "& more bad stuff",
    });
    const safeManifest = buildEvidenceManifest(makeContext({ post: evilPost }), []);
    const html = renderEvidenceCertificate(safeManifest);
    // Raw angle brackets must be escaped away.
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain('href="evil"');
    expect(html).toContain("&amp; more bad stuff");
  });

  it("renders a self-contained HTML document", () => {
    const html = renderEvidenceCertificate(manifest);
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("</html>");
  });
});

// ---------------------------------------------------------------------------
// ZIP pack archive (EV-4)
// ---------------------------------------------------------------------------

describe("buildEvidencePackArchive", () => {
  it("packages the manifest, certificate, and all captured files into a ZIP", async () => {
    const context = makeContext();
    const files = [
      makeFile({ fileName: "screenshot.jpg", sha256: "1".repeat(64) }),
      makeFile({ fileName: "metadata.json", sha256: "2".repeat(64) }),
    ];
    const manifest = buildEvidenceManifest(context, files);
    const certificateHtml = renderEvidenceCertificate(manifest);

    const packed = files.map((record) => ({
      record,
      buffer: Buffer.from(`bytes for ${record.fileName}`, "utf8"),
    }));

    const archive = await buildEvidencePackArchive({
      manifest,
      certificateHtml,
      files: packed,
    });

    expect(archive.buffer.byteLength).toBeGreaterThan(0);
    expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(archive.byteSize).toBe(archive.buffer.byteLength);

    // Round-trip: read the ZIP back and verify every entry.
    const zip = await JSZip.loadAsync(archive.buffer);
    const names = Object.keys(zip.files);
    expect(names).toEqual(
      expect.arrayContaining(["manifest.json", "certificate.html", "screenshot.jpg", "metadata.json"]),
    );

    const manifestText = await zip.file("manifest.json")!.async("string");
    expect(JSON.parse(manifestText).matchId).toBe("match-1");

    const certText = await zip.file("certificate.html")!.async("string");
    expect(certText).toContain("Section 65B");

    const screenshotText = await zip.file("screenshot.jpg")!.async("string");
    expect(screenshotText).toBe("bytes for screenshot.jpg");
  });

  it("always includes the manifest and certificate even when no files are captured", async () => {
    const manifest = buildEvidenceManifest(makeContext(), []);
    const archive = await buildEvidencePackArchive({
      manifest,
      certificateHtml: renderEvidenceCertificate(manifest),
      files: [],
    });
    const zip = await JSZip.loadAsync(archive.buffer);
    expect(Object.keys(zip.files)).toEqual(
      expect.arrayContaining(["manifest.json", "certificate.html"]),
    );
  });
});
