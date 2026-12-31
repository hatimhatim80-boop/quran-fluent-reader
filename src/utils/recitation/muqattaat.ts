// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
// Study Noor — Muqatta'at (الحروف المقطعة) alias table.
//
// Speech recognizers typically transcribe muqatta'at as their SPELLED-OUT
// letter names (e.g. "ألف لام ميم") whereas the printed Uthmani text is a
// single glyph cluster ("الم"). This module gives the strict matcher a
// pluggable way to accept the spelled-out sequence as a valid utterance of
// the printed word WITHOUT weakening any other matching rule and WITHOUT
// ever revealing more than the one currently-expected word.
//
// The matcher consults `getMuqattaatAlias(normalizedExpectedWord)` — if it
// returns a normalized string[], the matcher tries to consume THAT many
// consecutive spoken tokens for a single advance of `nextExpectedWordIndex`.
// If they don't line up, the matcher falls back to the classic strict rule.
//
// Keep this file the SOLE place where muqatta'at strings are enumerated.

import { normalizeArabic } from "./quranHelpers";

// Printed Uthmani → spelled-out letter names.
// Entries listed once; we normalize both keys and values below.
const RAW_MAP: Record<string, string> = {
  // 2-letter groups
  "طه": "طا ها",
  "يس": "يا سين",
  "حم": "حا ميم",
  "طس": "طا سين",
  // 3-letter groups
  "الم": "ألف لام ميم",
  "الر": "ألف لام را",
  "طسم": "طا سين ميم",
  // 4-letter groups
  "المر": "ألف لام ميم را",
  "المص": "ألف لام ميم صاد",
  // 5-letter groups
  "كهيعص": "كاف ها يا عين صاد",
  // Ha-Mim + Ayn Sin Qaf (Ash-Shura joins two clusters)
  "عسق": "عين سين قاف",
  // 1-letter groups (single glyph clusters)
  "ص": "صاد",
  "ق": "قاف",
  "ن": "نون",
};

// Precompute normalized lookup + all spelled-out tokens for contextualStrings.
const NORMALIZED_MAP = new Map<string, string[]>();
const CONTEXT_STRINGS_SET = new Set<string>();
for (const [k, v] of Object.entries(RAW_MAP)) {
  const nk = normalizeArabic(k);
  const parts = v
    .split(" ")
    .map((s) => normalizeArabic(s))
    .filter(Boolean);
  if (nk && parts.length > 0) {
    NORMALIZED_MAP.set(nk, parts);
    // Contextual strings help the recognizer prefer these names.
    CONTEXT_STRINGS_SET.add(v);
    parts.forEach((p) => CONTEXT_STRINGS_SET.add(p));
  }
}

/** Return the spelled-out alias (already normalized) for a normalized
 * expected word, or `null` if the word is not a muqatta'at cluster. */
export function getMuqattaatAlias(normalizedExpected: string): string[] | null {
  return NORMALIZED_MAP.get(normalizedExpected) ?? null;
}

// Fully-spelled letter names as teachers actually pronounce them. RAW_MAP uses
// the short forms ("را", "ها"); recognizers more often produce "راء", "هاء".
// Both spellings are offered as hints so the engine gets the variant it can
// match either way.
const FULL_LETTER_NAMES = [
  "ألف",
  "لام",
  "ميم",
  "راء",
  "صاد",
  "سين",
  "قاف",
  "نون",
  "كاف",
  "عين",
  "هاء",
  "ياء",
  "طاء",
  "حاء",
];
const FULL_PHRASES = [
  "ألف لام ميم",
  "ألف لام ميم صاد",
  "ألف لام راء",
  "ألف لام ميم راء",
  "كاف هاء ياء عين صاد",
  "طاء هاء",
  "طاء سين ميم",
  "طاء سين",
  "ياء سين",
  "حاء ميم",
  "عين سين قاف",
];

/** Contextual strings to bias the recognizer toward muqatta'at readings.
 * Includes both full spelled-out phrases AND individual letter names. */
export function muqattaatContextualStrings(): string[] {
  return Array.from(
    new Set([...FULL_PHRASES, ...CONTEXT_STRINGS_SET, ...FULL_LETTER_NAMES])
  );
}

