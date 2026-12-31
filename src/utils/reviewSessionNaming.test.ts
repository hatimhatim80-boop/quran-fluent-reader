import { describe, expect, it } from 'vitest';
import { automaticReviewName, reviewBounds, reviewTitle, savedScope } from './reviewSessionNaming';
import { normalizeArabic } from './quranParser';

const at = (type: string, from: number, to = from) => ({ type, from, to });
const title = (type: string, from: number) => normalizeArabic(reviewTitle(at(type, from)) || '');

describe('memorization review selection', () => {
  it('titles are ready before the reader loads, with the opening first', () => {
    expect(reviewTitle(at('surah', 2))).toBe('سورة البقرة');
    expect(title('juz', 6)).toBe(normalizeArabic('لا يحب الله الجهر بالسوء الجزء'));
    expect(title('juz', 10)).toMatch(/^واعلموا انما غنمتم/);
    expect(title('hizb', 59)).toMatch(/^عم يتس/);
    expect(reviewTitle(at('hizb', 11))).toContain('الحزب 11');
    expect(reviewTitle(at('page-range', 102, 121))).toBe('سورة النساء — ص 102–121');
    expect(savedScope(at('juz', 0))).toBeUndefined();
    expect(savedScope(at('hizb', 61))).toBeUndefined();
    expect(automaticReviewName('مراجعة الحفظ - ١٠/١٠/١٤٤٨', undefined)).toBe(true);
    expect(automaticReviewName('مراجعة الحفظ - ٥', false)).toBe(false);
  });

  it('splits the two ajza on the same page at 5:82', () => {
    const sixth = reviewBounds(at('juz', 6))!;
    const seventh = reviewBounds(at('juz', 7))!;
    expect([sixth.start, sixth.end]).toEqual([102, 121]);
    expect(sixth.contains(1, 0)).toBe(false);
    expect(sixth.contains(102, 0)).toBe(true);
    expect(sixth.contains(121, 4)).toBe(true);
    expect(sixth.contains(121, 5)).toBe(false);
    expect(seventh.contains(121, 4)).toBe(false);
    expect(seventh.contains(121, 5)).toBe(true);
    expect(reviewBounds(at('juz', 10))?.start).toBe(182);
    expect(reviewBounds(at('hizb', 11, 12))?.end).toBe(121);
    expect(reviewBounds(at('surah', 114))?.end).toBe(604);
  });

  it.each([['juz', 30], ['hizb', 60], ['surah', 114]] as const)('covers all %s boundaries', (type, count) => {
    for (let n = 1; n <= count; n++) {
      const current = reviewBounds(at(type, n))!;
      expect(reviewTitle(at(type, n))).not.toContain('undefined');
      if (n === count) continue;
      const next = reviewBounds(at(type, n + 1))!;
      expect(next.start - current.end).toBeGreaterThanOrEqual(0);
      expect(next.start - current.end).toBeLessThanOrEqual(1);
      const first = Array.from({length: 50}, (_, i) => i).find(i => next.contains(next.start, i))!;
      expect(first).toBeDefined();
      expect(current.contains(next.start, first)).toBe(false);
      if (first > 0) expect(current.contains(next.start, first - 1)).toBe(true);
    }
  });
});
