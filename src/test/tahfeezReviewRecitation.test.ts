import { describe, expect, it } from 'vitest';
import type { QuranPage } from '@/types/quran';
import type { SRSCard } from '@/stores/srsStore';
import { getTahfeezReviewRecitationWords } from '@/utils/tahfeezReviewRecitation';

const page: QuranPage = {
  pageNumber: 1,
  text: 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ ١\nٱلۡحَمۡدُ لِلَّهِ رَبِّ ٱلۡعَٰلَمِينَ ٢',
};
const card = (changes: Partial<SRSCard> = {}): SRSCard => ({
  id: 'tahfeez_ayah_1_1', type: 'tahfeez-ayah', page: 1, contentKey: 'ayah_1_1', label: '',
  meta: { ayahIndex: 1 }, easeFactor: 2.5, interval: 0, repetitions: 0,
  nextReview: 0, lastReview: 0, createdAt: 1, ...changes,
});
const settings = {
  reviewMode: 'ayah' as const,
  hiddenWordsCount: 2,
  hiddenWordsMode: 'fixed-count' as const,
  hiddenWordsPercentage: 50,
  wordBlankPosition: 'start' as const,
  distributionSeed: 1,
};

describe('hidden-answer recitation data', () => {
  it('keeps every canonical word of a hidden ayah as expected recitation input', () => {
    const originalText = page.text;
    expect(getTahfeezReviewRecitationWords(page, card(), settings)).toEqual([
      'ٱلۡحَمۡدُ', 'لِلَّهِ', 'رَبِّ', 'ٱلۡعَٰلَمِينَ',
    ]);
    expect(page.text).toBe(originalText);
  });

  it('keeps multiple hidden words available in word mode without exposing them in the page data', () => {
    const words = getTahfeezReviewRecitationWords(page, card(), {
      ...settings,
      reviewMode: 'word',
      hiddenWordsCount: 2,
    });
    expect(words).toEqual(['ٱلۡحَمۡدُ', 'لِلَّهِ']);
    expect(words).toHaveLength(2);
    expect(page.text).toContain('ٱلۡحَمۡدُ');
  });

  it('uses the selected word-card range rather than an empty visual placeholder', () => {
    const words = getTahfeezReviewRecitationWords(page, card({
      id: 'word', type: 'tahfeez-word', contentKey: '1_0', meta: {},
    }), settings);
    expect(words).toEqual(['ٱلۡحَمۡدُ', 'لِلَّهِ']);
  });
});
