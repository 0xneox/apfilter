/**
 * Detection stage 1 — Normalise (PRD).
 *
 * Unicode NFKC, lower-case, strip zero-width characters and emoji, split
 * hashtags, collapse repeated letters. This fixes the Devanagari/Hinglish gap
 * at the root so every later stage compares like with like.
 *
 * Note: only runs of 3+ repeated letters are collapsed (e.g. "acharyaaa" →
 * "acharya"); single doubles ("acharyaa", "aacharya") are left for the fuzzy
 * stage, so normalisation never destroys ordinary spellings.
 */

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const EMOJI = /\p{Extended_Pictographic}/gu;
const REPEATED_LETTERS = /([\p{L}])\1{2,}/gu;
const CAMEL_BOUNDARY = /([\p{Ll}\d])([\p{Lu}])/gu;
const WHITESPACE = /\s+/g;

export function normalizeText(input: string): string {
  if (!input) return "";
  let text = input.normalize("NFKC");
  // Split camelCase hashtags before lower-casing loses the boundary.
  text = text.replace(CAMEL_BOUNDARY, "$1 $2");
  text = text
    .toLowerCase()
    .replace(ZERO_WIDTH, "")
    .replace(EMOJI, " ")
    // Hashtags: drop the '#' so "#acharyaprashant" matches the bare name.
    .replace(/#/g, " ")
    .replace(REPEATED_LETTERS, "$1")
    .replace(WHITESPACE, " ")
    .trim();
  return text;
}

/** Split normalised text into words (used by the fuzzy stage). */
export function tokenize(normalized: string): string[] {
  return normalized.split(" ").filter(Boolean);
}
