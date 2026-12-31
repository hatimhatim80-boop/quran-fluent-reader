import type { QuranPage } from '@/types/quran';
import { SURAH_NAMES } from '@/utils/quranPageIndex';
import { QURAN_QUARTERS, type QuranQuarter } from '@/utils/quranQuarters';
import { getPageAyahRefs, type AyahRef } from '@/utils/pageAyahRefs';
import { isActualWord } from '@/utils/distributedBlanking';
import { normalizeSpeechArabic } from '@/utils/quranSpeechMatch';
import { pageReferencesMatch, tokenizeReviewPage } from '@/utils/reviewPageTokens';

export interface ReviewSessionNameScope {
  type: string;
  from: number;
  to: number;
}

type RefsLoader = (page: number) => Promise<AyahRef[]>;

// Waqf/ornament marks are not words in a session title. Keep the Quran text
// itself untouched; this cleanup is only for the generated display name.
const TITLE_MARKS = /[﴿﴾()[\]{}۝۞٭؟،۔ۣۖۗۘۙۚۛۜ۟۠ۡۢۤۥۦۧۨ۩۪ۭ۫۬]/g;

function startQuarter(scope: ReviewSessionNameScope): QuranQuarter | undefined {
  const from = Math.min(scope.from, scope.to);
  return QURAN_QUARTERS.find((quarter) => scope.type === 'juz'
    ? quarter.juz === from && quarter.quarter_in_juz === 1
    : quarter.hizb === from && quarter.quarter_in_hizb === 1);
}

/** Remove a standalone basmala only when it is not the first ayah of al-Fatiha. */
function actualStartWords(quarter: QuranQuarter, tokens: string[]): string {
  const actual = tokens
    .map((token) => token.replace(TITLE_MARKS, '').trim())
    .filter((token) => isActualWord(token));
  const firstFour = normalizeSpeechArabic(actual.slice(0, 4).join(' '));
  const withoutBasmala = quarter.surah !== 1 && quarter.ayah === 1 && firstFour === 'بسم الله الرحمن الرحيم'
    ? actual.slice(4)
    : actual;
  return withoutBasmala.slice(0, 3).join(' ').trim();
}

async function wordsAtQuarterStart(
  quarter: QuranQuarter,
  pages: QuranPage[],
  loadRefs: RefsLoader,
): Promise<string> {
  const page = pages.find((candidate) => candidate.pageNumber === quarter.page);
  if (page) {
    try {
      const parsed = tokenizeReviewPage(page.text, page.pageNumber);
      const refs = await loadRefs(page.pageNumber);
      if (pageReferencesMatch(parsed.verseNumbers, refs)) {
        const index = refs.findIndex((ref) => ref.surah === quarter.surah && ref.ayah === quarter.ayah);
        const words = actualStartWords(quarter, parsed.ayahGroups[index]?.map((token) => token.text) ?? []);
        if (words) return words;
      }
    } catch {
      // The bundled quarter metadata remains a safe title fallback if a custom
      // page text cannot be aligned with the verse reference index.
    }
  }
  return quarter.start_words.replace(TITLE_MARKS, '').trim();
}

/**
 * Builds a descriptive name only for a newly-created tahfeez review session.
 * Juz/hizb names use the actual first words at that scope's verse boundary,
 * never a generic al-Fatiha placeholder. Existing sessions do not call this
 * helper when their saved name is restored.
 */
export async function buildTahfeezReviewSessionName(
  scope: ReviewSessionNameScope,
  pages: QuranPage[],
  loadRefs: RefsLoader = getPageAyahRefs,
): Promise<string | null> {
  const from = Math.min(scope.from, scope.to);
  const to = Math.max(scope.from, scope.to);

  if (scope.type === 'surah' && from === to) {
    const name = Object.entries(SURAH_NAMES).find(([, number]) => number === from)?.[0];
    return name ? `سورة ${name}` : null;
  }

  if (scope.type !== 'juz' && scope.type !== 'hizb') return null;
  const quarter = startQuarter(scope);
  if (!quarter) return null;

  const label = scope.type === 'juz' ? 'الجزء' : 'الحزب';
  const range = from === to ? `${label} ${from}` : `${label} ${from}–${to}`;
  const words = await wordsAtQuarterStart(quarter, pages, loadRefs);
  return words ? `${range} — ${words}` : range;
}
