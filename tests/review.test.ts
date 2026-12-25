import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  DISMISS_REASONS,
  dismissReasonByCode,
  exclusionColumnFor,
  filterValidLabels,
  isValidDismissReason,
  labelByCode,
  labelsForCategory,
  statusForDecision,
  suggestedExclusionFor,
} from "@/modules/review/taxonomy";
import {
  accountKeyFor,
  effectiveMatchDate,
  isVisibleInReviewQueue,
  listMatches,
  matchesFilters,
  sortMatchItems,
  strongestMatchedTerm,
  type MatchListItem,
} from "@/modules/review/service";

type MatchRow = Database["public"]["Tables"]["match"]["Row"];
type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type SearchRow = Database["public"]["Tables"]["search"]["Row"];
type SignalRow = Database["public"]["Tables"]["signal"]["Row"];

function makeMatch(overrides: Partial<MatchRow> = {}): MatchRow {
  return {
    id: "m1",
    client_id: "c1",
    search_id: "s1",
    content_item_id: "v1",
    scan_run_id: null,
    confidence: 0.5,
    status: "new",
    why_matched: "",
    labels: [],
    metadata: {},
    created_at: "2026-01-10T00:00:00.000Z",
    updated_at: "2026-01-10T00:00:00.000Z",
    ...overrides,
  };
}

function makeVideo(overrides: Partial<VideoRow> = {}): VideoRow {
  return {
    id: "v1",
    target_id: "t1",
    client_id: "c1",
    scan_run_id: null,
    platform: "youtube",
    platform_video_id: "pv1",
    canonical_url: "https://youtube.com/watch?v=pv1",
    normalized_url: "https://youtube.com/watch?v=pv1",
    access_method: "youtube_data_api",
    title: "Title",
    description: "desc",
    channel_id: "chan-1",
    channel_name: "Channel One",
    published_at: "2026-01-05T00:00:00.000Z",
    duration_seconds: 120,
    is_short: false,
    language: "hi",
    ingestion_status: "analyzed",
    live_status: "unknown",
    duplicate_of_video_id: null,
    retry_count: 0,
    last_error: null,
    raw_metadata: {},
    stats_refreshed_at: null,
    discovered_at: "2026-01-05T00:00:00.000Z",
    last_seen_at: "2026-01-05T00:00:00.000Z",
    created_at: "2026-01-05T00:00:00.000Z",
    updated_at: "2026-01-05T00:00:00.000Z",
    ...overrides,
  };
}

function makeSearch(overrides: Partial<SearchRow> = {}): SearchRow {
  return {
    id: "s1",
    client_id: "c1",
    owner_id: null,
    category: "defamation",
    name: "Search One",
    status: "active",
    keywords: "kalia",
    approved_variants: {},
    exclusion_keywords: [],
    exclusion_accounts: [],
    exclusion_domains: [],
    platforms: ["youtube"],
    languages: ["hi"],
    schedule: "manual",
    interval_hours: null,
    back_search_from: null,
    back_search_to: null,
    confidence_threshold: 0.3,
    linked_entity_ids: [],
    monitored_names: [],
    last_run_at: null,
    next_run_at: null,
    last_run_status: null,
    last_run_error: null,
    metadata: {},
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeItem(
  match: Partial<MatchRow> = {},
  video: Partial<VideoRow> = {},
  signalTypes: MatchListItem["signalTypes"] = [],
): MatchListItem {
  return {
    match: makeMatch(match),
    video: makeVideo(video),
    search: makeSearch(),
    signalTypes,
  };
}

function makeSignal(overrides: Partial<SignalRow> = {}): SignalRow {
  return {
    id: "sig1",
    match_id: "m1",
    client_id: "c1",
    signal_type: "keyword",
    strength: 1,
    weight: 0.5,
    contribution: 0.5,
    detail: {},
    created_at: "2026-01-10T00:00:00.000Z",
    ...overrides,
  };
}

describe("dismiss reason taxonomy (RV-4, RV-8)", () => {
  it("exposes stable reason codes with labels", () => {
    expect(DISMISS_REASONS.map((reason) => reason.code)).toContain("different_person");
    expect(dismissReasonByCode("official_channel")?.label).toMatch(/Official/);
    expect(dismissReasonByCode("nope")).toBeNull();
    expect(isValidDismissReason("duplicate")).toBe(true);
    expect(isValidDismissReason("made-up")).toBe(false);
  });

  it("maps exclusion-worthy reasons to a suggested keyword", () => {
    expect(suggestedExclusionFor("different_person", { matchedTerm: "kalia" })).toEqual({
      ruleType: "keyword",
      ruleValue: "kalia",
    });
  });

  it("suggests an account exclusion and strips a leading @", () => {
    expect(
      suggestedExclusionFor("official_channel", { accountHandle: "@fakeguru" }),
    ).toEqual({ ruleType: "account", ruleValue: "fakeguru" });
    expect(
      suggestedExclusionFor("official_channel", { accountName: "Official Channel" }),
    ).toEqual({ ruleType: "account", ruleValue: "Official Channel" });
  });

  it("suggests a domain exclusion from the post URL", () => {
    expect(
      suggestedExclusionFor("aggregator_site", {
        canonicalUrl: "https://www.example.co.in/clip/123",
      }),
    ).toEqual({ ruleType: "domain", ruleValue: "example.co.in" });
  });

  it("returns null for pure judgement reasons and missing context", () => {
    expect(suggestedExclusionFor("not_about_target", { matchedTerm: "kalia" })).toBeNull();
    expect(suggestedExclusionFor("different_person", {})).toBeNull();
    expect(suggestedExclusionFor(undefined, { matchedTerm: "kalia" })).toBeNull();
  });

  it("routes each rule type to the right search exclusion column", () => {
    expect(exclusionColumnFor("keyword")).toBe("exclusion_keywords");
    expect(exclusionColumnFor("account")).toBe("exclusion_accounts");
    expect(exclusionColumnFor("domain")).toBe("exclusion_domains");
  });

  it("maps decisions onto match statuses", () => {
    expect(statusForDecision("confirmed")).toBe("confirmed");
    expect(statusForDecision("dismissed")).toBe("dismissed");
    expect(statusForDecision("escalated")).toBe("escalated");
    expect(statusForDecision("reopened")).toBe("new");
  });
});

describe("category label taxonomy (RV-5)", () => {
  it("returns the labels for a category", () => {
    const codes = labelsForCategory("defamation").map((label) => label.code);
    expect(codes).toContain("false_allegation");
    expect(labelsForCategory("unknown")).toEqual([]);
  });

  it("keeps only labels valid for the category", () => {
    expect(
      filterValidLabels("piracy", ["unauthorized_upload", "false_allegation", "audio_reuse"]),
    ).toEqual(["unauthorized_upload", "audio_reuse"]);
  });

  it("resolves a label code across categories", () => {
    expect(labelByCode("fake_account")?.label).toBe("Fake account");
    expect(labelByCode("nope")).toBeNull();
  });
});

describe("review queue filters (RV-1)", () => {
  it("hides below-threshold matches but keeps legacy matches visible", () => {
    expect(isVisibleInReviewQueue(makeMatch({ metadata: { meetsThreshold: false } }))).toBe(false);
    expect(isVisibleInReviewQueue(makeMatch({ metadata: { meetsThreshold: true } }))).toBe(true);
    expect(isVisibleInReviewQueue(makeMatch({ metadata: {} }))).toBe(true);
    expect(matchesFilters(makeItem({ metadata: { meetsThreshold: false } }), {})).toBe(false);
  });

  it("falls back to the match date when a post has none", () => {
    const item = makeItem({ created_at: "2026-02-02T00:00:00.000Z" }, { published_at: null });
    expect(effectiveMatchDate(item)).toBe("2026-02-02T00:00:00.000Z");
  });

  it("filters by status, platform, language and signal", () => {
    const item = makeItem({ status: "new" }, { platform: "youtube", language: "hi" }, ["keyword"]);
    expect(matchesFilters(item, { status: "new" })).toBe(true);
    expect(matchesFilters(item, { status: "confirmed" })).toBe(false);
    expect(matchesFilters(item, { platform: "instagram" })).toBe(false);
    expect(matchesFilters(item, { language: "hi" })).toBe(true);
    expect(matchesFilters(item, { signalType: "llm" })).toBe(false);
    expect(matchesFilters(item, { signalType: "keyword" })).toBe(true);
  });

  it("filters by account substring and confidence floor", () => {
    const item = makeItem({ confidence: 0.42 }, { channel_name: "Prashant Fan Club" });
    expect(matchesFilters(item, { account: "fan" })).toBe(true);
    expect(matchesFilters(item, { account: "absent" })).toBe(false);
    expect(matchesFilters(item, { minConfidence: 0.5 })).toBe(false);
    expect(matchesFilters(item, { minConfidence: 0.4 })).toBe(true);
  });

  it("filters by posting date range", () => {
    const item = makeItem({}, { published_at: "2026-01-05T00:00:00.000Z" });
    expect(matchesFilters(item, { dateFrom: "2026-01-01T00:00:00.000Z" })).toBe(true);
    expect(matchesFilters(item, { dateFrom: "2026-02-01T00:00:00.000Z" })).toBe(false);
    expect(matchesFilters(item, { dateTo: "2026-01-31T00:00:00.000Z" })).toBe(true);
  });

  it("sorts by confidence then recency by default", () => {
    const high = makeItem({ id: "a", confidence: 0.9, created_at: "2026-01-01T00:00:00.000Z" });
    const mid = makeItem({ id: "b", confidence: 0.5, created_at: "2026-01-09T00:00:00.000Z" });
    const sorted = sortMatchItems([mid, high], "confidence");
    expect(sorted.map((item) => item.match.id)).toEqual(["a", "b"]);
  });

  it("sorts by recency when asked", () => {
    const older = makeItem({ id: "old" }, { published_at: "2026-01-01T00:00:00.000Z" });
    const newer = makeItem({ id: "new" }, { published_at: "2026-01-20T00:00:00.000Z" });
    const sorted = sortMatchItems([older, newer], "recency");
    expect(sorted.map((item) => item.match.id)).toEqual(["new", "old"]);
  });
});

describe("account roll-up helpers (RV-7)", () => {
  it("derives the account key from the channel id, else the name", () => {
    expect(accountKeyFor({ channel_id: "chan-1", channel_name: "C" })).toBe("chan-1");
    expect(accountKeyFor({ channel_id: null, channel_name: "Name" })).toBe("Name");
    expect(accountKeyFor({ channel_id: null, channel_name: null })).toBeNull();
  });
});

describe("strongest matched term (RV-8 context)", () => {
  it("ignores LLM signals and prefers the highest-contribution hit", () => {
    const signals = [
      makeSignal({
        signal_type: "llm",
        contribution: 0.9,
        detail: { matchedText: "llm-should-be-ignored" },
      }),
      makeSignal({
        id: "sig2",
        signal_type: "fuzzy",
        contribution: 0.3,
        detail: { matchedText: "weak" },
      }),
      makeSignal({
        id: "sig3",
        signal_type: "keyword",
        contribution: 0.6,
        detail: { matchedTerms: ["kalia"], matchedText: "kalia" },
      }),
    ];
    expect(strongestMatchedTerm(signals)).toBe("kalia");
  });

  it("falls back to matchedText and returns null when empty", () => {
    expect(
      strongestMatchedTerm([makeSignal({ detail: { matchedText: "fallback" } })]),
    ).toBe("fallback");
    expect(strongestMatchedTerm([])).toBeNull();
  });
});

describe("review queue pagination", () => {
  it("returns matches beyond the former 500-row cap", async () => {
    const matches = Array.from({ length: 501 }, (_, index) =>
      makeMatch({
        id: `m${index + 1}`,
        content_item_id: `v${index + 1}`,
        created_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      }),
    );
    const videos = matches.map((match) =>
      makeVideo({ id: match.content_item_id, published_at: match.created_at }),
    );
    const searches = [makeSearch()];

    function makeQuery(table: string) {
      let rangeStart = 0;
      let rangeEnd = matches.length - 1;
      const query: Record<string, (...args: unknown[]) => unknown> = {};
      query.select = () => query;
      query.order = () => query;
      query.eq = () => query;
      query.gte = () => query;
      query.or = () => query;
      query.range = (start, end) => {
        rangeStart = Number(start);
        rangeEnd = Number(end);
        return query;
      };
      query.in = (column, values) => {
        const ids = values as string[];
        if (table === "signal") return Promise.resolve({ data: [], error: null });
        if (table === "discovered_videos") {
          return Promise.resolve({
            data: videos.filter((video) => ids.includes(video.id)),
            error: null,
          });
        }
        if (table === "search") {
          return Promise.resolve({
            data: searches.filter((search) => ids.includes(search.id)),
            error: null,
          });
        }
        throw new Error(`Unexpected table ${table}.${String(column)}`);
      };
      query.then = (resolve) => {
        if (table !== "match") throw new Error(`Unexpected awaited table ${table}`);
        return Promise.resolve({
          data: matches.slice(rangeStart, rangeEnd + 1),
          error: null,
        }).then(resolve as (value: { data: MatchRow[]; error: null }) => unknown);
      };
      return query;
    }

    const supabase = {
      from: (table: string) => makeQuery(table),
    } as unknown as SupabaseClient<Database>;

    const firstPage = await listMatches(supabase, { limit: 10, offset: 0 });
    expect(firstPage.error).toBeUndefined();
    expect(firstPage.total).toBe(501);
    expect(firstPage.items[0]?.match.id).toBe("m501");
    expect(firstPage.hasMore).toBe(true);

    const lastPage = await listMatches(supabase, { limit: 10, offset: 500 });
    expect(lastPage.items.map((item) => item.match.id)).toEqual(["m1"]);
    expect(lastPage.hasMore).toBe(false);
  });
});
