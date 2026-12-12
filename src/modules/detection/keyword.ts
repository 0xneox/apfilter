/**
 * Detection stage 3 — Keyword match (PRD).
 *
 * Exact, phrase and operator matching on normalised text, in both scripts.
 * The boolean expression from the Search config gates the candidate, approved
 * variants act as alternatives to each term, and the matched span is preserved
 * so the reviewer can see exactly what fired.
 */

import {
  collectTerms,
  parseBooleanQuery,
  type BooleanQueryNode,
} from "@/modules/search/boolean-query";
import { normalizeText } from "@/modules/detection/normalize";
import { containsDevanagari, transliterateToLatin } from "@/modules/detection/transliterate";
import { roundTo3 } from "@/modules/detection/confidence";
import type { TextField, TextSource } from "@/modules/detection/types";

export interface TermOccurrence {
  /** The expression term this occurrence belongs to. */
  term: string;
  /** The concrete string that matched (the term itself or one of its variants). */
  variant: string;
  field: TextField;
  /** Which comparable form of the field the span is relative to. */
  form: "original" | "latin";
  span: { start: number; end: number };
  matchedText: string;
  timestampMs: number | null;
}

export interface KeywordStageResult {
  passes: boolean;
  strength: number;
  occurrences: TermOccurrence[];
  matchedTerms: string[];
}

interface NormalizedSource {
  source: TextSource;
  original: string;
  latin: string;
}

function normalizeSource(source: TextSource): NormalizedSource {
  const original = normalizeText(source.text);
  return { source, original, latin: normalizeText(transliterateToLatin(original)) };
}

function findSpans(needle: string, haystack: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  if (!needle) return spans;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    spans.push({ start: at, end: at + needle.length });
    from = at + needle.length;
  }
  return spans;
}

/** Matchable forms for a term: script-preserving and Latin-transliterated. */
function termForms(term: string): string[] {
  const base = normalizeText(term);
  if (!base) return [];
  const forms = [base];
  if (containsDevanagari(base)) {
    const latin = normalizeText(transliterateToLatin(base));
    if (latin && latin !== base) forms.push(latin);
  }
  return forms;
}

function evaluateExpression(
  node: BooleanQueryNode,
  hasTerm: (term: string) => boolean,
): boolean {
  switch (node.type) {
    case "term":
      return hasTerm(node.value);
    case "not":
      return !evaluateExpression(node.child, hasTerm);
    case "and":
      return node.children.every((child) => evaluateExpression(child, hasTerm));
    case "or":
      return node.children.some((child) => evaluateExpression(child, hasTerm));
  }
}

/**
 * Run stage 3 across every text source. `variants` maps an expression term to
 * its approved variant strings (SC-3); each variant is an alternative way to
 * satisfy that term.
 */
export function runKeywordStage(input: {
  keywords: string;
  variants?: Record<string, string[]> | null;
  sources: TextSource[];
}): KeywordStageResult {
  const parsed = parseBooleanQuery(input.keywords ?? "");
  if (!parsed.ok || !parsed.ast) {
    return { passes: false, strength: 0, occurrences: [], matchedTerms: [] };
  }

  const terms = collectTerms(parsed.ast);
  const normalizedSources = input.sources.map(normalizeSource);
  const occurrences: TermOccurrence[] = [];
  const termHits = new Set<string>();

  for (const term of terms) {
    const candidates = [term, ...(input.variants?.[term] ?? [])];
    // Every comparable form of the term (scripted + Latin), de-duplicated.
    const needles = new Set<string>();
    for (const candidate of candidates) {
      for (const value of termForms(candidate)) needles.add(value);
    }

    for (const needle of needles) {
      for (const ns of normalizedSources) {
        // Search both projections of the field so a term in one script matches
        // content in the other ("prashant" ↔ "प्रशान्त"). A field that is
        // already Latin has both projections coincide, so search it once.
        const projections: ReadonlyArray<readonly [TermOccurrence["form"], string]> =
          ns.latin === ns.original
            ? [["original", ns.original]]
            : [
                ["original", ns.original],
                ["latin", ns.latin],
              ];
        for (const [form, haystack] of projections) {
          for (const span of findSpans(needle, haystack)) {
            occurrences.push({
              term,
              variant: needle,
              field: ns.source.field,
              form,
              span,
              matchedText: haystack.slice(span.start, span.end),
              timestampMs: ns.source.timestampMs ?? null,
            });
            termHits.add(term);
          }
        }
      }
    }
  }

  const passes = evaluateExpression(parsed.ast, (term) => termHits.has(term));
  const strength = terms.length > 0 ? roundTo3(termHits.size / terms.length) : 0;

  return {
    passes,
    strength: passes ? strength : 0,
    occurrences,
    matchedTerms: [...termHits],
  };
}
