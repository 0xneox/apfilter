/**
 * Automatic keyword variant generation (SC-3).
 *
 * For each keyword or phrase we suggest Devanagari, Hinglish spellings, common
 * misspellings, spacing and hashtag forms. Suggestions are always reviewed and
 * edited by the user before saving, so generation is best-effort and
 * deterministic (never random) — the same keyword always yields the same set.
 */

export interface VariantOptions {
  /** Cap on returned variants, excluding the original keyword. */
  maxVariants?: number;
  /** Include Devanagari ⇄ Hinglish transliteration variants. Default true. */
  transliterate?: boolean;
}

const DEFAULT_MAX_VARIANTS = 25;
const DEVANAGARI = /[\u0900-\u097F]/;

// Longest-match-first; a trailing inherent vowel 'a' is dropped after a
// consonant, giving a readable (approximate) Devanagari suggestion.
const DEV_CONSONANTS: ReadonlyArray<readonly [string, string]> = [
  ["ksh", "क्ष"],
  ["chh", "छ"],
  ["kh", "ख"],
  ["gh", "घ"],
  ["ch", "च"],
  ["jh", "झ"],
  ["th", "थ"],
  ["dh", "ध"],
  ["ph", "फ"],
  ["bh", "भ"],
  ["sh", "श"],
  ["ss", "ष"],
  ["k", "क"],
  ["g", "ग"],
  ["j", "ज"],
  ["t", "त"],
  ["d", "द"],
  ["n", "न"],
  ["p", "प"],
  ["b", "ब"],
  ["m", "म"],
  ["y", "य"],
  ["r", "र"],
  ["l", "ल"],
  ["v", "व"],
  ["w", "व"],
  ["s", "स"],
  ["h", "ह"],
  ["z", "ज़"],
  ["f", "फ़"],
  ["q", "क़"],
];

// independent form, matra (vowel sign applied after a consonant)
const DEV_VOWELS: ReadonlyArray<readonly [string, readonly [string, string]]> = [
  ["aa", ["आ", "ा"]],
  ["ai", ["ऐ", "ै"]],
  ["au", ["औ", "ौ"]],
  ["ee", ["ई", "ी"]],
  ["oo", ["ऊ", "ू"]],
  ["a", ["अ", ""]],
  ["i", ["इ", "ि"]],
  ["u", ["उ", "ु"]],
  ["e", ["ए", "े"]],
  ["o", ["ओ", "ो"]],
];

const DEV_REVERSE: ReadonlyArray<readonly [string, string]> = [
  ["आ", "aa"],
  ["ऐ", "ai"],
  ["औ", "au"],
  ["ई", "ee"],
  ["ऊ", "oo"],
  ["अ", "a"],
  ["इ", "i"],
  ["उ", "u"],
  ["ए", "e"],
  ["ओ", "o"],
  ["ा", "a"],
  ["ै", "ai"],
  ["ौ", "au"],
  ["ी", "i"],
  ["ू", "u"],
  ["ि", "i"],
  ["ु", "u"],
  ["े", "e"],
  ["ो", "o"],
  ["क्ष", "ksh"],
  ["छ", "chh"],
  ["ख", "kh"],
  ["घ", "gh"],
  ["च", "ch"],
  ["झ", "jh"],
  ["थ", "th"],
  ["ध", "dh"],
  ["फ", "ph"],
  ["भ", "bh"],
  ["श", "sh"],
  ["ष", "sh"],
  ["क", "k"],
  ["ग", "g"],
  ["ज", "j"],
  ["त", "t"],
  ["द", "d"],
  ["न", "n"],
  ["प", "p"],
  ["ब", "b"],
  ["म", "m"],
  ["य", "y"],
  ["र", "r"],
  ["ल", "l"],
  ["व", "v"],
  ["स", "s"],
  ["ह", "h"],
  ["ज़", "z"],
  ["फ़", "f"],
  ["क़", "q"],
];

function matchLongest(
  source: string,
  index: number,
  table: ReadonlyArray<readonly [string, unknown]>,
): readonly [string, unknown] | null {
  for (const entry of table) {
    if (source.startsWith(entry[0], index)) return entry;
  }
  return null;
}

/** Best-effort Latin/Hinglish → Devanagari transliteration. */
export function toDevanagari(latin: string): string {
  const source = latin.toLowerCase().replace(/[^a-z]/g, "");
  let out = "";
  let i = 0;

  while (i < source.length) {
    const consonant = matchLongest(source, i, DEV_CONSONANTS) as
      | readonly [string, string]
      | null;
    if (consonant) {
      i += consonant[0].length;
      const vowel = matchLongest(source, i, DEV_VOWELS) as
        | readonly [string, readonly [string, string]]
        | null;
      if (vowel) {
        out += consonant[1] + vowel[1][1];
        i += vowel[0].length;
      } else {
        out += consonant[1];
      }
      continue;
    }
    const vowel = matchLongest(source, i, DEV_VOWELS) as
      | readonly [string, readonly [string, string]]
      | null;
    if (vowel) {
      out += vowel[1][0];
      i += vowel[0].length;
      continue;
    }
    i += 1;
  }

  return out;
}

/** Best-effort Devanagari → Latin transliteration. */
export function toHinglish(devanagari: string): string {
  let out = "";
  for (const ch of devanagari) {
    const entry = DEV_REVERSE.find(([dev]) => dev === ch);
    out += entry ? entry[1] : /[a-z0-9]/i.test(ch) ? ch : "";
  }
  return out;
}

/** Single-rule spelling alternatives commonly seen in Hinglish. */
export function hinglishSpellingVariants(term: string): string[] {
  const replacements: ReadonlyArray<readonly [string, string]> = [
    ["ee", "i"],
    ["oo", "u"],
    ["aa", "a"],
    ["ai", "e"],
    ["sh", "s"],
    ["ph", "f"],
    ["v", "w"],
    ["w", "v"],
    ["z", "j"],
    ["th", "t"],
  ];
  const variants = new Set<string>();
  for (const [from, to] of replacements) {
    if (term.includes(from)) variants.add(term.split(from).join(to));
  }
  return [...variants];
}

/** Common typo patterns: doubled letters collapsed and doubled consonants. */
export function misspellingVariants(term: string): string[] {
  const variants = new Set<string>();
  const collapsed = term.replace(/(.)\1+/g, "$1");
  if (collapsed !== term) variants.add(collapsed);

  // Double the middle consonant cluster of a longer word.
  const mid = Math.floor(term.length / 2);
  if (term.length >= 4) {
    variants.add(term.slice(0, mid) + term[mid] + term.slice(mid));
  }
  return [...variants];
}

/** Joined forms of a multi-word phrase ("a b" → "ab", "a_b"). */
export function spacingVariants(phrase: string): string[] {
  if (!phrase.includes(" ")) return [];
  const parts = phrase.split(/\s+/).filter(Boolean);
  return [parts.join(""), parts.join("_")];
}

/** Hashtag forms ("a b" → "#ab", "#a_b"). */
export function hashtagVariants(term: string): string[] {
  const compact = term.replace(/\s+/g, "");
  const underscored = term.trim().split(/\s+/).filter(Boolean).join("_");
  const out = [`#${compact}`];
  if (underscored !== compact) out.push(`#${underscored}`);
  return out;
}

/**
 * Generate the reviewed-before-save suggestions for a single keyword. The
 * original keyword is never returned as a variant; the result is de-duplicated
 * (case-insensitively) and capped.
 */
export function generateVariants(keyword: string, options: VariantOptions = {}): string[] {
  const original = keyword.trim();
  if (!original) return [];

  const maxVariants = options.maxVariants ?? DEFAULT_MAX_VARIANTS;
  const lower = original.toLowerCase();
  const candidates: string[] = [];

  if (options.transliterate !== false) {
    if (DEVANAGARI.test(original)) {
      candidates.push(toHinglish(original));
    } else {
      candidates.push(toDevanagari(original));
    }
  }

  candidates.push(...hinglishSpellingVariants(lower));
  candidates.push(...misspellingVariants(lower));
  candidates.push(...spacingVariants(lower));
  candidates.push(...hashtagVariants(lower));

  const seen = new Set<string>([lower]);
  const result: string[] = [];
  for (const candidate of candidates) {
    const value = candidate.trim();
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    result.push(value);
    if (result.length >= maxVariants) break;
  }
  return result;
}
