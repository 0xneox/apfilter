import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  collectTerms,
  evaluateBooleanQuery,
  parseBooleanQuery,
  tokenizeBooleanQuery,
} from "@/modules/search/boolean-query";
import { createSearchSchema, updateSearchSchema } from "@/modules/search/schema";
import {
  buildSearchPatch,
  buildSearchQueryTexts,
  buildSearchRow,
  buildVariantPreview,
  getSearchByClientAndName,
  searchNameConflictError,
} from "@/modules/search/service";
import { listSearchTemplates } from "@/modules/search/templates";
import { generateVariants, hashtagVariants, spacingVariants } from "@/modules/search/variants";

const CLIENT_ID = "11111111-1111-1111-1111-111111111111";

describe("search creation errors", () => {
  it("maps duplicate client search names to an actionable conflict", () => {
    const error = searchNameConflictError({
      code: "23505",
      message: 'duplicate key value violates unique constraint "uq_search_client_name"',
    });

    expect(error).toMatchObject({
      code: "SEARCH_NAME_CONFLICT",
      statusCode: 409,
      message: "A search with this name already exists for this client. Choose a different name.",
    });
  });

  it("does not map unrelated unique constraints to a name conflict", () => {
    expect(
      searchNameConflictError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "uq_other"',
      }),
    ).toBeNull();
    expect(searchNameConflictError({ code: "08006", message: "connection failed" })).toBeNull();
  });
});

describe("existing client search lookup", () => {
  it("finds the existing search by both client and exact name", async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: "search-1", name: "Sadhguru" },
        error: null,
      }),
    };
    const supabase = {
      from: vi.fn().mockReturnValue(chain),
    } as unknown as SupabaseClient<Database>;

    await expect(getSearchByClientAndName(supabase, CLIENT_ID, "Sadhguru")).resolves.toEqual({
      id: "search-1",
      name: "Sadhguru",
    });
    expect(supabase.from).toHaveBeenCalledWith("search");
    expect(chain.eq).toHaveBeenNthCalledWith(1, "client_id", CLIENT_ID);
    expect(chain.eq).toHaveBeenNthCalledWith(2, "name", "Sadhguru");
  });
});

describe("boolean query (SC-2)", () => {
  it("parses explicit AND / OR / NOT and grouping", () => {
    const and = parseBooleanQuery("a AND b");
    expect(and.ok).toBe(true);
    expect(and.ast).toMatchObject({ type: "and" });

    const or = parseBooleanQuery("a OR b OR c");
    expect(or.ast).toMatchObject({ type: "or" });
    expect((or.ast as { children: unknown[] }).children).toHaveLength(3);

    const grouped = parseBooleanQuery("(a OR b) AND c");
    expect(grouped.ast).toMatchObject({ type: "and" });

    const not = parseBooleanQuery("NOT a");
    expect(not.ast).toMatchObject({ type: "not" });
  });

  it("treats adjacent terms as an implicit AND and keeps exact phrases", () => {
    const implicit = parseBooleanQuery("kalia kallia");
    expect(implicit.ast).toMatchObject({ type: "and" });

    const phrase = parseBooleanQuery('"exact phrase"');
    expect(phrase.ast).toMatchObject({ type: "term", phrase: true, value: "exact phrase" });
  });

  it("tokenizes phrases as a single token", () => {
    const tokens = tokenizeBooleanQuery('"a b" OR c');
    expect(tokens.map((t) => t.type)).toEqual(["phrase", "or", "term"]);
  });

  it("reports malformed expressions instead of throwing", () => {
    for (const bad of ["", "a AND", "(a", "a)", "OR a", "NOT"]) {
      expect(parseBooleanQuery(bad).ok).toBe(false);
    }
  });

  it("collects unique terms and evaluates against text", () => {
    const parsed = parseBooleanQuery('"kalia" AND kalia AND NOT news');
    expect(parsed.ok).toBe(true);
    expect(collectTerms(parsed.ast!).sort()).toEqual(["kalia", "news"]);

    const text = "the kalia channel posted a clip";
    expect(evaluateBooleanQuery(parsed.ast!, text)).toBe(true);
    expect(evaluateBooleanQuery(parsed.ast!, "kalia in the news today")).toBe(false);
  });
});

describe("variant generation (SC-3)", () => {
  it("returns nothing for an empty keyword", () => {
    expect(generateVariants("   ")).toEqual([]);
  });

  it("suggests Devanagari, hashtag and spelling forms for a Hinglish keyword", () => {
    const variants = generateVariants("prashant");
    expect(variants).toContain("#prashant");
    expect(variants.some((v) => /[\u0900-\u097F]/.test(v))).toBe(true);
    expect(variants.some((v) => v.includes("prasant"))).toBe(true);
  });

  it("suggests a Latin form for a Devanagari keyword", () => {
    const variants = generateVariants("प्रशांत");
    expect(variants.some((v) => /[a-z]/.test(v))).toBe(true);
  });

  it("never repeats the original and is deterministic + capped", () => {
    const a = generateVariants("kalia", { maxVariants: 5 });
    const b = generateVariants("kalia", { maxVariants: 5 });
    expect(a).toEqual(b);
    expect(a.length).toBeLessThanOrEqual(5);
    expect(a.map((v) => v.toLowerCase())).not.toContain("kalia");
  });

  it("builds joined and hashtag forms for phrases", () => {
    expect(spacingVariants("acharya prashant")).toEqual(["acharyaprashant", "acharya_prashant"]);
    expect(hashtagVariants("acharya prashant")).toEqual([
      "#acharyaprashant",
      "#acharya_prashant",
    ]);
  });
});

describe("search schema (SC-1, 4, 5, 6, 7)", () => {
  const base = {
    clientId: CLIENT_ID,
    category: "defamation" as const,
    name: "AP defamation",
    keywords: '"acharya prashant" AND (fake OR fraud)',
    platforms: ["youtube"],
    languages: ["en"],
  };

  it("applies sensible defaults", () => {
    const parsed = createSearchSchema.parse(base);
    expect(parsed).toMatchObject({
      schedule: "manual",
      confidenceThreshold: 0.5,
      exclusionKeywords: [],
      approvedVariants: {},
      intervalHours: null,
      ownerId: null,
    });
  });

  it("rejects an invalid keyword expression and an empty platform list", () => {
    expect(createSearchSchema.safeParse({ ...base, keywords: "a AND" }).success).toBe(false);
    expect(createSearchSchema.safeParse({ ...base, platforms: [] }).success).toBe(false);
  });

  it("requires an interval for a scheduled search and ordered back-search dates", () => {
    expect(
      createSearchSchema.safeParse({ ...base, schedule: "daily" }).success,
    ).toBe(false);
    expect(
      createSearchSchema.safeParse({
        ...base,
        backSearchFrom: "2026-12-09",
        backSearchTo: "2026-12-01",
      }).success,
    ).toBe(false);
  });

  it("validates partial updates", () => {
    expect(updateSearchSchema.safeParse({ status: "active" }).success).toBe(true);
    expect(updateSearchSchema.safeParse({ keywords: "a OR" }).success).toBe(false);
  });
});

describe("search templates (SC-10)", () => {
  it("offers one valid template per category", () => {
    const templates = listSearchTemplates();
    expect(templates).toHaveLength(3);
    for (const template of templates) {
      expect(parseBooleanQuery(template.keywords).ok).toBe(true);
    }
  });
});

describe("search service builders", () => {
  it("maps a create input to a draft search row", () => {
    const input = createSearchSchema.parse({
      clientId: CLIENT_ID,
      category: "defamation",
      name: "AP defamation",
      keywords: "kalia",
      platforms: ["youtube"],
      languages: ["hi"],
    });
    expect(buildSearchRow(input)).toMatchObject({
      client_id: CLIENT_ID,
      category: "defamation",
      status: "draft",
      platforms: ["youtube"],
      confidence_threshold: 0.5,
    });
  });

  it("only includes provided keys in a patch", () => {
    const patch = buildSearchPatch({ status: "paused" });
    expect(patch).toEqual({ status: "paused" });
  });

  it("previews variants per term, honouring approved overrides", () => {
    const preview = buildVariantPreview("kalia OR news", { kalia: ["kallia"] });
    expect(preview.kalia).toEqual(["kallia"]);
    expect(preview["news"]?.length ?? 0).toBeGreaterThan(0);
    expect(buildVariantPreview("a AND")).toEqual({});
  });

  it("plans scan queries from every term plus its approved variants (Sprint 3)", () => {
    const texts = buildSearchQueryTexts({
      keywords: '"kalia" OR news',
      approved_variants: { kalia: ["kallia", "#kalia"] },
    });
    expect(texts[0]).toBe("kalia");
    expect(texts).toContain("news");
    expect(texts).toContain("kallia");
    expect(texts).toContain("#kalia");
  });

  it("returns no scan queries for an invalid expression and de-duplicates case-insensitively", () => {
    expect(buildSearchQueryTexts({ keywords: "a AND", approved_variants: {} })).toEqual([]);
    const texts = buildSearchQueryTexts({
      keywords: "kalia",
      approved_variants: { kalia: ["KALIA", "kalia"] },
    });
    expect(texts).toEqual(["kalia"]);
  });
});
