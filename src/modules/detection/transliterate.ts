/**
 * Detection stage 2 — Transliterate (PRD).
 *
 * Maps Devanagari to Roman so one keyword list covers both scripts: a Hinglish
 * keyword ("acharya prashant") matches Devanagari content, and vice versa.
 *
 * The reverse direction (Latin → Devanagari, for matching a Devanagari keyword
 * against Hinglish content) reuses the reviewed transliteration from the search
 * variant generator, so both stay consistent.
 */

import { toDevanagari } from "@/modules/search/variants";

const DEVANAGARI = /[\u0900-\u097F]/;

const VIRAMA = "्";
const ANUSVARA = new Set(["ं", "ँ"]);

// Longest sequences first so "क्ष" wins over "क". Each consonant yields its
// bare Latin form; the inherent vowel is added by the iterator below.
const CONSONANTS: ReadonlyArray<readonly [string, string]> = [
  ["क्ष", "ksh"],
  ["ज्ञ", "gy"],
  ["श्र", "shr"],
  ["छ", "chh"],
  ["ख", "kh"],
  ["घ", "gh"],
  ["च", "ch"],
  ["झ", "jh"],
  ["ट", "t"],
  ["ठ", "th"],
  ["ड", "d"],
  ["ढ", "dh"],
  ["ण", "n"],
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

const INDEPENDENT_VOWELS: ReadonlyArray<readonly [string, string]> = [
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
];

// Dependent vowel signs (matras) replace a consonant's inherent "a".
const MATRAS: ReadonlyArray<readonly [string, string]> = [
  ["ा", "a"],
  ["ै", "ai"],
  ["ौ", "au"],
  ["ी", "i"],
  ["ू", "u"],
  ["ि", "i"],
  ["ु", "u"],
  ["े", "e"],
  ["ो", "o"],
];

function matchAt(
  text: string,
  index: number,
  table: ReadonlyArray<readonly [string, string]>,
): readonly [string, string] | null {
  for (const entry of table) {
    if (text.startsWith(entry[0], index)) return entry;
  }
  return null;
}

/**
 * Transliterate Devanagari runs to Latin, preserving spaces and punctuation.
 * A consonant carries an inherent "a" unless a virama silences it ("प्रशान्त"
 * -> "prashanta") or a vowel sign supplies the vowel ("शि" -> "shi").
 */
export function transliterateToLatin(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const consonant = matchAt(text, i, CONSONANTS);
    if (consonant) {
      i += consonant[0].length;
      const following = text[i];
      if (following === VIRAMA) {
        // Halant: no inherent vowel, and it carries no sound of its own.
        out += consonant[1];
        i += 1;
        continue;
      }
      if (following && matchAt(text, i, MATRAS)) {
        // The vowel sign contributes the vowel on the next iteration.
        out += consonant[1];
        continue;
      }
      out += consonant[1] + "a";
      continue;
    }

    const vowel = matchAt(text, i, INDEPENDENT_VOWELS);
    if (vowel) {
      out += vowel[1];
      i += vowel[0].length;
      continue;
    }

    const matra = matchAt(text, i, MATRAS);
    if (matra) {
      out += matra[1];
      i += matra[0].length;
      continue;
    }

    if (text[i] === VIRAMA) {
      i += 1;
      continue;
    }
    if (ANUSVARA.has(text[i]!)) {
      out += "n";
      i += 1;
      continue;
    }

    out += text[i];
    i += 1;
  }
  return out;
}

export function containsDevanagari(text: string): boolean {
  return DEVANAGARI.test(text);
}

/** Transliterate Latin to Devanagari (reused from the search variant builder). */
export function transliterateToDevanagari(latin: string): string {
  return toDevanagari(latin);
}
