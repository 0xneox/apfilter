import { describe, expect, it } from "vitest";
import { applyLowEvidenceGate } from "@/modules/classification/evidence-gate";
import { applyStanceHarmGate } from "@/modules/classification/harm-gate";
import {
  buildClassificationPrompt,
  parseJsonObjectFromModelText,
} from "@/modules/classification/prompts";
import { StructuredClassificationOutputSchema } from "@/modules/providers/types";
import { INITIAL_TARGET_SLUG } from "@/modules/targets/defaults";
import { isOfficialChannelForTarget } from "@/modules/targets/official-channels";

describe("target identity resolution & classification prompt", () => {
  it("embeds Acharya Prashant aliases and anti-facial-only rule into the prompt", () => {
    const prompt = buildClassificationPrompt({
      videoId: "vid-1",
      canonicalUrl: "https://www.instagram.com/reel/C8xYzAbCdEf/",
      title: "Acharya Prashant roast reel",
      description: "Clip referencing @Advait_Prashant and acharyaprashant.org",
      channelName: "MemePage",
      transcriptText: "आचार्य प्रशान्त ने यह कहा...",
      transcriptSegments: [
        { startMs: 0, endMs: 4000, text: "आचार्य प्रशान्त ने यह कहा...", confidence: 0.9 },
      ],
      ocrTextEntries: [{ timestampMs: 1000, text: "Acharya Prashant" }],
      visualSummary: "Meme caption over clip",
      visionFindings: [],
      target: {
        id: "t-1",
        slug: "acharya-prashant",
        primaryName: "Acharya Prashant",
        aliases: ["आचार्य प्रशान्त", "Advait_Prashant", "acharyaprashant.org"],
        contextKeywords: ["Vedanta", "Gita"],
        exclusionKeywords: [],
        disambiguationNotes: "Do not identify solely via facial resemblance.",
      },
    });

    expect(prompt).toContain("Acharya Prashant");
    expect(prompt).toContain("आचार्य प्रशान्त");
    expect(prompt).toContain("Advait_Prashant");
    expect(prompt).toContain("acharyaprashant.org");
    expect(prompt).toContain("NEVER identify solely by facial resemblance");
    expect(prompt).toContain("Official / Affiliated Account & Rhetorical-Title Rule");
  });

  it("uses configured identity and official accounts without injecting Acharya-specific rules", () => {
    const prompt = buildClassificationPrompt({
      videoId: "vid-2",
      canonicalUrl: "https://www.youtube.com/watch?v=example",
      title: "Public figure discusses a new project",
      description: "",
      channelName: "News",
      transcriptText: "",
      transcriptSegments: [],
      ocrTextEntries: [],
      visualSummary: "",
      visionFindings: [],
      target: {
        id: "search-2",
        slug: "search-search-2",
        primaryName: "Baba Ramdev",
        aliases: ["Swami Ramdev"],
        officialAccounts: ["@patanjali"],
        contextKeywords: ["Patanjali"],
        exclusionKeywords: [],
        disambiguationNotes: "",
      },
    });

    expect(prompt).toContain("Primary Name: Baba Ramdev");
    expect(prompt).toContain("configured accounts as verified official/affiliated accounts: @patanjali");
    expect(prompt).not.toContain("Acharya Prashant");
    expect(prompt).not.toContain("PrashantAdvait");
  });

  it("does not apply the seeded official-channel list to other targets", () => {
    const channel = { channelHandle: "@shriprashant" };

    expect(isOfficialChannelForTarget(INITIAL_TARGET_SLUG, channel)).toBe(true);
    expect(isOfficialChannelForTarget("baba-ramdev", channel)).toBe(false);
  });

  it("parses JSON objects wrapped in markdown code fences", () => {
    const parsed = parseJsonObjectFromModelText(
      '```json\n{"isAboutTarget": true, "category": "TROLL"}\n```',
    );
    expect(parsed).toEqual({ isAboutTarget: true, category: "TROLL" });
  });

  it("validates labelled evaluation fixtures (troll, positive, neutral, sarcastic, unrelated namesake)", () => {
    const fixtures = [
      {
        isAboutTarget: true,
        identityConfidence: 0.95,
        identitySignals: [
          {
            signalType: "on_screen_text",
            excerpt: "Acharya Prashant (@Advait_Prashant)",
            timestampMs: 2000,
            confidence: 0.95,
          },
        ],
        category: "TROLL",
        categoryConfidence: 0.9,
        summary: "Mocking reel ridiculing Acharya Prashant.",
        reasoning: "Sarcastic sound effects and derogatory overlay.",
      },
      {
        isAboutTarget: true,
        identityConfidence: 0.92,
        identitySignals: [
          {
            signalType: "title_or_caption",
            excerpt: "आचार्य प्रशान्त - Gita session",
            timestampMs: null,
            confidence: 0.94,
          },
        ],
        category: "POSITIVE",
        categoryConfidence: 0.89,
        summary: "Appreciation clip sharing Acharya Prashant talk.",
        reasoning: "Supportive caption and direct speech.",
      },
      {
        isAboutTarget: false,
        identityConfidence: 0.88,
        identitySignals: [],
        category: "UNCERTAIN",
        categoryConfidence: 0.75,
        summary: "Video features a different speaker named Prashant.",
        reasoning: "No reference to acharyaprashant.org, Vedanta, or Advait_Prashant.",
      },
    ];

    for (const fixture of fixtures) {
      const parsed = StructuredClassificationOutputSchema.safeParse(fixture);
      expect(parsed.success).toBe(true);
    }
  });

  it("normalizes common LLM enum aliases like ON_SCREEN_TEXT and omits/rounds timestamps safely", () => {
    const parsed = StructuredClassificationOutputSchema.parse({
      isAboutTarget: true,
      identityConfidence: 1.2,
      identitySignals: [
        {
          signalType: "ON_SCREEN_TEXT",
          excerpt: "Acharya Prashant exposed lol",
          confidence: 0.95,
        },
      ],
      category: "troll",
      categoryConfidence: 0.9,
      summary: "Mocking clip.",
      reasoning: "Contains ridicule overlay.",
      evidence: [
        {
          evidenceType: "ON_SCREEN_TEXT",
          excerpt: "Acharya Prashant exposed lol",
          timestampStartMs: 1200.4,
          timestampEndMs: null,
          sourceUrl: "",
          confidence: 0.9,
        },
      ],
    });

    expect(parsed.identityConfidence).toBe(1);
    expect(parsed.category).toBe("TROLL");
    expect(parsed.identitySignals[0]?.signalType).toBe("on_screen_text");
    expect(parsed.identitySignals[0]?.timestampMs).toBeNull();
    expect(parsed.evidence[0]?.evidenceType).toBe("OCR_TEXT");
    expect(parsed.evidence[0]?.timestampStartMs).toBe(1200);
    expect(parsed.evidence[0]?.sourceUrl).toBeNull();
  });
});

describe("target stance normalization", () => {
  function parseWithStance(targetStance: unknown) {
    return StructuredClassificationOutputSchema.parse({
      isAboutTarget: true,
      identityConfidence: 0.9,
      category: "NEUTRAL",
      categoryConfidence: 0.8,
      targetStance,
      summary: "Summary.",
      reasoning: "Reasoning.",
    });
  }

  it("maps synonym tokens to canonical stance values", () => {
    expect(parseWithStance("mockery").targetStance).toBe("ADVERSARIAL");
    expect(parseWithStance("defamatory").targetStance).toBe("ADVERSARIAL");
    expect(parseWithStance("criticism").targetStance).toBe("CRITICAL");
    expect(parseWithStance("appreciative").targetStance).toBe("SUPPORTIVE");
    expect(parseWithStance("informational").targetStance).toBe("NEUTRAL");
  });

  it("defaults unknown or missing stance to NEUTRAL", () => {
    expect(parseWithStance(undefined).targetStance).toBe("NEUTRAL");
    expect(parseWithStance("something_else").targetStance).toBe("NEUTRAL");
  });
});

describe("stance harm gate", () => {
  it("keeps MEME/TROLL when the stance is ADVERSARIAL", () => {
    expect(applyStanceHarmGate({ category: "TROLL", targetStance: "ADVERSARIAL" })).toEqual(
      { category: "TROLL", applied: false, reason: null },
    );
    expect(applyStanceHarmGate({ category: "MEME", targetStance: "ADVERSARIAL" })).toEqual(
      { category: "MEME", applied: false, reason: null },
    );
  });

  it("downgrades mockery categories to POSITIVE when the stance is SUPPORTIVE", () => {
    const result = applyStanceHarmGate({ category: "MEME", targetStance: "SUPPORTIVE" });
    expect(result.category).toBe("POSITIVE");
    expect(result.applied).toBe(true);
    expect(result.reason).toContain("SUPPORTIVE");
  });

  it("downgrades mockery categories to NEUTRAL for CRITICAL or NEUTRAL stance", () => {
    expect(applyStanceHarmGate({ category: "TROLL", targetStance: "NEUTRAL" }).category).toBe(
      "NEUTRAL",
    );
    expect(applyStanceHarmGate({ category: "MEME", targetStance: "CRITICAL" }).category).toBe(
      "NEUTRAL",
    );
  });

  it("leaves non-mockery categories untouched regardless of stance", () => {
    for (const category of ["PERSONAL_ATTACK", "ALLEGATION", "NEGATIVE_COMMENTARY", "POSITIVE"] as const) {
      const result = applyStanceHarmGate({ category, targetStance: "NEUTRAL" });
      expect(result.category).toBe(category);
      expect(result.applied).toBe(false);
    }
  });
});

describe("low-evidence gate", () => {
  it("downgrades adverse categories to UNCERTAIN with no transcript and no frames", () => {
    for (const category of [
      "MEME",
      "TROLL",
      "PERSONAL_ATTACK",
      "NEGATIVE_COMMENTARY",
      "ALLEGATION",
      "MISLEADING_CONTEXT",
    ] as const) {
      const result = applyLowEvidenceGate({
        category,
        hasTranscript: false,
        hasFrames: false,
      });
      expect(result.category).toBe("UNCERTAIN");
      expect(result.applied).toBe(true);
      expect(result.reason).toContain("metadata only");
    }
  });

  it("keeps the adverse category when a transcript OR frames provide real evidence", () => {
    expect(
      applyLowEvidenceGate({ category: "ALLEGATION", hasTranscript: true, hasFrames: false }),
    ).toEqual({ category: "ALLEGATION", applied: false, reason: null });
    expect(
      applyLowEvidenceGate({ category: "ALLEGATION", hasTranscript: false, hasFrames: true }),
    ).toEqual({ category: "ALLEGATION", applied: false, reason: null });
  });

  it("leaves non-adverse categories untouched even without content evidence", () => {
    for (const category of ["NEUTRAL", "POSITIVE", "UNCERTAIN"] as const) {
      const result = applyLowEvidenceGate({
        category,
        hasTranscript: false,
        hasFrames: false,
      });
      expect(result.category).toBe(category);
      expect(result.applied).toBe(false);
    }
  });
});

