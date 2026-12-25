import { describe, expect, it } from "vitest";
import { SchedulePatchSchema } from "@/modules/export/schedule-schema";

describe("scheduled export updates", () => {
  it("accepts pause, resume, and schedule edits", () => {
    expect(SchedulePatchSchema.parse({ enabled: false })).toEqual({ enabled: false });
    expect(
      SchedulePatchSchema.parse({
        name: "Monthly CSV",
        presetId: "11111111-1111-4111-8111-111111111111",
        cadence: "weekly",
        weekday: 2,
        hourUtc: 9,
      }),
    ).toMatchObject({ cadence: "weekly", weekday: 2, hourUtc: 9 });
  });

  it("rejects empty and out-of-range schedule updates", () => {
    expect(SchedulePatchSchema.safeParse({}).success).toBe(false);
    expect(SchedulePatchSchema.safeParse({ hourUtc: 24 }).success).toBe(false);
    expect(SchedulePatchSchema.safeParse({ enabled: "false" }).success).toBe(false);
  });
});
