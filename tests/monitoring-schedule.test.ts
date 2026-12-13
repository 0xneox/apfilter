import { describe, expect, it } from "vitest";
import { selectDueScheduledSearches } from "@/modules/monitoring/runner";

describe("scheduled search selection", () => {
  it("runs active searches only when their configured interval has elapsed", () => {
    const now = new Date("2026-12-13T04:00:00.000Z");
    const searches: Parameters<typeof selectDueScheduledSearches>[0] = [
      {
        id: "daily-recent",
        status: "active",
        schedule: "daily",
        interval_hours: 24,
        platforms: ["youtube"],
      },
      {
        id: "weekly-due",
        status: "active",
        schedule: "weekly",
        interval_hours: 168,
        platforms: ["youtube"],
      },
      {
        id: "manual",
        status: "active",
        schedule: "manual",
        interval_hours: null,
        platforms: ["youtube"],
      },
      {
        id: "paused",
        status: "paused",
        schedule: "daily",
        interval_hours: 24,
        platforms: ["youtube"],
      },
    ];
    const runs = [
      {
        search_id: "daily-recent",
        created_at: new Date(now.getTime() - 23 * 60 * 60 * 1000).toISOString(),
      },
      {
        search_id: "weekly-due",
        created_at: new Date(now.getTime() - 169 * 60 * 60 * 1000).toISOString(),
      },
    ];

    expect(selectDueScheduledSearches([...searches], runs, now).map((search) => search.id))
      .toEqual(["weekly-due"]);
  });
});
