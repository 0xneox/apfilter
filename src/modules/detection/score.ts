/**
 * Detection scoring (Sprint 4) — turns the checks that fired into persisted
 * signals, a confidence breakdown, and the one-line "why it matched" (PRD).
 *
 * Cheap stages 3/4 run per text field, so each field that matched becomes its
 * own signal (a "reason"): a name in the title, a phrase in the transcript, a
 * handle in on-screen text. Stages 6/7 are the transcript and on-screen channels
 * of the same matchers, so a match in those fields is typed `transcript`/`ocr`
 * rather than `keyword`/`fuzzy`. The LLM stage contributes one `llm` signal.
 *
 * The combined confidence follows the PRD formula
 *   confidence = 1 − ∏ (1 − wᵢ · sᵢ)
 * via buildConfidenceBreakdown, weighted per category.
 */

import { buildConfidenceBreakdown, roundTo3 } from "@/modules/detection/confidence";
import { fuzzyStrength, type FuzzyStageResult } from "@/modules/detection/fuzzy";
import type { KeywordStageResult } from "@/modules/detection/keyword";
import {
  weightsForCategory,
  type ConfidenceBreakdown,
  type DetectionSignal,
  type DetectionSignalType,
  type ScoredSignal,
  type TextField,
} from "@/modules/detection/types";

/** Signal type for a stage result found in a given text channel. */
export function signalTypeForField(
  field: TextField,
  stage: "keyword" | "fuzzy",
): DetectionSignalType {
  if (field === "transcript") return "transcript";
  if (field === "ocr") return "ocr";
  return stage;
}

function groupByField<T extends { field: TextField }>(items: T[]): Map<TextField, T[]> {
  const byField = new Map<TextField, T[]>();
  for (const item of items) {
    const bucket = byField.get(item.field) ?? [];
    bucket.push(item);
    byField.set(item.field, bucket);
  }
  return byField;
}

/** One keyword signal per field that matched, strength = share of terms hit. */
function keywordSignals(result: KeywordStageResult, termCount: number): DetectionSignal[] {
  // The boolean expression is the gate: an unsatisfied expression fires nothing.
  if (!result.passes || termCount <= 0) return [];

  const signals: DetectionSignal[] = [];
  for (const [field, occurrences] of groupByField(result.occurrences)) {
    const lead = occurrences[0]!;
    const terms = [...new Set(occurrences.map((o) => o.term))];
    signals.push({
      type: signalTypeForField(field, "keyword"),
      strength: roundTo3(terms.length / termCount),
      detail: {
        field,
        matchedText: lead.matchedText,
        matchedSpan: lead.span,
        timestampMs: lead.timestampMs,
        matchedTerms: terms,
        reason: `Matched ${terms.length}/${termCount} keyword term(s) in ${field}: ${terms.join(", ")}`,
      },
    });
  }
  return signals;
}

/** One fuzzy signal per field that matched, strength = the strongest hit. */
function fuzzySignals(result: FuzzyStageResult): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  for (const [field, occurrences] of groupByField(result.occurrences)) {
    const best = occurrences.reduce((a, b) => (fuzzyStrength(b) > fuzzyStrength(a) ? b : a));
    const terms = [...new Set(occurrences.map((o) => o.term))];
    signals.push({
      type: signalTypeForField(field, "fuzzy"),
      strength: roundTo3(fuzzyStrength(best)),
      detail: {
        field,
        matchedText: best.word,
        matchedSpan: best.span,
        timestampMs: best.timestampMs,
        matchedTerms: terms,
        similarity: best.similarity,
        distance: best.distance,
        phonetic: best.phonetic,
        reason: `Fuzzy match "${best.term}" ≈ "${best.word}" in ${field} (${
          best.phonetic ? "phonetic" : `similarity ${best.similarity}`
        })`,
      },
    });
  }
  return signals;
}

export interface BuildSignalsInput {
  keyword: KeywordStageResult;
  fuzzy: FuzzyStageResult;
  /** Distinct terms in the search's boolean expression. */
  termCount: number;
  /** Stage-10 signal, when the model contributed. */
  llm?: DetectionSignal | null;
}

/** Assemble every fired signal for a candidate (keyword + fuzzy + LLM). */
export function buildSignals(input: BuildSignalsInput): DetectionSignal[] {
  return [
    ...keywordSignals(input.keyword, input.termCount),
    ...fuzzySignals(input.fuzzy),
    ...(input.llm ? [input.llm] : []),
  ];
}

/** Score signals against the category weight table and combine them. */
export function scoreMatch(input: {
  signals: DetectionSignal[];
  category: string | null | undefined;
}): ConfidenceBreakdown {
  return buildConfidenceBreakdown(input.signals, weightsForCategory(input.category));
}

const SIGNAL_LABELS: Record<DetectionSignalType, string> = {
  keyword: "Keyword",
  fuzzy: "Fuzzy",
  transcript: "Transcript",
  ocr: "On-screen text",
  llm: "LLM",
};

function describeSignal(signal: ScoredSignal): string {
  const label = SIGNAL_LABELS[signal.type];
  if (signal.type === "llm") {
    return `${label}: ${signal.detail.reason ?? "adverse classification"} (strength ${signal.strength.toFixed(2)})`;
  }
  const terms =
    signal.detail.matchedTerms?.join(", ") ?? signal.detail.matchedText ?? "";
  const field = signal.detail.field ? ` in ${signal.detail.field}` : "";
  return `${label} "${terms}"${field} (strength ${signal.strength.toFixed(2)})`;
}

/**
 * One-line human explanation from the strongest signals, so the review queue
 * can show "why it matched" without loading the whole breakdown.
 */
export function buildWhyMatched(signals: ScoredSignal[], limit = 3): string {
  if (signals.length === 0) return "No signals fired.";
  return [...signals]
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, Math.max(1, limit))
    .map(describeSignal)
    .join("; ");
}
