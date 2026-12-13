import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluateClassificationPredictions,
  type LabelledEvalExample,
} from "@/modules/classification/eval";
import {
  computeSeverityTier,
  formatSeverityTierLabel,
  matchesSeverityFilter,
} from "@/modules/classification/severity";
import type { Database } from "@/lib/supabase/types";
import { filterAndEnrichDiscoveries, queryFilteredDiscoveries } from "@/modules/discovery/queries";
import { mergeHybridCandidateIds } from "@/modules/discovery/search";
import { buildCsvString } from "@/modules/export/formatter";

type VideoRow = Database["public"]["Tables"]["discovered_videos"]["Row"];
type AnalysisRow = Database["public"]["Tables"]["analyses"]["Row"];
type ReviewRow = Database["public"]["Tables"]["review_actions"]["Row"];

function makeVideo(id: string): VideoRow {
  return {
    id,
    target_id: "t-1",
    client_id: null,
    scan_run_id: null,
    platform: "youtube",
    platform_video_id: id,
    canonical_url: `https://www.youtube.com/watch?v=${id}`,
    normalized_url: `https://www.youtube.com/watch?v=${id}`,
    access_method: "youtube_data_api",
    title: `Title ${id}`,
    description: "",
    channel_id: null,
    channel_name: "Chan",
    published_at: null,
    duration_seconds: 30,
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
  };
}

function makeAnalysis(
  videoId: string,
  category: AnalysisRow["category"],
): AnalysisRow {
  return {
    id: `a-${videoId}`,
    video_id: videoId,
    target_id: "t-1",
    is_about_target: true,
    identity_confidence: 0.9,
    identity_signals: [],
    category,
    category_confidence: 0.85,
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
  };
}

describe("semantic search, severity triage & precision evaluation (Batch C)", () => {
  it("maps categories to severity tiers and honors human override_category", () => {
    expect(computeSeverityTier("PERSONAL_ATTACK")).toBe("HIGH_RISK_DEFAMATION");
    expect(computeSeverityTier("ALLEGATION")).toBe("HIGH_RISK_DEFAMATION");
    expect(computeSeverityTier("MISLEADING_CONTEXT")).toBe("HIGH_RISK_DEFAMATION");
    expect(computeSeverityTier("TROLL")).toBe("TEASING_HARASSMENT");
    expect(computeSeverityTier("MEME")).toBe("TEASING_HARASSMENT");
    expect(computeSeverityTier("NEGATIVE_COMMENTARY")).toBe("CRITICAL_OPINION");
    expect(computeSeverityTier("NEUTRAL")).toBe("NON_ADVERSE");

    expect(matchesSeverityFilter("HIGH_RISK_DEFAMATION", "high_and_teasing")).toBe(true);
    expect(matchesSeverityFilter("TEASING_HARASSMENT", "high_and_teasing")).toBe(true);
    expect(matchesSeverityFilter("CRITICAL_OPINION", "high_and_teasing")).toBe(false);

    // Actionable-only default: defamation + critical commentary, hiding trolls/memes.
    expect(matchesSeverityFilter("HIGH_RISK_DEFAMATION", "high_risk_and_criticism")).toBe(true);
    expect(matchesSeverityFilter("CRITICAL_OPINION", "high_risk_and_criticism")).toBe(true);
    expect(matchesSeverityFilter("TEASING_HARASSMENT", "high_risk_and_criticism")).toBe(false);
    expect(matchesSeverityFilter("NON_ADVERSE", "high_risk_and_criticism")).toBe(false);

    expect(formatSeverityTierLabel("TEASING_HARASSMENT")).toContain("Troll / Meme");

    const v1 = makeVideo("v-reclassified");
    const v2 = makeVideo("v-commentary");
    const reviews: ReviewRow[] = [
      {
        id: "rev-1",
        video_id: "v-reclassified",
        analysis_id: "a-v-reclassified",
        reviewer_id: "u-1",
        decision: "RECLASSIFIED",
        override_category: "PERSONAL_ATTACK",
        notes: "Confirmed insult",
        created_at: "2026-12-06T03:00:00Z",
      },
    ];

    const filtered = filterAndEnrichDiscoveries({
      videos: [v1, v2],
      analyses: [
        makeAnalysis("v-reclassified", "NEGATIVE_COMMENTARY"),
        makeAnalysis("v-commentary", "NEGATIVE_COMMENTARY"),
      ],
      evidence: [],
      claims: [],
      reviews,
      filters: { severity: "HIGH_RISK_DEFAMATION" },
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.video.id).toBe("v-reclassified");
    expect(filtered[0]?.effectiveCategory).toBe("PERSONAL_ATTACK");
    expect(filtered[0]?.severityTier).toBe("HIGH_RISK_DEFAMATION");

    const csv = buildCsvString([
      {
        videoId: "v-reclassified",
        platform: "youtube",
        platformVideoId: "v-reclassified",
        title: "Title",
        channelName: "Chan",
        originalUrl: "https://www.youtube.com/watch?v=v-reclassified",
        accessMethod: "youtube_data_api",
        ingestionStatus: "analyzed",
        liveStatus: "unknown",
        publishedAt: "",
        views: null,
        comments: null,
        channelCountry: "",
        discoveredAt: "2026-12-06T00:00:00Z",
        matchConfidence: 0.85,
        isAboutTarget: true,
        identityConfidence: 0.9,
        category: "PERSONAL_ATTACK",
        severityTier: "HIGH_RISK_DEFAMATION",
        categoryConfidence: 0.85,
        aiSummary: "Summary",
        reasoning: "Reasoning",
        evidenceSummary: "",
        claimsSummary: "",
        latestReviewDecision: "RECLASSIFIED (PERSONAL_ATTACK)",
        decisionMaker: "Analyst",
        decisionAt: "2026-12-06T10:00:00Z",
        accountLink: "",
        evidencePackLink: "",
        screenshotStatus: "No screenshot captured",
        evidenceHashes: "",
        aiDetection: "",
      },
    ]);
    expect(csv).toContain("Severity Tier");
    expect(csv).toContain("High Risk (Attack / Allegation / Misleading)");
  });

  it("merges semantic, full-text, and keyword fallback results without duplicates", () => {
    const merged = mergeHybridCandidateIds({
      semanticMatches: [
        { videoId: "v2", similarity: 0.91 },
        { videoId: "v1", similarity: 0.82 },
      ],
      fulltextIds: ["v1", "v3"],
      keywordFallbackIds: ["v3", "v4"],
    });

    expect(merged.orderedIds).toEqual(["v2", "v1", "v3", "v4"]);
    expect(merged.similarityByVideo.get("v2")).toBe(0.91);
    expect(merged.similarityByVideo.get("v3")).toBeUndefined();
  });

  it("loads the labelled evaluation dataset across all required label groups and computes precision/recall", () => {
    const datasetPath = path.resolve(
      process.cwd(),
      "tests/fixtures/labelled-eval-set.json",
    );
    const dataset = JSON.parse(
      fs.readFileSync(datasetPath, "utf8"),
    ) as LabelledEvalExample[];

    const groups = new Set(dataset.map((d) => d.labelGroup));
    expect(groups.has("positive")).toBe(true);
    expect(groups.has("negative")).toBe(true);
    expect(groups.has("neutral")).toBe(true);
    expect(groups.has("sarcastic")).toBe(true);
    expect(groups.has("ambiguous")).toBe(true);

    // Perfect predictions -> 1.0 precision and recall
    const perfect = evaluateClassificationPredictions(
      dataset,
      dataset.map((d) => ({
        id: d.id,
        predictedIsAboutTarget: d.expectedIsAboutTarget,
        predictedCategory: d.expectedCategory,
        predictedIsAiGenerated: d.expectedIsAiGenerated ?? false,
        predictedManipulationType: d.expectedManipulationType ?? "none",
      })),
    );
    expect(perfect.targetIdentityPrecision).toBe(1);
    expect(perfect.targetIdentityRecall).toBe(1);
    expect(perfect.adverseAlertPrecision).toBe(1);
    expect(perfect.mismatches).toEqual([]);
    expect(perfect.aiLabeledCount).toBeGreaterThanOrEqual(18);
    expect(perfect.aiDetectionPrecision).toBe(1);
    expect(perfect.aiDetectionRecall).toBe(1);
    expect(perfect.aiDetectionF1).toBe(1);
    expect(perfect.aiMismatches).toEqual([]);

    // Simulate one namesake false-positive alert (ambiguous-namesake predicted as TROLL about target)
    const withFalsePositive = evaluateClassificationPredictions(
      dataset,
      dataset.map((d) =>
        d.id === "ambiguous-namesake"
          ? {
              id: d.id,
              predictedIsAboutTarget: true,
              predictedCategory: "TROLL",
              predictedIsAiGenerated: d.expectedIsAiGenerated ?? false,
              predictedManipulationType: d.expectedManipulationType ?? "none",
            }
          : {
              id: d.id,
              predictedIsAboutTarget: d.expectedIsAboutTarget,
              predictedCategory: d.expectedCategory,
              predictedIsAiGenerated: d.expectedIsAiGenerated ?? false,
              predictedManipulationType: d.expectedManipulationType ?? "none",
            },
      ),
    );
    expect(withFalsePositive.targetIdentityPrecision).toBeLessThan(1);
    expect(withFalsePositive.adverseAlertPrecision).toBeLessThan(1);
    expect(withFalsePositive.mismatches).toHaveLength(1);

    // Simulate a deepfake missed by the detector (false negative on the AI axis only)
    const withMissedAi = evaluateClassificationPredictions(
      dataset,
      dataset.map((d) => ({
        id: d.id,
        predictedIsAboutTarget: d.expectedIsAboutTarget,
        predictedCategory: d.expectedCategory,
        predictedIsAiGenerated:
          d.id === "ai-deepfake-faceswap-guru"
            ? false
            : (d.expectedIsAiGenerated ?? false),
        predictedManipulationType: d.expectedManipulationType ?? "none",
      })),
    );
    expect(withMissedAi.aiDetectionRecall).toBeLessThan(1);
    expect(
      withMissedAi.aiMismatches.some((m) => m.id === "ai-deepfake-faceswap-guru"),
    ).toBe(true);
  });
});

interface FakeCall {
  table: string;
  method: string;
  args: unknown[];
}

/** Minimal thenable PostgREST stub: every table resolves to its seeded rows. */
function makeFakeClient(tables: Record<string, unknown[]>) {
  const calls: FakeCall[] = [];
  function from(table: string) {
    const rows = tables[table] ?? [];
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "order", "limit", "gte", "neq", "not"]) {
      builder[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return builder;
      };
    }
    builder.then = (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve);
    return builder;
  }
  return { client: { from } as never, calls };
}

describe("scan-scoped reports (Sprint 3)", () => {
  it("scopes discoveries to the items a search has found", async () => {
    const { client, calls } = makeFakeClient({
      content_item_search: [{ content_item_id: "v-1" }, { content_item_id: "v-2" }],
      discovered_videos: [makeVideo("v-1"), makeVideo("v-2")],
    });

    const { items, error } = await queryFilteredDiscoveries({ searchId: "s-1" }, client);
    expect(error).toBeNull();
    expect(items.map((item) => item.video.id).sort()).toEqual(["v-1", "v-2"]);

    // The report is bounded by the linked item ids, not the whole library.
    const inCall = calls.find((c) => c.table === "discovered_videos" && c.method === "in");
    expect(inCall?.args).toEqual(["id", ["v-1", "v-2"]]);
  });

  it("returns an empty report when the search has found nothing yet", async () => {
    const { client } = makeFakeClient({ content_item_search: [] });
    const { items, error } = await queryFilteredDiscoveries({ searchId: "s-empty" }, client);
    expect(error).toBeNull();
    expect(items).toEqual([]);
  });
});

