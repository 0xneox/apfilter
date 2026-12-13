import { describe, expect, it } from "vitest";
import {
  extractUrlsFromCell,
  findLinkColumnKeys,
  parseCsvToRows,
  planTrackerImport,
} from "@/modules/import/tracker-import";
import {
  buildVideoStatisticsMap,
  mergeStatisticsIntoMetadata,
} from "@/modules/stats/refresh";

describe("tracker import: URL extraction and column detection", () => {
  it("extracts absolute and scheme-less YouTube/Instagram URLs from a cell", () => {
    expect(extractUrlsFromCell("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toEqual([
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ]);

    expect(extractUrlsFromCell("scholar: youtu.be/dQw4w9WgXcQ")).toEqual([
      "https://youtu.be/dQw4w9WgXcQ",
    ]);

    expect(extractUrlsFromCell("")).toEqual([]);
    expect(extractUrlsFromCell("no links here")).toEqual([]);
  });

  it("strips trailing punctuation from extracted URLs", () => {
    expect(extractUrlsFromCell("See https://youtu.be/dQw4w9WgXcQ.")).toEqual([
      "https://youtu.be/dQw4w9WgXcQ",
    ]);
  });

  it("locates link columns by header name while ignoring metric/lifecycle columns", () => {
    expect(findLinkColumnKeys(["Video Link", "Views", "Status", "Title"])).toEqual([
      "Video Link",
    ]);
    expect(findLinkColumnKeys(["URL", "Channel", "Date"])).toEqual(["URL"]);
    expect(findLinkColumnKeys(["Views", "Likes", "Status"])).toEqual([]);
  });
});

describe("tracker import: CSV parsing", () => {
  it("parses quoted fields, skips blank rows, and strips a BOM", () => {
    const csv =
      "\uFEFFTitle,Video Link,Views\n" +
      '"Hello, world",https://www.youtube.com/watch?v=dQw4w9WgXcQ,1200\n' +
      "\n" +
      "Second,https://youtu.be/dQw4w9WgXcQ,7\n";

    const rows = parseCsvToRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.Title).toBe("Hello, world");
    expect(rows[0]?.["Video Link"]).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(rows[0]?.Views).toBe("1200");
    expect(rows[1]?.Title).toBe("Second");
  });
});

describe("tracker import: planTrackerImport", () => {
  it("canonicalizes entries, de-duplicates, and separates invalid / ignored links", () => {
    const rows = [
      { "Video Link": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", Title: "A" },
      { "Video Link": "https://youtu.be/dQw4w9WgXcQ?t=12", Title: "B" },
      { "Video Link": "https://www.instagram.com/reel/C8xYzAbCdEf/", Title: "C" },
      { "Video Link": "https://example.com/not-a-video", Title: "D" },
      { "Video Link": "https://youtube.com/watch?v=xx", Title: "E" },
    ];

    const plan = planTrackerImport(rows);

    expect(plan.rowsScanned).toBe(5);
    expect(plan.linksFound).toBe(5);
    expect(plan.entries).toHaveLength(2);
    expect(plan.duplicates).toBe(1);
    expect(plan.invalid).toHaveLength(1);
    expect(plan.ignored).toHaveLength(1);

    const youtube = plan.entries.find((entry) => entry.platform === "youtube");
    expect(youtube?.platformVideoId).toBe("dQw4w9WgXcQ");
    expect(youtube?.normalizedUrl).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(youtube?.title).toBe("A");

    const instagram = plan.entries.find((entry) => entry.platform === "instagram");
    expect(instagram?.platformVideoId).toBe("C8xYzAbCdEf");
    expect(instagram?.canonicalUrl).toBe("https://www.instagram.com/reel/C8xYzAbCdEf/");
  });

  it("returns an empty plan when no link column is present", () => {
    const plan = planTrackerImport([{ Views: "100", Status: "removed" }]);
    expect(plan.entries).toHaveLength(0);
    expect(plan.linksFound).toBe(0);
  });
});

describe("stats refresh: mapping helpers", () => {
  it("maps a videos.list statistics payload keyed by video id", () => {
    const map = buildVideoStatisticsMap([
      { id: "vid1", statistics: { viewCount: "1000", likeCount: "50", commentCount: "4" } },
      { id: "vid2", statistics: {} },
      { id: "vid3" },
      { statistics: { viewCount: "9" } },
    ]);

    expect(map.get("vid1")).toEqual({
      viewCount: "1000",
      likeCount: "50",
      commentCount: "4",
    });
    expect(map.get("vid2")).toEqual({
      viewCount: null,
      likeCount: null,
      commentCount: null,
    });
    expect(map.get("vid3")).toEqual({
      viewCount: null,
      likeCount: null,
      commentCount: null,
    });
    // An item without an id is skipped entirely.
    expect(map.size).toBe(3);
  });

  it("merges fresh statistics into metadata without dropping unrelated keys", () => {
    const merged = mergeStatisticsIntoMetadata(
      { trackerImport: { source: "tracker_import" }, statistics: { viewCount: "10" } },
      { viewCount: "25", likeCount: "5", commentCount: "8" },
      "2026-12-06T00:00:00.000Z",
    ) as Record<string, unknown>;

    expect(merged.trackerImport).toEqual({ source: "tracker_import" });
    expect(merged.statistics).toEqual({
      viewCount: "25",
      likeCount: "5",
      commentCount: "8",
    });
    expect(merged.statisticsRefreshedAt).toBe("2026-12-06T00:00:00.000Z");
    expect(merged.statisticsUnavailable).toBeUndefined();
  });

  it("preserves existing stats and flags unavailability when no stats are returned", () => {
    const merged = mergeStatisticsIntoMetadata(
      { statistics: { viewCount: "10", likeCount: "2", commentCount: "1" } },
      null,
      "2026-12-06T00:00:00.000Z",
    ) as Record<string, unknown>;

    expect(merged.statistics).toEqual({
      viewCount: "10",
      likeCount: "2",
      commentCount: "1",
    });
    expect(merged.statisticsUnavailable).toBe(true);
    expect(merged.statisticsRefreshedAt).toBe("2026-12-06T00:00:00.000Z");
  });
});
