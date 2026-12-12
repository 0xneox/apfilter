/**
 * Detection & confidence — shared types (Sprint 4).
 *
 * Detection runs as a chain of independent signal checks; each firing signal is
 * stored with its evidence and the confidence score combines them:
 *
 *   confidence = 1 - Π (1 - wᵢ · sᵢ)
 *
 * Each signal i has a strength s (0..1) and a per-category weight w (0..1).
 */

export const SIGNAL_TYPES = ["keyword", "fuzzy", "transcript", "ocr", "llm"] as const;
export type DetectionSignalType = (typeof SIGNAL_TYPES)[number];

/** The text a signal can fire on (stages 1–5 run over each of these). */
export const TEXT_FIELDS = ["title", "description", "transcript", "ocr"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

export interface TextSource {
  field: TextField;
  /** Raw text. May mix scripts; normalised/transliterated inside the stages. */
  text: string;
  /** For transcript/OCR sources: where in the media the text appears. */
  timestampMs?: number | null;
}

/** One detection check that fired, before scoring. */
export interface DetectionSignal {
  type: DetectionSignalType;
  /** Strength s of this signal in 0..1. */
  strength: number;
  /** Free-form evidence: matched span, timestamp, reason, matched terms. */
  detail: DetectionSignalDetail;
}

export interface DetectionSignalDetail {
  /** Matched term/phrase as found (normalised). */
  matchedText?: string;
  /** Span in the normalised text the match was located at. */
  matchedSpan?: { start: number; end: number };
  /** Which text field the match came from. */
  field?: TextField;
  /** For transcript/OCR matches: media timestamp in ms. */
  timestampMs?: number | null;
  /** Short human explanation ("why it matched"). */
  reason?: string;
  /** Every distinct term that contributed (keyword/fuzzy signals). */
  matchedTerms?: string[];
  /** Extra structured data (e.g. LLM category/stance). */
  [key: string]: unknown;
}

/** A signal after scoring: its weight and its share of the combined confidence. */
export interface ScoredSignal extends DetectionSignal {
  weight: number;
  /** wᵢ · sᵢ — this signal's individual contribution to the union. */
  contribution: number;
}

export interface ConfidenceBreakdown {
  /** 1 - Π (1 - wᵢ·sᵢ), clamped to 0..1. */
  confidence: number;
  signals: ScoredSignal[];
}

/**
 * Per-category signal weights (calibrated against reviewer decisions after
 * launch). Values are starting points; the PRD calls for tuning per category.
 */
const DEFAULT_WEIGHTS: Record<DetectionSignalType, number> = {
  keyword: 0.5,
  fuzzy: 0.35,
  transcript: 0.6,
  ocr: 0.55,
  llm: 0.7,
};

const CATEGORY_WEIGHTS: Record<string, Partial<Record<DetectionSignalType, number>>> = {
  defamation: { keyword: 0.5, fuzzy: 0.35, transcript: 0.6, ocr: 0.55, llm: 0.7 },
  piracy: { keyword: 0.4, fuzzy: 0.35, transcript: 0.4, ocr: 0.4, llm: 0.5 },
  impersonation: { keyword: 0.35, fuzzy: 0.5, transcript: 0.3, ocr: 0.4, llm: 0.6 },
};

/** Resolve the weight table for a search category, falling back to defaults. */
export function weightsForCategory(
  category: string | null | undefined,
): Record<DetectionSignalType, number> {
  const overrides = category ? CATEGORY_WEIGHTS[category] : undefined;
  return { ...DEFAULT_WEIGHTS, ...(overrides ?? {}) };
}
