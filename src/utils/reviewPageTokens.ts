import { isSurahHeaderLine, isBismillahLine } from './quranLineDetect';

export interface ReviewWordToken {
  text: string; lineIdx: number; tokenIdx: number; key: string; hasWaqf: boolean; waqfMark: string;
}
export const WAQF_TEST = /[ۖۗۘۙۚۛ]/;
const CLEAN = /[﴿﴾()[\]{}۝۞٭؟،۔ۣۖۗۘۙۚۛۜ۟۠ۡۢۤۥۦۧۨ۩۪ۭ۫۬]/g;
const DIGITS = /^[٠-٩0-9۰-۹]+$/;
function verseNumber(value: string): number {
  return Number(value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)));
}

/** One source of truth for original token keys and ayah boundaries. Even
 * al-Fatiha is split at verse markers, never at visually wrapped lines. */
export function tokenizeReviewPage(text: string, page: number) {
  const lines = text.split('\n');
  const ayahGroups: ReviewWordToken[][] = [];
  const verseNumbers: (number | null)[] = [];
  let group: ReviewWordToken[] = [];
  const finish = (number: number | null) => {
    if (group.length) { ayahGroups.push(group); verseNumbers.push(number); group = []; }
  };
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (isSurahHeaderLine(line.trim()) || (page !== 1 && isBismillahLine(line))) { finish(null); continue; }
    const parts = line.split(/(\s+)/);
    for (let ti = 0; ti < parts.length; ti++) {
      const raw = parts[ti];
      const clean = raw.replace(CLEAN, '').trim();
      if (!clean) continue;
      if (DIGITS.test(clean)) { finish(verseNumber(clean)); continue; }
      // In the shipped layout the last word of 52:14 touches its verse
      // number. Keep the visual key while separating the marker for speech.
      const suffix = clean.match(/[٠-٩0-9۰-۹]+$/)?.[0];
      const word = suffix ? raw.replace(suffix, '') : raw;
      const mark = raw.match(WAQF_TEST);
      group.push({ text: word, lineIdx: li, tokenIdx: ti, key: `${li}_${ti}`, hasWaqf: !!mark, waqfMark: mark?.[0] ?? '' });
      if (suffix) finish(verseNumber(suffix));
    }
  }
  finish(null);
  return { lines, ayahGroups, verseNumbers, allWordTokens: ayahGroups.flat() };
}

/** Was a legacy Fatiha card's original line exactly the newly parsed verse?
 * Never transfer a review rating to a different verse/former partial verse. */
export function legacyFatihaGroupMatches(text: string, index: number): boolean {
  const parsed = tokenizeReviewPage(text, 1);
  const lines = new Map<number, ReviewWordToken[]>();
  for (const token of parsed.allWordTokens) {
    const group = lines.get(token.lineIdx) ?? [];
    group.push(token); lines.set(token.lineIdx, group);
  }
  const old = [...lines.values()][index];
  const next = parsed.ayahGroups[index];
  return !!old?.length && !!next?.length && old.length === next.length && old.every((word, i) => word.key === next[i].key);
}

/** Do not play an audio verse if its local page markers do not agree with
 * the verse numbers in the reference index. */
export function pageReferencesMatch(verseNumbers: (number | null)[], refs: { surah: number; ayah: number }[]) {
  return refs.length > 0 && refs.length === verseNumbers.length &&
    refs.every((ref, i) => verseNumbers[i] === ref.ayah);
}
