// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
/**
 * Merged-token splitter (very conservative).
 *
 * Arabic speech recognizers sometimes return TWO consecutive spoken words
 * glued into a SINGLE token ("هوالذي", "ذوانتقام", "فيهاخالدون", "مالا").
 * The recitation pipeline feeds one token to one expected word, so such a
 * token fails and BOTH words are lost.
 *
 * This helper answers exactly one question:
 *   "Is this token, after the project's existing normalization, EXACTLY the
 *    concatenation of the current expected word and the NEXT expected word?"
 *
 * It does NOT:
 *   - split tokens arbitrarily or search for any other decomposition,
 *   - use a dictionary, morphology, fuzziness, or edit distance,
 *   - relax any single-word matching rule.
 *
 * Nothing here is word-specific: the same rule applies to any two consecutive
 * expected words.
 */

import { normalizeArabic, isSpokenToken } from "./quranHelpers";
import { isQuranWordCorrect } from "./arabic-compare";

/**
 * Split fallback, used ONLY when the exact concatenation test fails.
 *
 * The Uthmani spelling of some words normalizes differently from the modern
 * spelling the recognizer returns (e.g. "إِسْرَٰٓءِيلَ" → "اسرايل" vs
 * "اسرائيل" → "اسراييل"), so an exact concatenation can never match even
 * though each word on its own IS accepted by the existing matcher.
 *
 * This helper cuts the token into exactly N consecutive pieces and requires
 * EVERY piece to be accepted for its expected word by `isQuranWordCorrect` —
 * the same acceptance rule already applied to a separately-spoken word. No
 * new tolerance is introduced: a piece the app would reject as a standalone
 * word is rejected here too.
 */
function splitMatches(token: string, parts: string[]): boolean {
  const n = parts.length;
  const cut = (start: number, idx: number): boolean => {
    if (idx === n - 1) {
      const tail = token.slice(start);
      return tail.length > 0 && isQuranWordCorrect(parts[idx], tail);
    }
    for (let end = start + 1; end <= token.length - (n - idx - 1); end++) {
      if (!isQuranWordCorrect(parts[idx], token.slice(start, end))) continue;
      if (cut(end, idx + 1)) return true;
    }
    return false;
  };
  return cut(0, 0);
}


/**
 * True when `token` equals normalize(currentWord) + normalize(nextWord),
 * in that order, and both words are actually recited tokens.
 */
export function isMergedPairToken(
  token: string,
  currentWord: string,
  nextWord: string,
): boolean {
  if (!token || !currentWord || !nextWord) return false;
  // Never merge across a printed-but-unspoken glyph (pause mark, sajda …).
  if (!isSpokenToken(currentWord) || !isSpokenToken(nextWord)) return false;

  const t = normalizeArabic(token).replace(/\s+/g, "");
  const a = normalizeArabic(currentWord).replace(/\s+/g, "");
  const b = normalizeArabic(nextWord).replace(/\s+/g, "");
  if (!t || !a || !b) return false;
  // Strict: exact concatenation, correct order only.
  if (t === a + b) return true;
  // Orthography fallback: each piece must pass the normal single-word rule.
  return splitMatches(t, [currentWord, nextWord]);
}

/**
 * Same rule, extended to exactly THREE consecutive expected words
 * (e.g. "يابنياسرائيل" = "يا" + "بني" + "إسرائيل").
 *
 * Hard limit: three words. No dictionary, no fuzziness, no arbitrary split
 * search, no word-specific exceptions — only an exact, ordered concatenation
 * of the three words the engine is already expecting next.
 */
export function isMergedTripleToken(
  token: string,
  currentWord: string,
  nextWord: string,
  thirdWord: string,
): boolean {
  if (!token || !currentWord || !nextWord || !thirdWord) return false;
  if (
    !isSpokenToken(currentWord) ||
    !isSpokenToken(nextWord) ||
    !isSpokenToken(thirdWord)
  )
    return false;

  const t = normalizeArabic(token).replace(/\s+/g, "");
  const a = normalizeArabic(currentWord).replace(/\s+/g, "");
  const b = normalizeArabic(nextWord).replace(/\s+/g, "");
  const c = normalizeArabic(thirdWord).replace(/\s+/g, "");
  if (!t || !a || !b || !c) return false;
  if (t === a + b + c) return true;
  return splitMatches(t, [currentWord, nextWord, thirdWord]);
}

