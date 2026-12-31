import type { QuranPage } from '@/types/quran';
import type { SRSCard } from '@/stores/srsStore';
import { isActualWord } from '@/utils/distributedBlanking';
import { getHiddenWordTokensForAyah } from '@/utils/tahfeezSrsWordBlanking';
import { tokenizeReviewPage } from '@/utils/reviewPageTokens';

export interface TahfeezReviewRecitationSettings {
  reviewMode: 'ayah' | 'word' | 'mixed';
  hiddenWordsCount: number;
  hiddenWordsMode: 'fixed-count' | 'percentage';
  hiddenWordsPercentage: number;
  wordBlankPosition: 'start' | 'middle' | 'end' | 'mixed';
  distributionSeed: number;
}

/**
 * Reads expected recitation words from the canonical page data, independently
 * of the visual blanking DOM. Hiding a word therefore cannot delete its answer
 * from the review session or from the speech recognizer's expected input.
 */
export function getTahfeezReviewRecitationWords(
  page: QuranPage | undefined,
  card: SRSCard,
  settings: TahfeezReviewRecitationSettings,
): string[] {
  if (!page) return [];
  const parsed = tokenizeReviewPage(page.text, page.pageNumber);

  if (card.type === 'tahfeez-word') {
    const startIndex = parsed.allWordTokens.findIndex((token) => token.key === card.contentKey);
    if (startIndex < 0) return [];
    const count = Math.max(1, settings.hiddenWordsCount);
    return parsed.allWordTokens
      .slice(startIndex, startIndex + count)
      .filter((token) => isActualWord(token.text))
      .map((token) => token.text);
  }

  const index = typeof card.meta?.ayahIndex === 'number' ? Number(card.meta.ayahIndex) : -1;
  if (index < 0) return [];
  const ayahGroup = parsed.ayahGroups[index];
  if (!ayahGroup) return [];

  if (settings.reviewMode === 'ayah') {
    return ayahGroup.filter((token) => isActualWord(token.text)).map((token) => token.text);
  }

  return getHiddenWordTokensForAyah(ayahGroup, {
    hiddenWordsCount: settings.hiddenWordsCount,
    hiddenWordsMode: settings.hiddenWordsMode,
    hiddenWordsPercentage: settings.hiddenWordsPercentage,
    wordBlankPosition: settings.wordBlankPosition,
    distributionSeed: settings.distributionSeed + card.page + index,
  }).map((token) => token.text);
}
