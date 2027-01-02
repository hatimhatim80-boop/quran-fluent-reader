// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
import type { WordByWordEngine } from "./word-by-word-engine";
import { normalizeArabic } from "./quranHelpers";
import { matchConnected } from "./connectedSpeech";
import { isMergedPairToken, isMergedTripleToken } from "./merged-token-split";
import { isQuranWordCorrect } from "./arabic-compare";
import { matchesAssimilatedLamVariant, matchesFinalHamzaAlefVariant, matchesGeminateMimVariant, matchesRasmVariant } from "./orthography-variants";
import { MUQATTAAT_LETTER_NAMES, matchMuqattaat } from "./muqattaat-match";

export interface AlignWord {
  word: string;
  s: number;
  a: number;
}

export interface AlignDebugInfo {
  token: string;
  expected: string;
  expectedNorm: string;
  accepted: boolean;
  isFinal: boolean;
}

/**
 * Transcript cursor + muqatta'at carry for ONE recognizer session.
 * `feed()` is the body of the hook's "result" handler after its session /
 * active guards. Returns true when the caller should sync the engine view.
 */
export class RecitationTranscriptCursor {
  lastTranscript = "";
  consumedTokens = 0;
  muqCarry: string[] = [];

  reset(): void {
    this.lastTranscript = "";
    this.consumedTokens = 0;
    this.muqCarry = [];
  }

  feed(
    eng: WordByWordEngine,
    flat: AlignWord[],
    spokenIdx: number[],
    alternatives: { transcript?: string; confidence?: number }[],
    isFinalIn: boolean,
    onAlign?: (info: AlignDebugInfo) => void,
  ): boolean {
    const top = alternatives[0]?.transcript ?? "";
    if (!top) return false;

    const prev = this.lastTranscript;
    const newNorm = normalizeArabic(top).trim();
    const allTokens = newNorm.split(" ").filter(Boolean);
    let base = 0;
    if (prev && (newNorm === prev || newNorm.startsWith(prev + " "))) {
      base = Math.min(this.consumedTokens, allTokens.length);
    } else if (prev) {
      // Interim revision inside the same utterance: tokens that are still
      // identical at the same positions were already consumed — never feed
      // them again (position-based, not text-based).
      const prevToks = prev.split(" ");
      let common = 0;
      while (common < prevToks.length && common < allTokens.length && prevToks[common] === allTokens[common]) common++;
      base = Math.min(this.consumedTokens, common);
      this.consumedTokens = base;
    } else {
      this.consumedTokens = 0;
    }
    this.lastTranscript = newNorm;
    if (allTokens.length === 0) return false;

    const isFinal = !!isFinalIn;
    const altTokenLists: string[][] = alternatives
      .slice(1)
      .map((a) => normalizeArabic(a?.transcript ?? "").trim())
      .filter(Boolean)
      .map((t: string) => t.split(" ").filter(Boolean));

    const endOfResult = (consumedUpTo: number) => {
      if (isFinal) {
        this.lastTranscript = "";
        this.consumedTokens = 0;
      } else {
        this.consumedTokens = consumedUpTo;
      }
    };

    const consumed = this.align(eng, flat, spokenIdx, allTokens, base, altTokenLists, isFinal, onAlign);
    endOfResult(consumed);
    return true;
  }

  private align(
    eng: WordByWordEngine,
    flat: AlignWord[],
    spokenIdx: number[],
    allTokens: string[],
    base: number,
    altTokenLists: string[][],
    isFinal: boolean,
    onAlign?: (info: AlignDebugInfo) => void,
  ): number {
    let i = base;
    let guard = 0;
    while (i < allTokens.length && guard++ < allTokens.length) {
      const pos = eng.getState().pos;
      const absIdx = spokenIdx[pos];
      // Engine already finished: leave the remaining tokens UNCONSUMED so a
      // re-armed engine (next repetition / next ayah) can still use them.
      if (absIdx === undefined) return i;
      const expectedRaw = flat[absIdx]?.word ?? "";
      const expectedNorm = normalizeArabic(expectedRaw);

      // --- Muqatta'at path (current word only) ---
      if (MUQATTAAT_LETTER_NAMES[expectedNorm]) {
        const remaining = allTokens.slice(i);
        const carry = this.muqCarry;
        let res = matchMuqattaat(remaining, expectedNorm);
        // One-letter opening (صٓ قٓ نٓ) returned by the recognizer as the bare letter.
        if (res.status !== "matched" && expectedNorm.length === 1 && remaining[0] === expectedNorm) {
          res = { status: "matched", consumed: 1 };
        }
        let fromCarry = 0;
        if (res.status !== "matched" && carry.length > 0) {
          const withCarry = matchMuqattaat([...carry, ...remaining], expectedNorm);
          if (withCarry.status === "matched") {
            res = withCarry;
            fromCarry = carry.length;
          } else if (res.status === "fail" && withCarry.status === "partial") {
            res = withCarry;
          }
        }
        if (res.status === "fail" && altTokenLists.length > 0) {
          for (const alt of altTokenLists) {
            if (matchMuqattaat(alt, expectedNorm).status === "matched") {
              res = { status: "matched", consumed: remaining.length };
              fromCarry = 0;
              break;
            }
          }
        }
        if (res.status === "matched") {
          eng.handleSpoken(expectedRaw);
          this.muqCarry = [];
          i += Math.max(1, res.consumed - fromCarry);
          if (eng.getState().pos >= spokenIdx.length) return i;
          continue;
        }
        if (res.status === "partial") {
          if (isFinal) {
            this.muqCarry = [...carry, ...remaining].slice(-8);
          }
          return i;
        }
        this.muqCarry = [];
      } else if (this.muqCarry.length > 0) {
        this.muqCarry = [];
      }

      // --- Normal path ---
      const posBeforeToken = eng.getState().pos;
      // Glued-token check FIRST (audit finding): the engine's substring rule
      // accepts "اللهالرحمن" as «الله» alone and the second word was lost.
      // Only an exact ordered concatenation of the next 2–3 expected words of
      // the same ayah (each piece passing the normal single-word rule)
      // qualifies — the same strict helpers as before, just tried earlier.
      const gluedCount = this.gluedWordCount(flat, spokenIdx, pos, absIdx, allTokens[i]);
      if (gluedCount > 1) {
        for (let g = 0; g < gluedCount; g++) {
          eng.handleSpoken(flat[spokenIdx[pos + g]].word);
        }
      } else {
        eng.handleSpoken(allTokens[i]);
      }
      if (eng.getState().pos === posBeforeToken) {
        // Merged pair fallback — same ayah only.
        const nextAbsIdx = spokenIdx[pos + 1];
        const nextRaw = nextAbsIdx !== undefined ? (flat[nextAbsIdx]?.word ?? "") : "";
        const sameAyah =
          nextAbsIdx !== undefined &&
          flat[absIdx]?.s === flat[nextAbsIdx]?.s &&
          flat[absIdx]?.a === flat[nextAbsIdx]?.a;
        if (sameAyah && isMergedPairToken(allTokens[i], expectedRaw, nextRaw)) {
          eng.handleSpoken(expectedRaw);
          eng.handleSpoken(nextRaw);
        } else {
          const thirdAbsIdx = spokenIdx[pos + 2];
          const thirdRaw = thirdAbsIdx !== undefined ? (flat[thirdAbsIdx]?.word ?? "") : "";
          const sameAyah3 =
            sameAyah &&
            thirdAbsIdx !== undefined &&
            flat[absIdx]?.s === flat[thirdAbsIdx]?.s &&
            flat[absIdx]?.a === flat[thirdAbsIdx]?.a;
          if (sameAyah3 && isMergedTripleToken(allTokens[i], expectedRaw, nextRaw, thirdRaw)) {
            eng.handleSpoken(expectedRaw);
            eng.handleSpoken(nextRaw);
            eng.handleSpoken(thirdRaw);
          }
        }
      }
      if (
        eng.getState().pos === posBeforeToken &&
        (matchesAssimilatedLamVariant(expectedRaw, allTokens[i]) ||
          matchesFinalHamzaAlefVariant(expectedRaw, allTokens[i]) ||
          matchesGeminateMimVariant(expectedRaw, allTokens[i]) ||
          matchesRasmVariant(expectedRaw, allTokens[i]))
      ) {
        eng.handleSpoken(expectedRaw);
      }
      if (eng.getState().pos === posBeforeToken) {
        const neighbor = (offset: number) => {
          const index = spokenIdx[pos + offset];
          return index === absIdx + offset && flat[index]?.s === flat[absIdx].s &&
            flat[index]?.a === flat[absIdx].a ? flat[index].word : undefined;
        };
        const linked = matchConnected(neighbor(-1),expectedRaw,neighbor(1),allTokens[i],allTokens[i+1]);
        if (linked) {
          const [words,tokens] = linked;
          for (let j=0; j<words; ++j) eng.handleSpoken(flat[spokenIdx[pos+j]].word);
          onAlign?.({token:allTokens[i],expected:expectedRaw,expectedNorm,accepted:true,isFinal});
          i += tokens;
          continue;
        }
      }
      onAlign?.({
        token: allTokens[i],
        expected: expectedRaw,
        expectedNorm,
        accepted: eng.getState().pos !== posBeforeToken,
        isFinal,
      });
      if (eng.getState().pos === posBeforeToken) {
        // Split word: two tokens joined must pass the normal single-word rule.
        // Same acceptance as if the recognizer had returned the joined token
        // (strict matcher first, then the engine's own single-token rule).
        const joined = i + 1 < allTokens.length ? allTokens[i] + allTokens[i + 1] : "";
        if (joined && (isQuranWordCorrect(expectedRaw, joined) || matchesGeminateMimVariant(expectedRaw, joined) || matchesRasmVariant(expectedRaw, joined))) {
          eng.handleSpoken(expectedRaw);
        } else if (joined) {
          eng.handleSpoken(joined);
        }
        if (joined && eng.getState().pos !== posBeforeToken) {
          i += 2;
          if (eng.getState().pos >= spokenIdx.length) return i;
          continue;
        }
        // Unmatched LAST token of an interim result: keep it unconsumed.
        if (!isFinal && i === allTokens.length - 1) {
          return i;
        }
      }
      i += 1;
      if (eng.getState().pos >= spokenIdx.length) return i;
    }
    return allTokens.length;
  }

  /** 3 or 2 when `token` is the glued form of the next expected words of
   *  the same ayah (no pause mark between), otherwise 1. */
  private gluedWordCount(flat: AlignWord[], spokenIdx: number[], pos: number, absIdx: number, token: string): number {
    const at = (k: number) => spokenIdx[pos + k];
    const same = (k: number) => {
      const j = at(k);
      return j !== undefined && j === absIdx + k && flat[j].s === flat[absIdx].s && flat[j].a === flat[absIdx].a;
    };
    const cur = flat[absIdx].word;
    // Tokens that already equal the current word alone never count as glued.
    if (normalizeArabic(token) === normalizeArabic(cur)) return 1;
    if (same(1) && same(2) && isMergedTripleToken(token, cur, flat[at(1)].word, flat[at(2)].word)) return 3;
    if (same(1) && isMergedPairToken(token, cur, flat[at(1)].word)) return 2;
    // Orthography fallback: cut the token into consecutive pieces where EVERY
    // piece is accepted for its word by the engine's own single-token rule
    // (exactly what happens when the recognizer returns the words separately).
    const t = normalizeArabic(token).replace(/\s+/g, "");
    if (same(1) && same(2) && splitAccepted(t, [cur, flat[at(1)].word, flat[at(2)].word])) return 3;
    if (same(1) && splitAccepted(t, [cur, flat[at(1)].word])) return 2;
    return 1;
  }
}

/** Piece acceptance for glued tokens: the strict single-word matcher, or
 *  equality once alefs are ignored (Uthmani dagger/long alef vs modern
 *  spelling: "الرحمن" ↔ «ٱلرَّحْمَٰنِ»). The engine's fuzzy edit distance
 *  is deliberately NOT used here: the audit showed it lets a glued token
 *  skip a word ("اللهالرحيم" filling «الله الرحمن»). */
function singleTokenAccepted(word: string, heard: string): boolean {
  if (isQuranWordCorrect(word, heard)) return true;
  if (matchesRasmVariant(word, heard)) return true;
  const a = normalizeArabic(word).replace(/[\sا]/g, "");
  const b = normalizeArabic(heard).replace(/[\sا]/g, "");
  return a.length >= 3 && a === b;
}

/** Every piece ≥ 2 letters and exactly equal in total to the token. The last
 *  piece must be accepted too, so nothing is left over. */
function splitAccepted(token: string, words: string[]): boolean {
  const n = words.length;
  const cut = (start: number, idx: number): boolean => {
    if (idx === n - 1) {
      const tail = token.slice(start);
      return tail.length >= 2 && singleTokenAccepted(words[idx], tail);
    }
    for (let end = start + 2; end <= token.length - 2 * (n - idx - 1); end++) {
      const piece = token.slice(start, end);
      // Pieces must be the whole spoken word, not a fragment the engine's
      // substring rule would also accept: require similar length.
      const exp = normalizeArabic(words[idx]).replace(/\s+/g, "");
      // (an exact Uthmani-rasm spelling match is a whole word by construction)
      if (Math.abs(piece.length - exp.length) > 1 && !matchesRasmVariant(words[idx], piece)) continue;
      if (!singleTokenAccepted(words[idx], piece)) continue;
      if (cut(end, idx + 1)) return true;
    }
    return false;
  };
  return cut(0, 0);
}


