import { afterEach, describe, expect, it, vi } from "vitest";
import { getEnvironmentStatus, parseServerEnv } from "@/lib/env";
import type { Database } from "@/lib/supabase/types";
import { filterAndEnrichDiscoveries } from "@/modules/discovery/queries";
import { discoveryRunStatus } from "@/modules/discovery/service";
import { YouTubeDiscoveryProvider } from "@/modules/discovery/youtube";

type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type AnalysisRow = Database["public"]["Tables"]["analyses"]["Row"];
type ReviewRow = Database["public"]["Tables"]["review_actions"]["Row"];

function makeVideo(overrides: Partial<VideoRow> & { id: string }): VideoRow {
  return {
    target_id: "target-1",
    client_id: null,
    scan_run_id: null,
    platform: "youtube",
    platform_video_id: overrides.id,
    canonical_url: `https://www.youtube.com/watch?v=${overrides.id}`,
    normalized_url: `https://www.youtube.com/watch?v=${overrides.id}`,
    access_method: "youtube_data_api",
    title: `Video ${overrides.id}`,
    description: "",
    channel_id: null,
    channel_name: "Test Channel",
    published_at: "2026-12-01T00:00:00Z",
    duration_seconds: 45,
    is_short: true,
    language: "hi",
    ingestion_status: "analyzed",
    live_status: "unknown",
    duplicate_of_video_id: null,
    retry_count: 0,
    last_error: null,
    raw_metadata: {},
    stats_refreshed_at: null,
    last_seen_at: "2026-12-06T00:00:00Z",
    discovered_at: "2026-12-06T00:00:00Z",
    created_at: "2026-12-06T00:00:00Z",
    updated_at: "2026-12-06T00:00:00Z",
    ...overrides,
  };
}

function makeAnalysis(
  overrides: Partial<AnalysisRow> & { id: string; video_id: string },
): AnalysisRow {
  return {
    target_id: "target-1",
    is_about_target: true,
    identity_confidence: 0.9,
    identity_signals: [],
    category: "TROLL",
    category_confidence: 0.88,
    summary: "Summary",
    reasoning: "Reasoning",
    is_ai_generated: null,
    ai_likelihood: null,
    manipulation_type: null,
    manipulation_evidence: null,
    model_provider: "sarvam-indus",
    model_name: "sarvam-105b",
    prompt_version: "v1.1",
    raw_output: {},
    embedding: null,
    embedding_sarvam: null,
    created_at: "2026-12-06T01:00:00Z",
    updated_at: "2026-12-06T01:00:00Z",
    ...overrides,
  };
}

function makeReview(
  overrides: Partial<ReviewRow> & { id: string; video_id: string },
): ReviewRow {
  return {
    analysis_id: null,
    reviewer_id: "user-1",
    decision: "CONFIRMED",
    override_category: null,
    notes: "",
    created_at: "2026-12-06T02:00:00Z",
    ...overrides,
  };
}

describe("24/7 monitoring & export hardening (Batch A)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("validates 24/7 worker & cron environment configuration defaults", () => {
    const env = parseServerEnv({
      CRON_SECRET: "super-secret-token",
      SCAN_INTERVAL_MINUTES: "15",
      YOUTUBE_MAX_QUERIES_PER_CYCLE: "4",
      STALE_JOB_TIMEOUT_MINUTES: "20",
    });

    expect(env.CRON_SECRET).toBe("super-secret-token");
    expect(env.SCAN_INTERVAL_MINUTES).toBe(15);
    expect(env.YOUTUBE_MAX_QUERIES_PER_CYCLE).toBe(4);
    expect(env.STALE_JOB_TIMEOUT_MINUTES).toBe(20);

    const status = getEnvironmentStatus({ CRON_SECRET: "super-secret-token" });
    expect(status.cronSecretConfigured).toBe(true);
  });

  it("distinguishes complete, partially successful, and wholly failed scans", () => {
    expect(discoveryRunStatus(0, 0)).toBe("completed");
    expect(discoveryRunStatus(1, 1)).toBe("partial_failure");
    expect(discoveryRunStatus(0, 4)).toBe("failed");
  });

  it("enforces latest analysis, target match, and dismissed exclusion in discovery filtering", () => {
    const vTroll = makeVideo({ id: "v-troll", title: "Target Troll Reel" });
    const vNamesake = makeVideo({ id: "v-namesake", title: "Other Prashant Roast" });
    const vDismissed = makeVideo({ id: "v-dismissed", title: "False Positive" });
    const vReanalyzed = makeVideo({ id: "v-reanalyzed", title: "Updated Clip" });

    const analyses: AnalysisRow[] = [
      makeAnalysis({ id: "a-1", video_id: "v-troll", category: "TROLL", is_about_target: true }),
      makeAnalysis({ id: "a-2", video_id: "v-namesake", category: "TROLL", is_about_target: false }),
      makeAnalysis({ id: "a-3", video_id: "v-dismissed", category: "MEME", is_about_target: true }),
      // Older analysis was TROLL, newer analysis reclassified as NEUTRAL
      makeAnalysis({
        id: "a-4-old",
        video_id: "v-reanalyzed",
        category: "TROLL",
        is_about_target: true,
        created_at: "2026-12-06T01:00:00Z",
      }),
      makeAnalysis({
        id: "a-4-new",
        video_id: "v-reanalyzed",
        category: "NEUTRAL",
        is_about_target: true,
        created_at: "2026-12-06T03:00:00Z",
      }),
    ];

    const reviews: ReviewRow[] = [
      makeReview({ id: "r-1", video_id: "v-dismissed", decision: "DISMISSED" }),
    ];

    const items = filterAndEnrichDiscoveries({
      videos: [vTroll, vNamesake, vDismissed, vReanalyzed],
      analyses,
      evidence: [],
      claims: [],
      reviews,
      filters: {
        adverseOnly: true,
        aboutTargetOnly: true,
        excludeDismissed: true,
      },
    });

    expect(items.map((item) => item.video.id)).toEqual(["v-troll"]);
  });

  it("uses match decisions when excluding dismissed discoveries", () => {
    const items = filterAndEnrichDiscoveries({
      videos: [
        makeVideo({ id: "all-dismissed" }),
        makeVideo({ id: "has-open-match" }),
      ],
      analyses: [],
      evidence: [],
      claims: [],
      reviews: [],
      matchStatusesByVideo: new Map([
        ["all-dismissed", ["dismissed"]],
        ["has-open-match", ["dismissed", "new"]],
      ]),
      filters: { excludeDismissed: true },
    });

    expect(items.map((item) => item.video.id)).toEqual(["has-open-match"]);
  });

  it("passes order=date and paginates YouTube discovery searches with accurate quota accounting", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);

      if (url.includes("/youtube/v3/search")) {
        const isPage2 = url.includes("pageToken=PAGE_2");
        return new Response(
          JSON.stringify({
            nextPageToken: isPage2 ? undefined : "PAGE_2",
            items: [{ id: { videoId: isPage2 ? "vid_page_2" : "vid_page_1" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/youtube/v3/videos")) {
        const videoId = url.includes("vid_page_2") ? "vid_page_2" : "vid_page_1";
        return new Response(
          JSON.stringify({
            items: [
              {
                id: videoId,
                snippet: {
                  title: `Clip ${videoId}`,
                  description: "Acharya Prashant",
                  channelId: "ch-1",
                  channelTitle: "Channel",
                  publishedAt: "2026-12-06T04:00:00Z",
                },
                contentDetails: { duration: "PT35S" },
                statistics: { viewCount: "1200", commentCount: "34" },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/youtube/v3/channels")) {
        return new Response(
          JSON.stringify({
            items: [{
              id: "ch-1",
              snippet: { customUrl: "@test-channel", country: "IN" },
              statistics: { subscriberCount: "500" },
            }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("Not found", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    const prevKey = process.env.YOUTUBE_DATA_API_KEY;
    process.env.YOUTUBE_DATA_API_KEY = "test-yt-key";

    try {
      const provider = new YouTubeDiscoveryProvider();
      const result = await provider.searchVideos({
        query: '"Acharya Prashant"',
        platform: "youtube",
        order: "date",
        maxPages: 2,
        maxResults: 10,
      });

      expect(result.candidates.map((c) => c.platformVideoId)).toEqual([
        "vid_page_1",
        "vid_page_2",
      ]);
      expect(result.quotaUnitsUsed).toBe(202);
      expect(calls[0]).toContain("order=date");
      expect(calls[2]).toContain("pageToken=PAGE_2");
      expect(result.candidates[0]?.rawMetadata).toMatchObject({
        statistics: { viewCount: "1200", commentCount: "34" },
        channelCountry: "IN",
      });
    } finally {
      if (prevKey === undefined) {
        delete process.env.YOUTUBE_DATA_API_KEY;
      } else {
        process.env.YOUTUBE_DATA_API_KEY = prevKey;
      }
    }
  });

  it("explains YouTube 403 permission failures with actionable setup guidance", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: "Permission denied on the service.",
            errors: [{ reason: "forbidden" }],
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const previousKey = process.env.YOUTUBE_DATA_API_KEY;
    process.env.YOUTUBE_DATA_API_KEY = "test-yt-key";

    try {
      const provider = new YouTubeDiscoveryProvider();
      await expect(
        provider.searchVideos({ query: "target", platform: "youtube" }),
      ).rejects.toThrow(
        "Check that YouTube Data API v3 is enabled and the API key restrictions allow this server.",
      );
    } finally {
      if (previousKey === undefined) {
        delete process.env.YOUTUBE_DATA_API_KEY;
      } else {
        process.env.YOUTUBE_DATA_API_KEY = previousKey;
      }
    }
  });
});

