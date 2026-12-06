import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  buildEvidencePackArchive,
  buildEvidencePackManifest,
  formatTimestampMs,
  renderNoticeHtml,
  sanitizeFileName,
  type EvidencePackAnalysisInput,
  type EvidencePackExhibitInput,
  type EvidencePackVideoInput,
} from "@/modules/cases/evidence-pack";
import type { RemovalCase } from "@/modules/cases/service";
import {
  allowedTransitions,
  canTransition,
  isTerminalCaseStatus,
} from "@/modules/cases/types";

function makeCase(overrides: Partial<RemovalCase> = {}): RemovalCase {
  return {
    id: "case-1",
    videoId: "video-1",
    analysisId: "analysis-1",
    status: "APPROVED",
    noticeSentAt: null,
    platformResponseAt: null,
    strikeDate: null,
    removalDate: null,
    reported: false,
    removed: false,
    screenshotPath: null,
    billingTag: null,
    platformTicketId: null,
    assignedTo: null,
    notes: "",
    evidencePackPath: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

const video: EvidencePackVideoInput = {
  id: "video-1",
  title: "Defamatory clip <b>untrue</b>",
  canonicalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
  platform: "youtube",
  platformVideoId: "abcdefghijk",
  channelName: "Troll Channel",
  channelId: "UC123",
  publishedAt: "2026-11-20T10:00:00.000Z",
  discoveredAt: "2026-11-21T09:00:00.000Z",
  accessMethod: "youtube_data_api",
  description: "Attack video",
  statistics: { viewCount: 12000, likeCount: 340, commentCount: 88 },
};

const analysis: EvidencePackAnalysisInput = {
  id: "analysis-1",
  category: "TROLL",
  categoryConfidence: 0.9,
  isAboutTarget: true,
  identityConfidence: 0.85,
  summary: "Mocking edit targeting the protected individual.",
  reasoning: "Repeated name calls and meme overlays.",
  isAiGenerated: true,
  aiLikelihood: "likely",
  manipulationType: "spliced_edit",
  manipulationEvidence: ["visual artifact near jawline", "voice mismatch"],
  modelProvider: "sarvam",
  modelName: "sarvam-105b-conversations",
  promptVersion: "v1.4",
  createdAt: "2026-11-22T00:00:00.000Z",
};

const exhibits: EvidencePackExhibitInput[] = [
  {
    fileName: "frame-000-00000s.jpg",
    assetType: "frame",
    storagePath: "video-1/frame-0.jpg",
    mimeType: "image/jpeg",
    sha256Hash: "abc123",
    timestampMs: 0,
    ocrText: null,
  },
];

describe("removal case status transitions", () => {
  it("allows documented forward transitions and blocks illegal jumps", () => {
    expect(canTransition("DETECTED", "TRIAGED")).toBe(true);
    expect(canTransition("APPROVED", "NOTICE_SENT")).toBe(true);
    expect(canTransition("NOTICE_SENT", "REMOVED")).toBe(true);
    expect(canTransition("DETECTED", "REMOVED")).toBe(false);
    expect(canTransition("CLOSED", "TRIAGED")).toBe(false);
  });

  it("treats a no-op transition as valid for idempotent updates", () => {
    expect(canTransition("NOTICE_SENT", "NOTICE_SENT")).toBe(true);
  });

  it("reports allowed transitions and terminal status", () => {
    expect(allowedTransitions("PLATFORM_REVIEW")).toEqual([
      "STRUCK",
      "REMOVED",
      "REJECTED",
      "COUNTER_NOTICE",
      "CLOSED",
    ]);
    expect(isTerminalCaseStatus("CLOSED")).toBe(true);
    expect(isTerminalCaseStatus("REMOVED")).toBe(false);
  });
});

describe("evidence pack: formatting helpers", () => {
  it("formats millisecond offsets into readable timestamps", () => {
    expect(formatTimestampMs(null)).toBe("N/A");
    expect(formatTimestampMs(-5)).toBe("N/A");
    expect(formatTimestampMs(0)).toBe("00:00");
    expect(formatTimestampMs(65_000)).toBe("01:05");
    expect(formatTimestampMs(3_725_000)).toBe("1:02:05");
  });

  it("sanitizes file names and falls back when empty", () => {
    expect(sanitizeFileName("frame 000/../x.jpg")).toBe("frame-000-..-x.jpg");
    expect(sanitizeFileName("   ")).toBe("file");
  });
});

describe("evidence pack: manifest", () => {
  it("derives summary counts, adversarial flag, and AI fields", () => {
    const manifest = buildEvidencePackManifest({
      removalCase: makeCase(),
      video,
      analysis,
      evidence: [
        {
          evidenceType: "TRANSCRIPT_EXCERPT",
          excerpt: "he is a fraud",
          timestampStartMs: 12_000,
          timestampEndMs: 15_000,
          sourceUrl: "https://www.youtube.com/watch?v=abcdefghijk",
          confidence: 0.8,
        },
      ],
      exhibits,
      generatedAt: "2026-12-06T00:00:00.000Z",
      generatedBy: "user-1",
      platformName: "YouTube",
    });

    expect(manifest.schemaVersion).toBe("1.0");
    expect(manifest.case.id).toBe("case-1");
    expect(manifest.case.status).toBe("APPROVED");
    expect(manifest.summary).toEqual({
      category: "TROLL",
      adversarial: true,
      aiGenerated: true,
      aiLikelihood: "likely",
      evidenceCount: 1,
      exhibitCount: 1,
    });
    expect(manifest.noticeFileName).toBe("notice.html");
  });

  it("marks neutral/unanalyzed content as non-adversarial", () => {
    const manifest = buildEvidencePackManifest({
      removalCase: makeCase(),
      video,
      analysis: null,
      evidence: [],
      exhibits: [],
      generatedAt: "2026-12-06T00:00:00.000Z",
      generatedBy: "user-1",
      platformName: "YouTube",
    });
    expect(manifest.summary.category).toBe("UNANALYZED");
    expect(manifest.summary.adversarial).toBe(false);
    expect(manifest.analysis).toBeNull();
  });
});

describe("evidence pack: notice HTML", () => {
  it("includes content, evidence, and escapes untrusted markup", () => {
    const manifest = buildEvidencePackManifest({
      removalCase: makeCase(),
      video,
      analysis,
      evidence: [
        {
          evidenceType: "TRANSCRIPT_EXCERPT",
          excerpt: "<script>alert(1)</script> fraud claim",
          timestampStartMs: 12_000,
          timestampEndMs: null,
          sourceUrl: null,
          confidence: 0.8,
        },
      ],
      exhibits,
      generatedAt: "2026-12-06T00:00:00.000Z",
      generatedBy: "user-1",
      platformName: "YouTube",
    });

    const html = renderNoticeHtml(manifest);
    expect(html).toContain("Content Removal Notice");
    expect(html).toContain("https://www.youtube.com/watch?v=abcdefghijk");
    expect(html).toContain("TROLL");
    expect(html).toContain("frame-000-00000s.jpg");
    expect(html).toContain("abc123");
    // Raw script tag must never survive into the rendered notice.
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    // Angle brackets in the title are escaped too.
    expect(html).toContain("Defamatory clip &lt;b&gt;untrue&lt;/b&gt;");
  });
});

describe("evidence pack: ZIP archive", () => {
  it("bundles manifest, notice, and frames and round-trips", async () => {
    const manifest = buildEvidencePackManifest({
      removalCase: makeCase(),
      video,
      analysis,
      evidence: [],
      exhibits,
      generatedAt: "2026-12-06T00:00:00.000Z",
      generatedBy: "user-1",
      platformName: "YouTube",
    });

    const buffer = await buildEvidencePackArchive({
      manifest,
      noticeHtml: renderNoticeHtml(manifest),
      frames: [
        {
          fileName: "frame-000-00000s.jpg",
          buffer: Buffer.from("fake-image-bytes"),
          mimeType: "image/jpeg",
        },
      ],
    });

    expect(buffer.byteLength).toBeGreaterThan(0);

    const zip = await JSZip.loadAsync(buffer);
    expect(zip.file("manifest.json")).toBeTruthy();
    expect(zip.file("notice.html")).toBeTruthy();
    expect(zip.file("frames/frame-000-00000s.jpg")).toBeTruthy();

    const manifestJson = JSON.parse(
      (await zip.file("manifest.json")?.async("string")) ?? "{}",
    ) as { case: { id: string }; exhibits: unknown[] };
    expect(manifestJson.case.id).toBe("case-1");
    expect(manifestJson.exhibits).toHaveLength(1);

    const frameBytes = await zip.file("frames/frame-000-00000s.jpg")?.async("string");
    expect(frameBytes).toBe("fake-image-bytes");
  });

  it("omits the frames folder when there are no captures", async () => {
    const manifest = buildEvidencePackManifest({
      removalCase: makeCase(),
      video,
      analysis: null,
      evidence: [],
      exhibits: [],
      generatedAt: "2026-12-06T00:00:00.000Z",
      generatedBy: "user-1",
      platformName: "YouTube",
    });

    const buffer = await buildEvidencePackArchive({
      manifest,
      noticeHtml: renderNoticeHtml(manifest),
      frames: [],
    });

    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files);
    expect(names).toContain("manifest.json");
    expect(names).toContain("notice.html");
    expect(names.some((name) => name.startsWith("frames/"))).toBe(false);
  });
});
