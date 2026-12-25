import ExcelJS from "exceljs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { EnrichedDiscoveryItem } from "@/modules/discovery/queries";
import type { Database } from "@/lib/supabase/types";
import {
  buildAccountLink,
  buildCsvString,
  buildXlsxBuffer,
  type ExportIntelligenceRow,
} from "@/modules/export/formatter";
import {
  buildOrmTrackerDatasets,
  buildOrmTrackerXlsxBuffer,
} from "@/modules/export/orm-tracker";
import {
  confirmedMatchIdsForPeriod,
  filterReportRows,
  loadEvidenceScreenshotAttachments,
  matchConfidenceInRange,
  nextScheduledRun,
  reportCategory,
} from "@/modules/export/report";
import { isOfficialChannel } from "@/modules/targets/official-channels";
import { INITIAL_TARGET_SLUG } from "@/modules/targets/defaults";

const SAMPLE_ROWS: ExportIntelligenceRow[] = [
  {
    videoId: "550e8400-e29b-41d4-a716-446655440001",
    platform: "youtube",
    platformVideoId: "abc123xyz",
    title: 'आचार्य प्रशान्त - Acharya Prashant Meme "Test"',
    channelName: "Satire Clip",
    originalUrl: "https://www.youtube.com/shorts/abc123xyz",
    accessMethod: "youtube_data_api",
    ingestionStatus: "analyzed",
    liveStatus: "unknown",
    publishedAt: "2026-12-01T10:00:00Z",
    discoveredAt: "2026-12-06T03:00:00Z",
    views: 12345,
    comments: 234,
    channelCountry: "IN",
    matchConfidence: 0.91,
    isAboutTarget: true,
    identityConfidence: 0.94,
    category: "MEME",
    categoryConfidence: 0.88,
    aiSummary: "Edited meme clip mocking Acharya Prashant.",
    reasoning: "Explicit name overlay and spoken audio.",
    evidenceSummary: "[OCR_TEXT @ 0:04] आचार्य प्रशान्त meme",
    claimsSummary: "",
    latestReviewDecision: "CONFIRMED",
    decisionMaker: "Analyst",
    decisionAt: "2026-12-07T10:00:00Z",
    accountLink: "https://www.youtube.com/channel/UCabc",
    evidencePackLink: "/api/matches/match-1/evidence/pack-1/download",
    screenshotStatus: "Attached to Evidence Screenshots sheet",
    evidenceHashes: "screenshot.jpg: abc123",
    aiDetection: "",
  },
];

describe("Sprint 7 scheduled report cadence", () => {
  it("plans the next daily run at the configured UTC hour", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const next = nextScheduledRun("daily", now, 6);
    expect(next.toISOString()).toBe("2026-12-11T06:00:00.000Z");
  });

  it("plans the next weekly run on the selected weekday", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const next = nextScheduledRun("weekly", now, 6, 1);
    expect(next.toISOString()).toBe("2026-12-14T06:00:00.000Z");
  });

  it("moves a same-weekday run into the following week", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const next = nextScheduledRun("weekly", now, 6, 3);
    expect(next.toISOString()).toBe("2026-12-16T06:00:00.000Z");
  });
});

describe("intelligence export formatter", () => {
  it("uses only selected columns in report CSV output", () => {
    const csv = buildCsvString(SAMPLE_ROWS, ["title", "category"]);
    expect(csv).toContain("Title,Category");
    expect(csv).toContain("Acharya Prashant Meme");
    expect(csv).not.toContain("Original URL");
  });

  it("uses only selected columns in report XLSX output", async () => {
    const buffer = await buildXlsxBuffer(SAMPLE_ROWS, ["category", "title"]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer,
    );
    const sheet = workbook.getWorksheet("Reputation Intelligence");
    expect(sheet?.getRow(1).values).toEqual([undefined, "Category", "Title"]);
    expect(sheet?.getRow(2).values).toEqual([undefined, "MEME", SAMPLE_ROWS[0]?.title]);
  });

  it("embeds captured evidence screenshots on a dedicated worksheet", async () => {
    const buffer = await buildXlsxBuffer(SAMPLE_ROWS, [], [{
      videoId: SAMPLE_ROWS[0]!.videoId,
      title: SAMPLE_ROWS[0]!.title,
      publishedAt: SAMPLE_ROWS[0]!.publishedAt,
      buffer: Buffer.from("not-a-real-image"),
      extension: "jpeg",
    }]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer,
    );
    const sheet = workbook.getWorksheet("Evidence Screenshots");
    expect(sheet?.getRow(1).values).toEqual([
      undefined,
      "Video ID",
      "Title",
      "Date Uploaded",
      "Screenshot",
    ]);
    expect(sheet?.getImages()).toHaveLength(1);
  });

  it("builds UTF-8 BOM CSV with escaped quotes and Devanagari text", () => {
    const csv = buildCsvString(SAMPLE_ROWS);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Original URL");
    expect(csv).toContain("https://www.youtube.com/shorts/abc123xyz");
    expect(csv).toContain('"आचार्य प्रशान्त - Acharya Prashant Meme ""Test"""');
    expect(csv).toContain("Views");
    expect(csv).toContain("12345");
    expect(csv).toContain("234");
    expect(csv).toContain("IN");
    expect(csv).toContain("Date Uploaded");
    expect(csv).toContain("MEME");
    expect(csv).toContain("AI Detection");
    expect(csv).toContain("Decision Maker");
    expect(csv).toContain("Evidence SHA-256");
    expect(csv).toContain("unknown");
  });

  it("builds safe account profile links only when the platform identity is valid", () => {
    expect(buildAccountLink({
      platform: "youtube",
      channel_id: "UCabc",
      channel_name: "Channel",
    })).toBe("https://www.youtube.com/channel/UCabc");
    expect(buildAccountLink({
      platform: "instagram",
      channel_id: null,
      channel_name: "@example.handle",
    })).toBe("https://www.instagram.com/example.handle/");
    expect(buildAccountLink({
      platform: "instagram",
      channel_id: null,
      channel_name: "javascript:alert(1)",
    })).toBe("");
  });

  describe("Sprint 7 report data correctness", () => {
    it("uses the latest confirming decision timestamp, not match creation time", () => {
      const start = "2026-12-01T00:00:00.000Z";
      const end = "2026-12-31T23:59:59.999Z";
      const rows = [
        { match_id: "in-period", decision: "confirmed", created_at: "2026-12-10T12:00:00.000Z" },
        { match_id: "in-period", decision: "dismissed", created_at: "2026-12-20T12:00:00.000Z" },
        { match_id: "still-confirmed", decision: "confirmed", created_at: "2026-12-11T12:00:00.000Z" },
        { match_id: "after-period", decision: "confirmed", created_at: "2027-01-02T12:00:00.000Z" },
      ] as const;
      expect(confirmedMatchIdsForPeriod([...rows], start, end)).toEqual(["still-confirmed"]);
    });

    it("does not mistake search categories for content classification", () => {
      expect(reportCategory("MEME")).toBe("MEME");
      expect(reportCategory("defamation")).toBe("UNANALYZED");
    });

    it("applies platform/category and match-confidence filters", () => {
      expect(filterReportRows(SAMPLE_ROWS, { platform: "youtube", category: "MEME" })).toHaveLength(1);
      expect(filterReportRows(SAMPLE_ROWS, { platform: "instagram" })).toHaveLength(0);
      expect(matchConfidenceInRange(0.7, { minConfidence: 0.6, maxConfidence: 0.8 })).toBe(true);
      expect(matchConfidenceInRange(0.9, { maxConfidence: 0.8 })).toBe(false);
    });
  });

  it("builds a valid XLSX workbook readable by ExcelJS", async () => {
    const buffer = await buildXlsxBuffer(SAMPLE_ROWS);
    expect(buffer.subarray(0, 2).toString("utf8")).toBe("PK");

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer,
    );
    const sheet = wb.getWorksheet("Reputation Intelligence");
    expect(sheet).toBeDefined();
    expect(sheet?.rowCount).toBe(2);
    expect(sheet?.getRow(2).getCell(2).value).toBe("MEME");
    expect(sheet?.getRow(1).values).toContain("Views");
    expect(sheet?.getRow(1).values).toContain("Comments");
    expect(sheet?.getRow(1).values).toContain("Channel Country");
  });

  it("identifies official Acharya Prashant channels while excluding third-party channels", () => {
    expect(isOfficialChannel({ channelHandle: "@ShriPrashant" })).toBe(true);
    expect(isOfficialChannel({ channelName: "ज्ञान मस्ती" })).toBe(true);
    expect(isOfficialChannel({ channelId: "UC10GYPVQ1-vJsuW2g1UwRMw" })).toBe(true);
    expect(isOfficialChannel({ channelHandle: "@dharmdawa", channelName: "DharmDawa" })).toBe(
      false,
    );
  });

  it("builds a clean 6-tab ORM Tracker workbook excluding official channels from adverse tabs", async () => {
    const baseVideo = {
      target_id: "t-1",
      client_id: null,
      scan_run_id: null,
      platform: "youtube" as const,
      access_method: "youtube_data_api" as const,
      description: "",
      published_at: "2026-12-01T10:00:00Z",
      duration_seconds: 45,
      is_short: true,
      language: "hi",
      ingestion_status: "analyzed" as const,
      live_status: "unknown" as const,
      duplicate_of_video_id: null,
      retry_count: 0,
      last_error: null,
      discovered_at: "2026-12-06T03:00:00Z",
      created_at: "2026-12-06T03:00:00Z",
      updated_at: "2026-12-06T03:00:00Z",
      stats_refreshed_at: null,
      last_seen_at: "2026-12-06T03:00:00Z",
    };

    const items: EnrichedDiscoveryItem[] = [
      {
        video: {
          ...baseVideo,
          id: "v-adverse",
          platform_video_id: "adv123",
          canonical_url: "https://www.youtube.com/watch?v=adv123",
          normalized_url: "https://www.youtube.com/watch?v=adv123",
          title: "Acharya Prashant Roast",
          channel_id: "UC_THIRD_PARTY",
          channel_name: "CritiqueChannel",
          raw_metadata: {
            statistics: { viewCount: "15200", commentCount: "88" },
            channelHandle: "@critique",
            channelCountry: "IN",
            channelStatistics: { subscriberCount: "42000" },
          },
        },
        latestAnalysis: {
          id: "a-1",
          video_id: "v-adverse",
          target_id: "t-1",
          is_about_target: true,
          identity_confidence: 0.95,
          identity_signals: [],
          category: "TROLL",
          category_confidence: 0.9,
          summary: "Mocking Acharya Prashant.",
          reasoning: "Roast video.",
          is_ai_generated: true,
          ai_likelihood: "likely",
          manipulation_type: "caption_meme_edit",
          manipulation_evidence: [],
          model_provider: "sarvam-105b",
          model_name: "sarvam-105b",
          prompt_version: "v1.3",
          raw_output: {},
          embedding: null,
          embedding_sarvam: null,
          created_at: "2026-12-06T04:00:00Z",
          updated_at: "2026-12-06T04:00:00Z",
        },
        effectiveCategory: "TROLL",
        severityTier: "TEASING_HARASSMENT",
        evidence: [],
        claims: [],
        latestReview: null,
      },
      {
        video: {
          ...baseVideo,
          id: "v-official",
          platform_video_id: "off123",
          canonical_url: "https://www.youtube.com/watch?v=off123",
          normalized_url: "https://www.youtube.com/watch?v=off123",
          title: "Official Gita Talk",
          channel_id: "UC_OFFICIAL",
          channel_name: "ज्ञान मस्ती",
          raw_metadata: {
            statistics: { viewCount: "9000" },
            channelHandle: "@Gyaan_Masti_AP",
            channelStatistics: { subscriberCount: "120000" },
          },
        },
        latestAnalysis: null,
        effectiveCategory: "UNANALYZED",
        severityTier: "NON_ADVERSE",
        evidence: [],
        claims: [],
        latestReview: null,
      },
    ];

    const datasets = buildOrmTrackerDatasets(items, INITIAL_TARGET_SLUG);
    expect(datasets.overallReport).toHaveLength(1);
    expect(datasets.overallReport[0]?.channelName).toBe("@critique");
    expect(datasets.overallReport[0]?.views).toBe(15200);
    expect(datasets.overallReport[0]?.comments).toBe(88);
    expect(datasets.overallReport[0]?.dateUploaded).toBe("2026-12-01T10:00:00Z");
    expect(datasets.overallReport[0]?.channelCountry).toBe("IN");
    expect(datasets.overallReport[0]?.followers).toBe(42000);
    expect(datasets.overallReport[0]?.aiDetection).toBe(
      "Likely AI — Caption / meme edit",
    );
    expect(datasets.scanning).toHaveLength(1);
    expect(datasets.scan360).toHaveLength(2);
    expect(datasets.repeatChannels).toHaveLength(1);
    expect(datasets.officialChannels.length).toBeGreaterThan(20);

    const genericDatasets = buildOrmTrackerDatasets(items, "baba-ramdev");
    expect(genericDatasets.scanning).toHaveLength(2);
    expect(genericDatasets.officialChannels).toHaveLength(0);

    const ormBuffer = await buildOrmTrackerXlsxBuffer(
      items,
      [{
        videoId: "v-adverse",
        title: "Acharya Prashant Roast",
        publishedAt: "2026-12-01T10:00:00Z",
        buffer: Buffer.from("not-a-real-image"),
        extension: "jpeg",
      }],
      INITIAL_TARGET_SLUG,
    );
    const wbOrm = new ExcelJS.Workbook();
    await wbOrm.xlsx.load(
      ormBuffer.buffer.slice(
        ormBuffer.byteOffset,
        ormBuffer.byteOffset + ormBuffer.byteLength,
      ) as ArrayBuffer,
    );

    expect(wbOrm.getWorksheet("Overall Report")?.rowCount).toBe(2);
    expect(wbOrm.getWorksheet("Scanning")?.rowCount).toBe(2);
    expect(wbOrm.getWorksheet("Manual Submissions")?.rowCount).toBe(1);
    expect(wbOrm.getWorksheet("360 Scan")?.rowCount).toBe(3);
    expect(wbOrm.getWorksheet("Repeat Channels")?.rowCount).toBe(2);
    expect(wbOrm.getWorksheet("Official Channel")?.rowCount).toBeGreaterThan(20);
    const overallSheet = wbOrm.getWorksheet("Overall Report");
    expect(overallSheet?.getRow(1).values).toContain("Platform Comments");
    expect(overallSheet?.getRow(1).values).toContain("Date Uploaded");
    expect(overallSheet?.getRow(2).getCell(7).value).toBe("2026-12-01T10:00:00Z");
    expect(overallSheet?.getRow(2).getCell(8).value).toBe(88);
    expect(overallSheet?.getRow(2).getCell(9).value).toBe("IN");
    expect(overallSheet?.getRow(2).getCell(14).value).toBe(
      "Attached - see Evidence Screenshots",
    );
    expect(wbOrm.getWorksheet("Evidence Screenshots")?.getImages()).toHaveLength(1);
  });
});


describe("loadEvidenceScreenshotAttachments", () => {
  type EvidenceFileRow = Database["public"]["Tables"]["evidence_file"]["Row"];
  type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];

  const baseRow = SAMPLE_ROWS[0] as ExportIntelligenceRow;
  const videoId = baseRow.videoId;
  const file = {
    file_name: "screenshot.png",
    storage_bucket: "video-artifacts",
    storage_path: "packs/pack-1/screenshot.png",
    mime_type: "image/png",
  } as EvidenceFileRow;
  const video = {
    id: videoId,
    title: baseRow.title,
    published_at: baseRow.publishedAt,
  } as VideoRow;

  function makeRow(): ExportIntelligenceRow {
    return { ...baseRow, screenshotStatus: "Included in evidence pack" };
  }

  function fakeSupabase(
    download: () => Promise<{ data: Blob | null; error: { message: string } | null }>,
  ): SupabaseClient<Database> {
    return {
      storage: { from: () => ({ download }) },
    } as unknown as SupabaseClient<Database>;
  }

  it("attaches a downloaded screenshot and marks the row", async () => {
    const row = makeRow();
    const supabase = fakeSupabase(async () => ({
      data: new Blob([Buffer.from("png-bytes")], { type: "image/png" }),
      error: null,
    }));

    const screenshots = await loadEvidenceScreenshotAttachments({
      supabase,
      rows: [row],
      screenshotFileByVideoId: new Map([[videoId, file]]),
      videoById: new Map([[videoId, video]]),
    });

    expect(screenshots).toHaveLength(1);
    expect(screenshots[0]?.extension).toBe("png");
    expect(row.screenshotStatus).toBe("Attached to Evidence Screenshots sheet");
  });

  it("warns and continues when the screenshot download fails", async () => {
    const row = makeRow();
    const supabase = fakeSupabase(async () => ({
      data: null,
      error: { message: "object not found" },
    }));

    const screenshots = await loadEvidenceScreenshotAttachments({
      supabase,
      rows: [row],
      screenshotFileByVideoId: new Map([[videoId, file]]),
      videoById: new Map([[videoId, video]]),
    });

    expect(screenshots).toHaveLength(0);
    expect(row.screenshotStatus).toBe("Screenshot download failed");
  });

  it("marks unsupported screenshot formats without downloading", async () => {
    const row = makeRow();
    let downloadCalled = false;
    const supabase = fakeSupabase(async () => {
      downloadCalled = true;
      return { data: null, error: null };
    });

    const screenshots = await loadEvidenceScreenshotAttachments({
      supabase,
      rows: [row],
      screenshotFileByVideoId: new Map([
        [videoId, { ...file, mime_type: "image/webp" } as EvidenceFileRow],
      ]),
      videoById: new Map([[videoId, video]]),
    });

    expect(screenshots).toHaveLength(0);
    expect(downloadCalled).toBe(false);
    expect(row.screenshotStatus).toBe("Screenshot format unsupported");
  });
});
