import { describe, expect, it } from "vitest";
import { JOB_HANDLERS, resolveHandler } from "@/modules/queue/handlers";
import {
  buildJobRow,
  computeBackoffMs,
  QUEUE_NAMES,
  type JobRow,
} from "@/modules/queue/service";

describe("queue job row builder", () => {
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

  it("stub handlers are no-ops that return a note", async () => {
    const job = {
      id: 1,
      queue: "discovery",
      job_type: "discovery.scan",
      client_id: "c1",
    } as unknown as JobRow;

    const result = await JOB_HANDLERS["discovery.scan"]!({
      supabase: {} as never,
      job,
    });

    expect(result).toEqual({ note: "stub:discovery.scan" });
  });
});
