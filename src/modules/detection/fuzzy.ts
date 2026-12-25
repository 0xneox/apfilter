/**
 * Detection stage 4 — Fuzzy match (PRD).
 *
 * Edit distance and phonetic matching on variants ("acharya", "aacharya",
 * "acharyaa"). Short names use a stricter threshold so common 3–4 letter words
 * do not fuzzily collide with an unrelated term.
 */

import { normalizeText } from "@/modules/detection/normalize";
import {
  containsDevanagari,
  transliterateToLatin,
} from "@/modules/detection/transliterate";
import { roundTo3 } from "@/modules/detection/confidence";
import type { TextField, TextSource } from "@/modules/detection/types";

export interface FuzzyOccurrence {
  /** The expression term this fuzzy hit belongs to. */
  term: string;
  /** The corpus word that matched. */
  word: string;
  field: TextField;
  span: { start: number; end: number };
  distance: number;
  similarity: number;
  phonetic: boolean;
  timestampMs: number | null;
}

export interface FuzzyStageResult {
  strength: number;
  occurrences: FuzzyOccurrence[];
  matchedTerms: string[];
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const curr = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[b.length]!;
}

const PHONETIC_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/ph/g, "f"],
  [/gh/g, "g"],
  [/kh/g, "k"],
  [/chh/g, "c"],
  [/ch/g, "c"],
  [/sh/g, "s"],
  [/th/g, "t"],
  [/dh/g, "d"],
  [/bh/g, "b"],
  [/jh/g, "j"],
  [/v/g, "w"],
  [/z/g, "j"],
];

/** A rough phonetic key so "acharya"/"aacharya"/"acharyaa" collapse together. */
export function phoneticKey(word: string): string {
  const latin = containsDevanagari(word) ? transliterateToLatin(word) : word;
  let key = latin.toLowerCase().replace(/[^a-z]/g, "");
  for (const [pattern, replacement] of PHONETIC_RULES) {
    key = key.replace(pattern, replacement);
  }
  return key.replace(/(.)\1+/g, "$1");
}

/** Max edit distance allowed for a word of the given length (stricter if short). */
export function maxFuzzyDistance(length: number): number {
  if (length <= 4) return 0;
  if (length <= 7) return 1;
  if (length <= 11) return 2;
  return 3;
}

/**
 * Signal strength of a fired fuzzy occurrence. Single source of truth so the
 * per-field scoring in the signal builder matches the stage's own strength:
 * a phonetic hit is strong (0.8); an edit-distance hit floors at 0.5.
 */
export function fuzzyStrength(
  occurrence: Pick<FuzzyOccurrence, "phonetic" | "similarity">,
): number {
  return occurrence.phonetic ? 0.8 : Math.max(occurrence.similarity, 0.5);
}

interface SpanWord {
  word: string;
  start: number;
  end: number;
}

function tokenizeWithSpans(text: string): SpanWord[] {
  const words: SpanWord[] = [];
  for (const match of text.matchAll(/\p{L}+/gu)) {
    const start = match.index ?? 0;
    words.push({ word: match[0], start, end: start + match[0].length });
  }
  return words;
}

function candidateWords(term: string): string[] {
  return normalizeText(term)
    .split(" ")
    .map((w) => w.replace(/[^\p{L}]/gu, ""))
    .filter((w) => w.length >= 4);
}

/**
 * Run stage 4 over every source. For each expression term we take its distinct
 * words, then compare them against the corpus words by edit distance or
 * phonetic key. The signal strength is the strongest single match found.
 */
export function runFuzzyStage(input: {
  terms: string[];
  variants?: Record<string, string[]> | null;
  sources: TextSource[];
}): FuzzyStageResult {
  const normalizedSources = input.sources.map((source) => {
    const original = normalizeText(source.text);
    return {
      source,
      original,
      latin: normalizeText(transliterateToLatin(original)),
    };
  });

  const occurrences: FuzzyOccurrence[] = [];
  const matchedTerms = new Set<string>();
  let best = 0;

  for (const term of input.terms) {
    const candidates = [term, ...(input.variants?.[term] ?? [])];
    const words = [...new Set(candidates.flatMap(candidateWords))];

    for (const candidate of words) {
      const candidateLatin = containsDevanagari(candidate)
        ? transliterateToLatin(candidate)
        : candidate;
      const key = phoneticKey(candidate);
      const maxDist = maxFuzzyDistance(candidateLatin.length);

      for (const ns of normalizedSources) {
        const haystack = ns.latin;
        const latinWords = tokenizeWithSpans(haystack);
        for (const token of latinWords) {
          const distance = levenshtein(candidateLatin, token.word);
          const tokenKey = phoneticKey(token.word);
          const phonetic = key.length >= 2 && tokenKey.length >= 2 && key === tokenKey;
          const withinDistance =
            distance > 0 && maxDist > 0 && distance <= maxDist;
          const withinPhonetic = phonetic && distance > 0 && candidateLatin.length >= 4;
          if (!withinDistance && !withinPhonetic) continue;

          const similarity =
            candidateLatin.length > 0
              ? 1 - distance / Math.max(candidateLatin.length, token.word.length)
              : 0;
          const roundedSimilarity = roundTo3(similarity);
          const phoneticHit = phonetic && !withinDistance;
          const strength = fuzzyStrength({
            phonetic: phoneticHit,
            similarity: roundedSimilarity,
          });
          occurrences.push({
            term,
            word: token.word,
            field: ns.source.field,
            span: { start: token.start, end: token.end },
            distance,
            similarity: roundedSimilarity,
            phonetic: phoneticHit,
            timestampMs: ns.source.timestampMs ?? null,
          });
          matchedTerms.add(term);
          best = Math.max(best, strength);
        }
      }
    }
  }

  return { strength: roundTo3(best), occurrences, matchedTerms: [...matchedTerms] };
}
