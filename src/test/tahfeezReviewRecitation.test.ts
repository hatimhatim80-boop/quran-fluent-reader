import { describe, expect, it } from 'vitest';
import type { QuranPage } from '@/types/quran';
import type { SRSCard } from '@/stores/srsStore';
import { tokenizeReviewPage } from '@/utils/reviewPageTokens';
import { readFileSync } from 'node:fs';
import { parseMushafText } from '@/utils/quranParser';
import { buildHifzPrompt, visibleHifzKeys, getTahfeezReviewRecitationWords } from '@/utils/tahfeezReviewRecitation';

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

describe('grouped hifz prompts', () => {
  const pages = parseMushafText(readFileSync('public/data/mushaf.txt', 'utf8'));
  const parsed = pages.map(p => tokenizeReviewPage(p.text, p.pageNumber));
  const get = (pg: number) => parsed[pg - 1];
  const at = (pg: number, i: number) => card({ id: pg + '-' + i, page: pg, contentKey: 'ayah_' + pg + '_' + i, meta: {ayahIndex:i} });
  const first = at(102, 0), second = at(102, 1), third = at(102, 2);

  it('defaults to one verse and accepts multiple verses in Quran order', () => {
    const active = [third, first, second];
    expect(buildHifzPrompt(first, active, get, settings).cards).toEqual([first]);
    const prompt = buildHifzPrompt(first, active, get, {...settings, hiddenAyatCount:2});
    expect(prompt.cards).toEqual([first, second]);
    expect(prompt.words).toHaveLength(28);
    expect(prompt.pages[0].wholeAyahIds).toEqual(['ayah_102_0', 'ayah_102_1']);
    expect(visibleHifzKeys(prompt.pages[0], 3).size).toBe(3);
  });

  it('never skips missing or archived verses or reads into the next juz on page 121', () => {
    const many = {...settings, hiddenAyatCount:15};
    expect(buildHifzPrompt(first, [first, third], get, many).cards).toEqual([first]);
    expect(buildHifzPrompt(first, [first, {...second, archived:true}, third], get, many).cards).toEqual([first]);
    const last = at(121, 3);
    expect(get(121).verseNumbers[3]).toBe(81);
    expect(get(121).verseNumbers[4]).toBe(82);
    expect(buildHifzPrompt(last, [last], get, many).cards).toEqual([last]);
  });

  it('uses the exact hidden words on both sides of a page break without leaking page-local keys', () => {
    const a = at(102, get(102).ayahGroups.length - 1), b = at(103,0);
    const prompt = buildHifzPrompt(a, [a,b], get, {...settings, hiddenAyatCount:2, reviewMode:'mixed'});
    expect(prompt.pages.map(p => p.page)).toEqual([102, 103]);
    expect(prompt.words).toHaveLength(4);
    expect(visibleHifzKeys(prompt.pages[0], 3).size).toBe(2);
    expect(visibleHifzKeys(prompt.pages[1], 2).size).toBe(0);
    expect(visibleHifzKeys(prompt.pages[1], 3).size).toBe(1);
    expect(prompt.pages[1].wholeAyahIds).toHaveLength(0);
  });

  it('matches selected verse groups to the underlying word keys throughout all 604 pages', () => {
    const all = parsed.flatMap((p, index) => p.ayahGroups.map((_, i) => at(index + 1, i)));
    let checked = 0;
    for (let i=0; i<all.length; i+=15) {
      const expected = all.slice(i, i + 15);
      const prompt = buildHifzPrompt(all[i], expected, get, {...settings, hiddenAyatCount:15});
      if (prompt.cards.length !== expected.length) throw Error('missing verse at ' + all[i].id);
      for (const part of prompt.pages) {
        const words = new Map(get(part.page).allWordTokens.map(t => [t.key, t.text]));
        const mask = part.keys.map(k => words.get(k));
        expect(prompt.words.slice(part.offset,part.offset + mask.length)).toEqual(mask);
      }
      checked += prompt.cards.length;
    }
    expect(checked).toBe(6236);
  });
});
