import { describe, expect, it } from "vitest";
import { ProviderNotImplementedError } from "@/lib/errors";
import {
  buildConnectorConfigPatch,
  DEFAULT_RATE_LIMIT_PER_MINUTE,
  evaluateQuota,
  isConnectorEnabled,
  resolveRateLimitPerMinute,
  type ConnectorConfigRow,
} from "@/modules/connectors/config";
import { buildConnectorHealth, type ScanRunSummaryRow } from "@/modules/connectors/health";
import { TokenBucketRateLimiter } from "@/modules/connectors/rate-limit";
import {
  createConnectorRegistry,
  DiscoveryBackedConnector,
  getConnector,
  PLATFORM_CAPABILITIES,
} from "@/modules/connectors/registry";
import { CONNECTOR_OPERATIONS, emptyCapabilities } from "@/modules/connectors/types";
import type {
  DiscoveredVideoCandidate,
  DiscoveryProvider,
  DiscoverySearchResult,
} from "@/modules/providers/discovery";
import type { ProviderHealth, SourcePlatform } from "@/modules/providers/types";

function makeConfig(overrides: Partial<ConnectorConfigRow> = {}): ConnectorConfigRow {
  return {
    platform: "youtube",
    enabled: true,
    rate_limit_per_minute: 60,
    daily_quota_units: null,
    metadata: {},
    created_at: "2026-12-09T00:00:00.000Z",
    updated_at: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

function makeCandidate(platform: SourcePlatform, platformVideoId: string): DiscoveredVideoCandidate {
  return {
    platform,
    platformVideoId,
    canonicalUrl: `https://example.com/${platformVideoId}`,
    normalizedUrl: `https://example.com/${platformVideoId}`,
    accessMethod: "youtube_data_api",
    title: "",
    description: "",
    channelId: null,
    channelName: null,
    publishedAt: null,
    durationSeconds: null,
    isShort: false,
    language: null,
    rawMetadata: {},
  };
}

function makeProvider(
  platform: SourcePlatform,
  options: {
    search?: () => Promise<DiscoverySearchResult>;
    fetch?: (url: string) => Promise<DiscoveredVideoCandidate>;
  } = {},
): DiscoveryProvider {
  return {
    name: `${platform}-test`,
    platform,
    async healthCheck(): Promise<ProviderHealth> {
      return { providerName: `${platform}-test`, configured: true, ready: true, details: "" };
    },
    async searchVideos() {
      if (options.search) return options.search();
      return { candidates: [], nextPageToken: null, quotaUnitsUsed: 0 };
    },
    async getVideoByUrl(url: string) {
      if (options.fetch) return options.fetch(url);
      throw new Error("fetch not expected in this test");
    },
  };
}

describe("connector capability flags (SN-1)", () => {
  it("starts from an all-false capability set", () => {
    const caps = emptyCapabilities();
    for (const op of CONNECTOR_OPERATIONS) {
      expect(caps[op]).toBe(false);
    }
  });

  it("declares Facebook as search-unsupported but fetch-supported", () => {
    expect(PLATFORM_CAPABILITIES.facebook.searchPosts).toBe(false);
    expect(PLATFORM_CAPABILITIES.facebook.fetchPost).toBe(true);
    expect(PLATFORM_CAPABILITIES.youtube.searchPosts).toBe(true);
    expect(PLATFORM_CAPABILITIES.instagram.searchPosts).toBe(true);
    expect(PLATFORM_CAPABILITIES.manual.searchPosts).toBe(false);
  });

  it("returns an empty result when a connector cannot search", async () => {
    const connector = new DiscoveryBackedConnector(
      makeProvider("facebook"),
      PLATFORM_CAPABILITIES.facebook,
    );
    expect(connector.supports("searchPosts")).toBe(false);

    const result = await connector.searchPosts({ query: "x", platform: "facebook" });
    expect(result).toEqual({ candidates: [], nextPageToken: null, quotaUnitsUsed: 0 });
  });

  it("delegates a supported search to the underlying provider", async () => {
    let calls = 0;
    const provider = makeProvider("youtube", {
      search: async () => {
        calls += 1;
        return { candidates: [makeCandidate("youtube", "v1")], nextPageToken: null, quotaUnitsUsed: 3 };
      },
    });
    const connector = new DiscoveryBackedConnector(provider, PLATFORM_CAPABILITIES.youtube);

    const result = await connector.searchPosts({ query: "x", platform: "youtube" });
    expect(calls).toBe(1);
    expect(result.candidates).toHaveLength(1);
    expect(result.quotaUnitsUsed).toBe(3);
  });

  it("throws ProviderNotImplementedError for an unsupported fetch", async () => {
    const connector = new DiscoveryBackedConnector(
      makeProvider("manual"),
      PLATFORM_CAPABILITIES.manual,
    );
    await expect(connector.fetchPost("https://example.com/x")).rejects.toBeInstanceOf(
      ProviderNotImplementedError,
    );
  });

  it("delegates a supported fetch to the provider", async () => {
    const provider = makeProvider("instagram", {
      fetch: async (url) => makeCandidate("instagram", url),
    });
    const connector = new DiscoveryBackedConnector(provider, PLATFORM_CAPABILITIES.instagram);

    const candidate = await connector.fetchPost("https://www.instagram.com/p/abc");
    expect(candidate.platformVideoId).toBe("https://www.instagram.com/p/abc");
  });
});

describe("connector registry (SN-1)", () => {
  it("exposes connectors for youtube, instagram and facebook only", () => {
    const registry = createConnectorRegistry();
    expect([...registry.keys()].sort()).toEqual(["facebook", "instagram", "youtube"]);
  });

  it("resolves each platform through getConnector and null for manual", () => {
    expect(getConnector("youtube")?.platform).toBe("youtube");
    expect(getConnector("facebook")?.capabilities.searchPosts).toBe(false);
    expect(getConnector("manual")).toBeNull();
  });
});

describe("connector config helpers (SN-2, SN-7)", () => {
  it("treats a missing config row as enabled with the default rate", () => {
    expect(isConnectorEnabled(null)).toBe(true);
    expect(isConnectorEnabled(undefined)).toBe(true);
    expect(resolveRateLimitPerMinute(null)).toBe(DEFAULT_RATE_LIMIT_PER_MINUTE);
  });

  it("honours an explicit disabled flag and rate limit", () => {
    expect(isConnectorEnabled(makeConfig({ enabled: false }))).toBe(false);
    expect(resolveRateLimitPerMinute(makeConfig({ rate_limit_per_minute: 30 }))).toBe(30);
  });

  it("falls back to the default rate for a non-positive limit", () => {
    expect(resolveRateLimitPerMinute(makeConfig({ rate_limit_per_minute: 0 }))).toBe(
      DEFAULT_RATE_LIMIT_PER_MINUTE,
    );
  });

  it("treats a null quota as unlimited", () => {
    expect(evaluateQuota(makeConfig({ daily_quota_units: null }), 500)).toEqual({
      allowed: true,
      remaining: null,
    });
  });

  it("computes remaining quota and blocks when exhausted", () => {
    const config = makeConfig({ daily_quota_units: 100 });
    expect(evaluateQuota(config, 30)).toEqual({ allowed: true, remaining: 70 });
    expect(evaluateQuota(config, 100)).toEqual({ allowed: false, remaining: 0 });
    expect(evaluateQuota(config, 130)).toEqual({ allowed: false, remaining: -30 });
  });

  it("builds a patch containing only the provided keys", () => {
    expect(buildConnectorConfigPatch({ enabled: false })).toEqual({ enabled: false });
    expect(buildConnectorConfigPatch({ rateLimitPerMinute: 10, dailyQuotaUnits: null })).toEqual({
      rate_limit_per_minute: 10,
      daily_quota_units: null,
    });
    expect(buildConnectorConfigPatch({})).toEqual({});
  });
});

describe("token bucket rate limiter (SN-2)", () => {
  it("consumes tokens up to the rate then refuses until refilled", () => {
    let clock = 0;
    const limiter = new TokenBucketRateLimiter(() => 2, () => clock);

    expect(limiter.tryAcquire("youtube")).toBe(true);
    expect(limiter.tryAcquire("youtube")).toBe(true);
    expect(limiter.tryAcquire("youtube")).toBe(false);

    // After 30s at 2 tokens/min, one token has accrued.
    clock += 30_000;
    expect(limiter.tryAcquire("youtube")).toBe(true);
    expect(limiter.tryAcquire("youtube")).toBe(false);
  });

  it("keeps buckets independent per platform", () => {
    const limiter = new TokenBucketRateLimiter(() => 1, () => 0);
    expect(limiter.tryAcquire("youtube")).toBe(true);
    expect(limiter.tryAcquire("youtube")).toBe(false);
    // A different platform has its own bucket.
    expect(limiter.tryAcquire("instagram")).toBe(true);
  });

  it("reports the wait time until the next slot", () => {
    const clock = 0;
    const limiter = new TokenBucketRateLimiter(() => 60, () => clock);

    expect(limiter.msUntilNextSlot("youtube")).toBe(0);
    for (let i = 0; i < 60; i += 1) limiter.tryAcquire("youtube");
    expect(limiter.tryAcquire("youtube")).toBe(false);
    // 60/min => a new token every 1000ms.
    expect(limiter.msUntilNextSlot("youtube")).toBe(1000);
  });

  it("refuses everything when a platform is limited to zero", () => {
    const limiter = new TokenBucketRateLimiter(() => 0);
    expect(limiter.tryAcquire("youtube")).toBe(false);
    expect(limiter.msUntilNextSlot("youtube")).toBe(Number.POSITIVE_INFINITY);
  });

  it("resets a bucket on demand", () => {
    const limiter = new TokenBucketRateLimiter(() => 1, () => 0);
    expect(limiter.tryAcquire("youtube")).toBe(true);
    expect(limiter.tryAcquire("youtube")).toBe(false);
    limiter.reset("youtube");
    expect(limiter.tryAcquire("youtube")).toBe(true);
  });
});

describe("connector health summary (SN-7)", () => {
  const now = new Date("2026-12-09T12:00:00.000Z");

  function run(overrides: Partial<ScanRunSummaryRow>): ScanRunSummaryRow {
    return {
      platform: "youtube",
      status: "completed",
      error_message: null,
      cost_units: 0,
      completed_at: "2026-12-09T10:00:00.000Z",
      created_at: "2026-12-09T09:59:00.000Z",
      ...overrides,
    };
  }

  const providerHealth: ProviderHealth = {
    providerName: "youtube-data-api-v3",
    configured: true,
    ready: true,
    details: "ok",
  };

  it("summarises last success, error rate and today's cost", () => {
    const summary = buildConnectorHealth({
      platform: "youtube",
      providerName: "youtube-data-api-v3",
      capabilities: emptyCapabilities(),
      providerHealth,
      config: makeConfig({ daily_quota_units: 10000 }),
      now,
      runs: [
        run({ created_at: "2026-12-09T09:00:00.000Z", completed_at: "2026-12-09T09:05:00.000Z", cost_units: 10 }),
        run({ created_at: "2026-12-09T10:00:00.000Z", status: "failed", error_message: "quota", completed_at: null, cost_units: 5 }),
        // Previous day: excluded from today's cost.
        run({ created_at: "2026-12-08T23:00:00.000Z", completed_at: "2026-12-08T23:05:00.000Z", cost_units: 99 }),
      ],
    });

    expect(summary.runs).toBe(3);
    expect(summary.erroredRuns).toBe(1);
    expect(summary.errorRate).toBeCloseTo(1 / 3, 5);
    expect(summary.lastError).toBe("quota");
    expect(summary.lastRunAt).toBe("2026-12-09T10:00:00.000Z");
    // The most recent run failed, so the last success is the earlier completion.
    expect(summary.lastSuccessAt).toBe("2026-12-09T09:05:00.000Z");
    expect(summary.costUnitsToday).toBe(15);
    expect(summary.quotaLeft).toBe(10000 - 15);
    expect(summary.enabled).toBe(true);
    expect(summary.ready).toBe(true);
  });

  it("reports an unlimited quota and zero error rate with no runs", () => {
    const summary = buildConnectorHealth({
      platform: "instagram",
      providerName: "meta-graph-instagram",
      capabilities: emptyCapabilities(),
      providerHealth,
      config: makeConfig({ platform: "instagram", daily_quota_units: null }),
      now,
      runs: [],
    });

    expect(summary.runs).toBe(0);
    expect(summary.errorRate).toBe(0);
    expect(summary.lastRunAt).toBeNull();
    expect(summary.lastSuccessAt).toBeNull();
    expect(summary.quotaLeft).toBeNull();
  });

  it("flags a paused connector from its config", () => {
    const summary = buildConnectorHealth({
      platform: "facebook",
      providerName: "meta-graph-facebook",
      capabilities: emptyCapabilities(),
      providerHealth,
      config: makeConfig({ platform: "facebook", enabled: false }),
      now,
      runs: [],
    });
    expect(summary.enabled).toBe(false);
  });
});
