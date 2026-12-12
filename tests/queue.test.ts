import { describe, expect, it } from "vitest";
import {
  buildExtractionJobInput,
  StartScanInputSchema,
} from "@/modules/discovery/service";
import { JOB_HANDLERS, resolveHandler } from "@/modules/queue/handlers";
import {
  buildDetectionJobInput,
  buildTranscriptionJobInput,
} from "@/modules/pipeline/enrichment";
import {
  buildJobRow,
  computeBackoffMs,
  QUEUE_NAMES,
  type JobRow,
} from "@/modules/queue/service";

describe("queue job row builder", () => {
  it("queues discovery results for extraction in their search context", () => {
    expect(buildExtractionJobInput({
      contentItemId: "video-1",
      searchId: "search-1",
      clientId: "client-1",
      scanRunId: "run-1",
    })).toEqual({
      queue: "extract",
      jobType: "extract.media",
      clientId: "client-1",
      payload: {
        contentItemId: "video-1",
        searchId: "search-1",
        scanRunId: "run-1",
      },
    });
  });

  it("does not enqueue enrichment when content has no search attribution", () => {
    expect(buildExtractionJobInput({
      contentItemId: "video-1",
      searchId: null,
      clientId: "client-1",
      scanRunId: null,
    })).toBeNull();
  });

  it("chains extraction through transcription before detection", () => {
    const context = {
      contentItemId: "video-1",
      searchId: "search-1",
      clientId: "client-1",
      scanRunId: "run-1",
    };
    expect(buildTranscriptionJobInput(context)).toMatchObject({
      queue: "transcribe",
      jobType: "transcribe.audio",
      payload: context,
    });
    expect(buildDetectionJobInput(context)).toMatchObject({
      queue: "detect",
      jobType: "detect.analyze",
      payload: context,
    });
  });

  it("applies default priority and max attempts", () => {
    const row = buildJobRow({ queue: "discovery", jobType: "discovery.scan" });
    expect(row).toMatchObject({
      client_id: null,
      queue: "discovery",
      job_type: "discovery.scan",
      payload: {},
      priority: 100,
      max_attempts: 5,
    });
    // run_after is left unset so the DB default (now()) applies.
    expect(row.run_after).toBeUndefined();
  });

  it("preserves explicit values and serialises a Date run_after", () => {
    const runAfter = new Date("2026-12-09T10:00:00.000Z");
    const row = buildJobRow({
      queue: "export",
      jobType: "export.report",
      clientId: "c1",
      payload: { reportId: "r1" },
      priority: 5,
      maxAttempts: 2,
      runAfter,
    });
    expect(row.client_id).toBe("c1");
    expect(row.priority).toBe(5);
    expect(row.max_attempts).toBe(2);
    expect(row.run_after).toBe("2026-12-09T10:00:00.000Z");
    expect(row.payload).toEqual({ reportId: "r1" });
  });
});

describe("computeBackoffMs", () => {
  it("doubles from 30s and caps at 30 minutes", () => {
    expect(computeBackoffMs(1)).toBe(30_000);
    expect(computeBackoffMs(2)).toBe(60_000);
    expect(computeBackoffMs(3)).toBe(120_000);
    // Well beyond the cap stays clamped.
    expect(computeBackoffMs(20)).toBe(30 * 60_000);
  });
});

describe("queue registry", () => {
  it("exposes the six Phase-1 queues", () => {
    expect([...QUEUE_NAMES]).toEqual([
      "discovery",
      "extract",
      "transcribe",
      "detect",
      "evidence",
      "export",
    ]);
  });

  it("resolves a stub handler for every registered job type", () => {
    for (const jobType of Object.keys(JOB_HANDLERS)) {
      expect(resolveHandler(jobType)).toBeTypeOf("function");
    }
    expect(resolveHandler("nope.unknown")).toBeNull();
  });

  it("extraction jobs reject incomplete payloads", async () => {
    const job = {
      id: 1,
      queue: "extract",
      job_type: "extract.media",
      client_id: "c1",
      payload: {},
    } as unknown as JobRow;

    await expect(JOB_HANDLERS["extract.media"]!({
      supabase: {} as never,
      job,
    })).rejects.toThrow(/contentItemId/);
  });

  it("the real discovery.scan handler rejects a payload without a targetId", async () => {
    const job = {
      id: 2,
      queue: "discovery",
      job_type: "discovery.scan",
      client_id: "c1",
      payload: {},
    } as unknown as JobRow;

    await expect(
      JOB_HANDLERS["discovery.scan"]!({ supabase: {} as never, job }),
    ).rejects.toThrow(/targetId/);
  });
});

describe("start scan input (Sprint 3)", () => {
  it("requires either a searchId or a legacy targetId", () => {
    expect(StartScanInputSchema.safeParse({}).success).toBe(false);
  });

  it("accepts a searchId scope and applies platform / batch defaults", () => {
    const parsed = StartScanInputSchema.parse({
      searchId: "11111111-1111-1111-1111-111111111111",
    });
    expect(parsed).toMatchObject({ platform: "youtube", maxResultsPerQuery: 10 });
  });

  it("accepts a legacy targetId scope with an explicit platform", () => {
    const parsed = StartScanInputSchema.safeParse({
      targetId: "22222222-2222-2222-2222-222222222222",
      platform: "instagram",
    });
    expect(parsed.success).toBe(true);
  });
});
