import { describe, it, expect } from 'vitest';
import { tokenizeReviewPage, legacyFatihaGroupMatches, pageReferencesMatch } from './reviewPageTokens';
import { partitionSessionCards, promoteDueQueue } from './reviewQueue';
import type { SRSCard } from '@/stores/srsStore';

const fatiha = 'سورة الفاتحة\nبسم الله الرحمن الرحيم ١\nالحمد لله رب العالمين ٢\nالرحمن الرحيم ٣ مالك يوم الدين ٤\nإياك نعبد وإياك نستعين ٥ اهدنا الصراط\nالمستقيم ٦ صراط الذين أنعمت\nعليهم غير المغضوب عليهم ولا الضالين ٧';
describe('exact review verse boundaries', () => {
  it('splits at verse markers, not lines, including the numbered basmala', () => {
    const p = tokenizeReviewPage(fatiha, 1);
    expect(p.verseNumbers).toEqual([1,2,3,4,5,6,7]);
    expect(p.ayahGroups[3].map(w => w.text).join(' ')).toBe('مالك يوم الدين');
    expect(p.ayahGroups[5].map(w => w.text).join(' ')).toBe('اهدنا الصراط المستقيم');
    expect(p.ayahGroups[5].map(w => w.key)).toEqual(['4_10','4_12','5_0']);
  });
  it('keeps history only when the legacy line and exact verse match', () => {
    expect(legacyFatihaGroupMatches(fatiha, 0)).toBe(true);
    expect(legacyFatihaGroupMatches(fatiha, 2)).toBe(false);
  });
  it('does not treat an unnumbered fragment as an identified verse', () => {
    const p = tokenizeReviewPage('كلمة ١\nكلمة أخرى', 2);
    expect(p.verseNumbers).toEqual([1, null]);
    expect(pageReferencesMatch(p.verseNumbers, [{surah:2,ayah:1},{surah:2,ayah:2}])).toBe(false);
  });
  it('refuses audio when marker order differs even at equal length', () => {
    expect(pageReferencesMatch([3,4], [{surah:2,ayah:4},{surah:2,ayah:5}])).toBe(false);
    expect(pageReferencesMatch([3,4], [{surah:2,ayah:3},{surah:2,ayah:4}])).toBe(true);
  });
});
describe('session-local timing', () => {
  it('restores a pending interval, rather than using timing changed by another session', () => {
    const cards = [{id:'a',nextReview:50000},{id:'b',nextReview:50000}] as SRSCard[];
    const q = partitionSessionCards(cards, 1000, new Set(['a']), {a:2000});
    expect(q.activeQueue.map(e=>e.card.id)).toEqual(['b']);
    expect(q.delayedQueue[0].dueAt).toBe(2000);
    expect(promoteDueQueue(q.delayedQueue, 2000).readyQueue.length).toBe(1);
  });
});