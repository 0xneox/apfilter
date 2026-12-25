import { describe, expect, it } from "vitest";
import {
  buildConfidenceBreakdown,
  combineConfidence,
  roundTo3,
} from "@/modules/detection/confidence";
import { evaluateExclusions } from "@/modules/detection/exclusions";
import {
  fuzzyStrength,
  levenshtein,
  maxFuzzyDistance,
  phoneticKey,
  runFuzzyStage,
} from "@/modules/detection/fuzzy";
import { runKeywordStage } from "@/modules/detection/keyword";
import { buildLlmSignal, llmSignalStrength } from "@/modules/detection/llm-signal";
import { normalizeText, tokenize } from "@/modules/detection/normalize";
import {
  buildSignals,
  buildWhyMatched,
  scoreMatch,
  signalTypeForField,
} from "@/modules/detection/score";
import { buildTextSources } from "@/modules/detection/service";
import {
  containsDevanagari,
  transliterateToLatin,
} from "@/modules/detection/transliterate";
import type { TextSource } from "@/modules/detection/types";
import { weightsForCategory } from "@/modules/detection/types";
import type { ClassificationResult } from "@/modules/providers/classification";
import type { StructuredClassificationOutput } from "@/modules/providers/types";

// ---------------------------------------------------------------------------
// Stage 1 — Normalise
// ---------------------------------------------------------------------------

describe("stage 1: normalizeText", () => {
  it("lower-cases, strips zero-width/emoji, drops # and collapses 3+ repeats", () => {
    expect(normalizeText("Acharyaaa #APScam")).toBe("acharya apscam");
    expect(normalizeText("Fake Guru 🚩")).toBe("fake guru");
    // Zero-width characters are stripped entirely (they carry no sound).
    expect(normalizeText("Fake​Guru")).toBe("fakeguru");
  });

  it("splits camel-case hashtags before lower-casing", () => {
    expect(normalizeText("AcharyaPrashant")).toBe("acharya prashant");
    expect(normalizeText("#AcharyaPrashantExposed")).toBe(
      "acharya prashant exposed",
    );
  });

  it("collapses runs of 3+ but preserves ordinary doubles", () => {
    expect(normalizeText("acharyaaa")).toBe("acharya");
    expect(normalizeText("acharyaa")).toBe("acharyaa");
    expect(normalizeText("aacharya")).toBe("aacharya");
  });

  it("returns an empty string for empty input and tokenizes on spaces", () => {
    expect(normalizeText("")).toBe("");
    expect(tokenize("a  b c")).toEqual(["a", "b", "c"]);
  });
});

// ---------------------------------------------------------------------------
// Stage 2 — Transliterate
// ---------------------------------------------------------------------------

describe("stage 2: transliterateToLatin", () => {
  it("transliterates Devanagari conjuncts and inherent vowels", () => {
    expect(transliterateToLatin("प्रशान्त")).toBe("prashanta");
    expect(transliterateToLatin("आचार्य प्रशान्त")).toBe("aacharya prashanta");
  });

  it("leaves Latin text untouched and detects script presence", () => {
    expect(transliterateToLatin("acharya prashant")).toBe("acharya prashant");
    expect(containsDevanagari("प्रशान्त")).toBe(true);
    expect(containsDevanagari("prashant")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Stage 3 — Keyword match
// ---------------------------------------------------------------------------

describe("stage 3: runKeywordStage", () => {
  it("gates on the boolean expression and reports matched terms", () => {
    const result = runKeywordStage({
      keywords: "acharya AND prashant",
      sources: [{ field: "title", text: "Acharya Prashant EXPOSED", timestampMs: null }],
    });

    expect(result.passes).toBe(true);
    expect(result.strength).toBe(1);
    expect(new Set(result.matchedTerms)).toEqual(new Set(["acharya", "prashant"]));
    expect(result.occurrences[0]).toMatchObject({ field: "title", form: "original" });
    expect(result.occurrences[0]!.span).toEqual({ start: 0, end: 7 });
  });

  it("matches a Latin keyword against Devanagari content and vice versa", () => {
    const latinTerm = runKeywordStage({
      keywords: "prashant",
      sources: [{ field: "title", text: "प्रशान्त की बात", timestampMs: null }],
    });
    expect(latinTerm.passes).toBe(true);

    const devTerm = runKeywordStage({
      keywords: "आचार्य",
      sources: [{ field: "title", text: "aacharya prashant exposed", timestampMs: null }],
    });
    expect(devTerm.passes).toBe(true);
    expect(devTerm.occurrences.some((o) => o.matchedText === "aacharya")).toBe(true);
  });

  it("honours NOT/OR operators when gating", () => {
    const sources: TextSource[] = [
      { field: "title", text: "acharya prashant fan club", timestampMs: null },
    ];
    const blocked = runKeywordStage({
      keywords: "acharya AND prashant AND NOT fan",
      sources,
    });
    expect(blocked.passes).toBe(false);
    // A stale strength is never reported for a candidate that failed the gate.
    expect(blocked.strength).toBe(0);

    const allowed = runKeywordStage({
      keywords: "acharya AND prashant AND NOT fan",
      sources: [{ field: "title", text: "acharya prashant exposed", timestampMs: null }],
    });
    expect(allowed.passes).toBe(true);
  });

  it("treats approved variants as alternatives for a term", () => {
    const result = runKeywordStage({
      keywords: "ap",
      variants: { ap: ["acharya prashant"] },
      sources: [{ field: "title", text: "acharya prashant", timestampMs: null }],
    });
    expect(result.passes).toBe(true);
    expect(result.occurrences.some((o) => o.variant === "acharya prashant")).toBe(true);
  });

  it("carries the media timestamp for transcript hits", () => {
    const result = runKeywordStage({
      keywords: "prashant",
      sources: [{ field: "transcript", text: "acha prashant speaks", timestampMs: 5000 }],
    });
    expect(result.occurrences[0]!.timestampMs).toBe(5000);
  });

  it("returns no pass for an unparseable expression", () => {
    const result = runKeywordStage({
      keywords: "acharya AND",
      sources: [{ field: "title", text: "acharya", timestampMs: null }],
    });
    expect(result.passes).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Stage 4 — Fuzzy match
// ---------------------------------------------------------------------------

describe("stage 4: fuzzy helpers", () => {
  it("computes edit distance", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("acharya", "acharya")).toBe(0);
  });

  it("collapses phonetic spellings to one key", () => {
    expect(phoneticKey("acharya")).toBe(phoneticKey("aacharya"));
    expect(phoneticKey("acharya")).toBe(phoneticKey("acharyaa"));
  });

  it("scales the edit-distance threshold with word length", () => {
    expect(maxFuzzyDistance(4)).toBe(0);
    expect(maxFuzzyDistance(5)).toBe(1);
    expect(maxFuzzyDistance(8)).toBe(2);
    expect(maxFuzzyDistance(12)).toBe(3);
  });

  it("scores phonetic hits high and floors edit-distance hits at 0.5", () => {
    expect(fuzzyStrength({ phonetic: true, similarity: 0.2 })).toBe(0.8);
    expect(fuzzyStrength({ phonetic: false, similarity: 0.9 })).toBe(0.9);
    expect(fuzzyStrength({ phonetic: false, similarity: 0.1 })).toBe(0.5);
  });
});

describe("stage 4: runFuzzyStage", () => {
  it("catches a near-miss spelling of a term", () => {
    const result = runFuzzyStage({
      terms: ["acharya"],
      sources: [{ field: "title", text: "aacharya prashant exposed", timestampMs: null }],
    });
    expect(result.occurrences.length).toBeGreaterThan(0);
    expect(result.occurrences[0]!.word).toBe("aacharya");
    expect(result.strength).toBeGreaterThan(0.5);
  });

  it("ignores terms shorter than 4 characters", () => {
    const result = runFuzzyStage({
      terms: ["ap"],
      sources: [{ field: "title", text: "ap exposed", timestampMs: null }],
    });
    expect(result.occurrences).toHaveLength(0);
    expect(result.strength).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Stage 5 — Exclusions (logged, not deleted)
// ---------------------------------------------------------------------------

describe("stage 5: evaluateExclusions", () => {
  const base = {
    text: "A respectful fan edit",
    canonicalUrl: "https://www.youtube.com/watch?v=abc",
    exclusionKeywords: [] as string[],
    exclusionAccounts: [] as string[],
    exclusionDomains: [] as string[],
  };

  it("flags excluded keywords in the candidate text", () => {
    const hits = evaluateExclusions({ ...base, exclusionKeywords: ["fan edit"] });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ ruleType: "keyword", ruleValue: "fan edit" });
  });

  it("flags excluded accounts (handle normalized) and official accounts", () => {
    const hits = evaluateExclusions({
      ...base,
      channelHandle: "@TrollChannel",
      exclusionAccounts: ["trollchannel"],
    });
    expect(hits.some((h) => h.ruleType === "account")).toBe(true);

    const official = evaluateExclusions({
      ...base,
      channelName: "AP Official",
      officialAccounts: ["ap official"],
    });
    expect(official.some((h) => h.ruleType === "official_account")).toBe(true);
  });

  it("flags exclusion domains by hostname suffix", () => {
    const hits = evaluateExclusions({ ...base, exclusionDomains: ["example.com"] });
    expect(hits).toHaveLength(0);

    const hit = evaluateExclusions({
      ...base,
      canonicalUrl: "https://www.example.com/watch?v=1",
      exclusionDomains: ["example.com"],
    });
    expect(hit[0]).toMatchObject({ ruleType: "domain" });
  });

  it("returns nothing when no rule fires", () => {
    expect(evaluateExclusions(base)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Confidence — 1 - Π (1 - wᵢ · sᵢ)
// ---------------------------------------------------------------------------

describe("confidence formula", () => {
  it("combines independent signals as a union of probabilities", () => {
    expect(combineConfidence([])).toBe(0);
    // keyword w=0.5 s=1 → 0.5; llm w=0.7 s=1 → 0.7; 1 - 0.5*0.3 = 0.85
    const breakdown = buildConfidenceBreakdown(
      [
        { type: "keyword", strength: 1, detail: {} },
        { type: "llm", strength: 1, detail: {} },
      ],
      weightsForCategory("defamation"),
    );
    expect(breakdown.confidence).toBeCloseTo(0.85, 5);
    expect(breakdown.signals[0]).toMatchObject({ weight: 0.5, contribution: 0.5 });
    expect(breakdown.signals[1]).toMatchObject({ weight: 0.7, contribution: 0.7 });
  });

  it("clamps strengths and weights into 0..1 and rounds to 3 dp", () => {
    const breakdown = buildConfidenceBreakdown(
      [{ type: "keyword", strength: 5, detail: {} }],
      weightsForCategory(null),
    );
    expect(breakdown.signals[0]!.strength).toBe(1);
    expect(breakdown.confidence).toBe(0.5);
    expect(roundTo3(0.6666)).toBe(0.667);
    expect(roundTo3(1.5)).toBe(1);
  });

  it("resolves per-category weights with sensible fallbacks", () => {
    expect(weightsForCategory("piracy").keyword).toBe(0.4);
    expect(weightsForCategory("impersonation").fuzzy).toBe(0.5);
    expect(weightsForCategory("unknown-category").keyword).toBe(0.5);
    expect(weightsForCategory(undefined).llm).toBe(0.7);
  });
});

// ---------------------------------------------------------------------------
// Scoring — signals, breakdown, and "why it matched"
// ---------------------------------------------------------------------------

describe("scoring: buildSignals + scoreMatch + buildWhyMatched", () => {
  it("types a signal by the field it fired on", () => {
    expect(signalTypeForField("transcript", "keyword")).toBe("transcript");
    expect(signalTypeForField("ocr", "fuzzy")).toBe("ocr");
    expect(signalTypeForField("title", "keyword")).toBe("keyword");
    expect(signalTypeForField("description", "fuzzy")).toBe("fuzzy");
  });

  it("assembles keyword + fuzzy signals and produces a breakdown", () => {
    // The exact terms satisfy the keyword gate; the misspelt "Aacharya" is what
    // the fuzzy stage is allowed to fire on (exact hits no longer double-count).
    const sources: TextSource[] = [
      { field: "title", text: "Acharya Prashant Exposed Aacharya", timestampMs: null },
    ];
    const keyword = runKeywordStage({
      keywords: "acharya AND prashant",
      sources,
    });
    const fuzzy = runFuzzyStage({ terms: ["acharya", "prashant"], sources });

    const signals = buildSignals({ keyword, fuzzy, termCount: 2, llm: null });
    expect(signals.map((s) => s.type)).toEqual(["keyword", "fuzzy"]);
    expect(signals.every((s) => s.detail.matchedTerms?.length)).toBe(true);

    const breakdown = scoreMatch({ signals, category: "defamation" });
    // 1 - (1 - 0.5·1)(1 - 0.35·0.875) = 1 - 0.5·0.69375 = 0.653125
    expect(breakdown.confidence).toBeCloseTo(0.653125, 5);

    const why = buildWhyMatched(breakdown.signals);
    expect(why).toContain('Keyword "acharya, prashant" in title');
    expect(why).toContain("Fuzzy");
    expect(why.indexOf("Keyword")).toBeLessThan(why.indexOf("Fuzzy"));
  });

  it("does not double-count an exact hit as both keyword and fuzzy", () => {
    const sources: TextSource[] = [
      { field: "title", text: "Acharya Prashant Exposed", timestampMs: null },
    ];
    const keyword = runKeywordStage({ keywords: "acharya AND prashant", sources });
    const fuzzy = runFuzzyStage({ terms: ["acharya", "prashant"], sources });

    expect(fuzzy.occurrences).toHaveLength(0);
    const signals = buildSignals({ keyword, fuzzy, termCount: 2, llm: null });
    expect(signals.map((s) => s.type)).toEqual(["keyword"]);
    // A single exact title hit scores 0.5, not 0.675.
    expect(scoreMatch({ signals, category: "defamation" }).confidence).toBeCloseTo(0.5, 5);
  });

  it("emits no keyword signal when the expression did not pass", () => {
    const keyword = runKeywordStage({
      keywords: "acharya AND prashant AND NOT fan",
      sources: [{ field: "title", text: "acharya prashant fan club", timestampMs: null }],
    });
    const fuzzy = runFuzzyStage({ terms: [], sources: [] });
    const signals = buildSignals({ keyword, fuzzy, termCount: 2 });
    expect(signals).toHaveLength(0);
    expect(buildWhyMatched([])).toBe("No signals fired.");
  });
});

// ---------------------------------------------------------------------------
// Stage 10 — LLM classification is a signal, never a verdict
// ---------------------------------------------------------------------------

function makeClassification(
  overrides: Partial<StructuredClassificationOutput> = {},
): ClassificationResult {
  return {
    provider: "sarvam",
    modelName: "sarvam-105b-conversations",
    promptVersion: "v1.6",
    rawOutput: {},
    output: {
      isAboutTarget: true,
      identityConfidence: 0.9,
      identitySignals: [],
      category: "PERSONAL_ATTACK",
      categoryConfidence: 0.8,
      targetStance: "ADVERSARIAL",
      summary: "Targeted abuse.",
      reasoning: "Calls the target a fraud.",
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

describe("stage 10: buildLlmSignal", () => {
  it("contributes a scored signal for an adverse, about-target finding", () => {
    const classification = makeClassification();
    const strength = llmSignalStrength({
      classification,
      hasTranscript: true,
      hasFrames: false,
    });
    expect(strength).toBeCloseTo(0.72, 5); // 0.9 · 0.8

    const signal = buildLlmSignal({ classification, hasTranscript: true, hasFrames: false });
    expect(signal).not.toBeNull();
    expect(signal).toMatchObject({ type: "llm", strength: 0.72 });
    expect(signal!.detail.category).toBe("PERSONAL_ATTACK");
    expect(signal!.detail.provider).toBe("sarvam");
  });

  it("contributes nothing when the content is not about the target", () => {
    const classification = makeClassification({ isAboutTarget: false });
    expect(
      llmSignalStrength({ classification, hasTranscript: true, hasFrames: true }),
    ).toBe(0);
    expect(
      buildLlmSignal({ classification, hasTranscript: true, hasFrames: true }),
    ).toBeNull();
  });

  it("contributes nothing for a non-adverse category", () => {
    const classification = makeClassification({ category: "POSITIVE", targetStance: "SUPPORTIVE" });
    expect(
      llmSignalStrength({ classification, hasTranscript: true, hasFrames: true }),
    ).toBe(0);
  });

  it("suppresses an adverse label resting on metadata alone (low-evidence gate)", () => {
    const classification = makeClassification();
    expect(
      llmSignalStrength({ classification, hasTranscript: false, hasFrames: false }),
    ).toBe(0);
    expect(
      buildLlmSignal({ classification, hasTranscript: false, hasFrames: false }),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Service helper — building the text channels
// ---------------------------------------------------------------------------

describe("buildTextSources", () => {
  it("includes metadata, transcript segments (with timestamps), and OCR", () => {
    const sources = buildTextSources({
      title: "Title",
      description: "Desc",
      transcriptText: "full transcript that should be ignored when segments exist",
      transcriptSegments: [
        { startMs: 1000, endMs: 2000, text: "hello world", confidence: 0.9 },
        { startMs: 3000, endMs: 4000, text: "   ", confidence: 0.5 },
      ],
      ocrEntries: [
        { timestampMs: 500, text: "ON SCREEN" },
        { timestampMs: 600, text: "   " },
      ],
    });

    expect(sources.map((s) => s.field)).toEqual([
      "title",
      "description",
      "transcript",
      "ocr",
    ]);
    expect(sources[2]).toMatchObject({ text: "hello world", timestampMs: 1000 });
    expect(sources[3]).toMatchObject({ text: "ON SCREEN", timestampMs: 500 });
  });

  it("falls back to the full transcript text when there are no segments", () => {
    const sources = buildTextSources({
      title: "",
      description: "",
      transcriptText: "spoken words",
      transcriptSegments: [],
      ocrEntries: [],
    });
    const transcript = sources.find((s) => s.field === "transcript");
    expect(transcript).toMatchObject({ text: "spoken words", timestampMs: null });
  });
});
