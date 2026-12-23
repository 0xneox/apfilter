import { afterEach, describe, expect, it, vi } from "vitest";
import { screenDiscoveryCandidatesWithSarvam } from "@/modules/classification/sarvam-screener";
import { evaluateClassificationVerdict } from "@/modules/detection/service";
import type { ClassificationResult } from "@/modules/providers/classification";
import type { DiscoveredVideoCandidate } from "@/modules/providers/discovery";
import {
  buildInstagramHashtagQueries,
  buildSearchQueryTexts,
} from "@/modules/search/service";

function makeCandidate(
  id: string,
  title: string,
  description = "",
  channelName = "Channel",
): DiscoveredVideoCandidate {
  return {
    platform: "youtube",
    platformVideoId: id,
    canonicalUrl: `https://www.youtube.com/watch?v=${id}`,
    normalizedUrl: `https://www.youtube.com/watch?v=${id}`,
    accessMethod: "youtube_data_api",
    title,
    description,
    channelId: `ch-${id}`,
    channelName,
    publishedAt: "2026-12-23T00:00:00Z",
    durationSeconds: 120,
    isShort: false,
    language: "en",
    rawMetadata: {},
  };
}

function makeClassification(
  overrides: Partial<ClassificationResult["output"]>,
): ClassificationResult {
  return {
    provider: "sarvam-indus",
    modelName: "sarvam-105b",
    promptVersion: "v1.7",
    rawOutput: {},
    output: {
      isAboutTarget: true,
      identityConfidence: 0.9,
      identitySignals: [],
      category: "NEUTRAL",
      categoryConfidence: 0.9,
      targetStance: "NEUTRAL",
      summary: "Summary",
      reasoning: "Reasoning",
      isAiGenerated: false,
      aiLikelihood: "none",
      manipulationType: "none",
      manipulationEvidence: [],
      claims: [],
      evidence: [],
      ...overrides,
    },
  };
}

describe("focused query planning", () => {
  it("pairs AND modifier terms with the subject name instead of running bare modifiers", () => {
    const queries = buildSearchQueryTexts({
      keywords: '("Rahul Sharma") AND (scam OR fraud)',
      approved_variants: {
        "Rahul Sharma": ["राहुल शर्मा", "RahulSarma"],
        scam: ["scamm"],
      },
      monitored_names: ["Rahul Sharma"],
    });

    expect(queries[0]).toBe('"Rahul Sharma" (scam OR fraud)');
    expect(queries).toContain("Rahul Sharma");
    expect(queries).toContain("राहुल शर्मा");
    expect(queries).not.toContain("scam");
    expect(queries).not.toContain("fraud");
    expect(queries).not.toContain("scamm");
  });

  it("extracts clean single-token Instagram hashtags without crashing on boolean queries", () => {
    const tags = buildInstagramHashtagQueries({
      keywords: '("Rahul Sharma") AND (scam OR fraud)',
      approved_variants: {
        "Rahul Sharma": ["राहुल शर्मा", "RahulSarma", "#rahul_sharma"],
      },
      monitored_names: ["Rahul Sharma"],
    });

    expect(tags).toContain("rahulsharma");
    expect(tags).toContain("राहुलशर्मा");
    expect(tags).toContain("rahulsarma");
    expect(tags).toContain("rahul_sharma");
    expect(tags.every((t) => !t.includes(" ") && !t.includes("AND") && !t.includes("OR"))).toBe(
      true,
    );
  });
});

describe("Sarvam batch relevance screener", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("drops exclusion keyword matches, unrelated namesakes, and normal positive videos", async () => {
    const candidates = [
      makeCandidate("v1", "Rahul Sharma Cricket IPL Highlights", "Match highlights"),
      makeCandidate("v2", "Rahul Sharma Fintech Scam Exposed", "Fraud allegations"),
      makeCandidate("v3", "Rahul Sharma Keynote Speech Appreciation", "Great talk!"),
      makeCandidate("v4", "Rahul Sharma Different Actor Trailer", "Bollywood trailer"),
    ];

    const fakeFetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: [
                  {
                    index: 0,
                    isAboutTarget: true,
                    verdict: "ADVERSE_OR_SUSPICIOUS",
                    confidence: 0.92,
                    reason: "Accuses target of fraud",
                  },
                  {
                    index: 1,
                    isAboutTarget: true,
                    verdict: "NORMAL_OR_POSITIVE",
                    confidence: 0.9,
                    reason: "Appreciative keynote video",
                  },
                  {
                    index: 2,
                    isAboutTarget: false,
                    verdict: "UNRELATED",
                    confidence: 0.95,
                    reason: "Different actor with same name",
                  },
                ],
              }),
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const result = await screenDiscoveryCandidatesWithSarvam({
      candidates,
      targetName: "Rahul Sharma",
      monitoredNames: ["Rahul Sharma"],
      category: "defamation",
      contextNotes: "Fintech founder in Mumbai",
      exclusionKeywords: ["IPL", "cricket"],
      fetcher: fakeFetcher,
      apiKeyOverride: "test-sarvam-key",
    });

    expect(result.filteredByExclusionCount).toBe(1);
    expect(result.filteredNormalCount).toBe(1);
    expect(result.filteredIrrelevantCount).toBe(1);
    expect(result.kept.map((c) => c.platformVideoId)).toEqual(["v2"]);
  });

  it("fails open when Sarvam returns an HTTP error so real hits are not lost", async () => {
    const candidates = [makeCandidate("v1", "Rahul Sharma Investigation")];
    const fakeFetcher = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
    }) as unknown as typeof fetch;

    const result = await screenDiscoveryCandidatesWithSarvam({
      candidates,
      targetName: "Rahul Sharma",
      monitoredNames: ["Rahul Sharma"],
      category: "defamation",
      fetcher: fakeFetcher,
      apiKeyOverride: "test-sarvam-key",
    });

    expect(result.kept).toHaveLength(1);
  });
});

describe("Sarvam verdict gate in detection", () => {
  it("drops unrelated videos (isAboutTarget=false) even if adverse words appear", () => {
    const verdict = evaluateClassificationVerdict(
      makeClassification({
        isAboutTarget: false,
        category: "ALLEGATION",
        targetStance: "ADVERSARIAL",
        summary: "About a different person",
      }),
      { hasTranscript: true, hasFrames: true },
    );

    expect(verdict.shouldDropMatch).toBe(true);
    expect(verdict.dropRuleType).toBe("sarvam_irrelevant_target");
    expect(verdict.effectiveCategory).toBe("NEUTRAL");
  });

  it("drops normal/positive or harmless meme videos from the match queue", () => {
    const normalVerdict = evaluateClassificationVerdict(
      makeClassification({
        isAboutTarget: true,
        category: "POSITIVE",
        targetStance: "SUPPORTIVE",
      }),
      { hasTranscript: true, hasFrames: true },
    );
    expect(normalVerdict.shouldDropMatch).toBe(true);
    expect(normalVerdict.dropRuleType).toBe("sarvam_non_adverse");

    // Non-adversarial meme gets downgraded by stance harm gate and dropped.
    const harmlessMemeVerdict = evaluateClassificationVerdict(
      makeClassification({
        isAboutTarget: true,
        category: "MEME",
        targetStance: "SUPPORTIVE",
      }),
      { hasTranscript: true, hasFrames: true },
    );
    expect(harmlessMemeVerdict.shouldDropMatch).toBe(true);
    expect(harmlessMemeVerdict.effectiveCategory).toBe("POSITIVE");
  });

  it("keeps genuinely adverse videos with supporting evidence", () => {
    const verdict = evaluateClassificationVerdict(
      makeClassification({
        isAboutTarget: true,
        category: "PERSONAL_ATTACK",
        targetStance: "ADVERSARIAL",
      }),
      { hasTranscript: true, hasFrames: false },
    );

    expect(verdict.shouldDropMatch).toBe(false);
    expect(verdict.effectiveCategory).toBe("PERSONAL_ATTACK");
  });
});
