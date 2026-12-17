import { describe, expect, it } from 'vitest';
import { selectReviewCards, compareMushafCards, orderReviewCards, requestedReviewCount } from './reviewSessionPlanning';
import { partitionSessionCards } from './reviewQueue';
import type { SRSCard } from '@/stores/srsStore';

const now = 10000;
const card = (index: number, changes: Partial<SRSCard> = {}): SRSCard => ({
  id: `tahfeez_ayah_3_${index}`, type: 'tahfeez-ayah', page: 3, contentKey: `ayah_3_${index}`,
  label: '', meta: { ayahIndex: index }, easeFactor: 2.5, interval: 0, repetitions: 0,
  nextReview: now, lastReview: 0, createdAt: 1, ...changes,
});
const filter = { sessionType: 'due' as const, pageNumbers: [3], archiveFilter: 'exclude' as const, cardTypes: ['tahfeez-ayah'] as SRSCard['type'][] };
describe('review session planning', () => {
  it('intersects page, type, due date and archive conditions; deduplicates IDs', () => {
    const good = card(1);
    expect(selectReviewCards([good, good, card(2, { archived: true }), card(3, { flagged: true }),
      card(4, { page: 4 }), card(5, { type: 'tahfeez-word' }), card(6, { nextReview: now + 1 })], filter, now)).toEqual([good]);
  });
  it('does not treat a failed previously reviewed card as new', () => {
    const fresh = card(1);
    expect(selectReviewCards([fresh, card(2, { lastReview: 9000, repetitions: 0 })], { ...filter, sessionType: 'new' }, now)).toEqual([fresh]);
  });
  it('honors archived-only and marked scopes', () => {
    const archived = card(2, { archived: true });
    const flagged = card(3, { flagged: true });
    expect(selectReviewCards([card(1), archived, flagged], { ...filter, archiveFilter: 'only' }, now)).toEqual([archived]);
    expect(selectReviewCards([card(1), archived, flagged], { ...filter, flaggedOnly: true, sessionType: 'flagged' }, now)).toEqual([flagged]);
  });
  it('does not expand an empty scope to every card and skips invalid cards', () => {
    expect(selectReviewCards([card(1)], { ...filter, pageNumbers: [] }, now)).toEqual([]);
    expect(selectReviewCards([card(1)], { ...filter, isUsable: () => false }, now)).toEqual([]);
  });
  it('orders numeric ayah and token positions correctly', () => {
    expect(compareMushafCards(card(2), card(10))).toBeLessThan(0);
    expect(orderReviewCards([card(10), card(2), card(1)], 'mushaf').map(c => c.meta.ayahIndex)).toEqual([1, 2, 10]);
  });
  it('rejects negative, fractional, empty and invalid counts', () => {
    for (const value of ['-1', '0', '1.5', 'NaN', '', '1e3']) expect(requestedReviewCount(value, 30)).toBe(0);
    expect(requestedReviewCount('100', 30)).toBe(30);
    expect(requestedReviewCount('all', 30)).toBe(30);
  });
  it('makes explicitly selected unreviewed cards available without waiting', () => {
    const future = card(1, { nextReview: now + 500 });
    const alreadySeen = card(2, { nextReview: now + 500 });
    const queues = partitionSessionCards([future, alreadySeen], now, new Set([alreadySeen.id]));
    expect(queues.activeQueue.map(e => e.card.id)).toEqual([future.id]);
    expect(queues.delayedQueue.map(e => e.card.id)).toEqual([alreadySeen.id]);
  });
  it('preserves legacy due queue rules for other review modes', () => {
    const future = card(1, { nextReview: now + 500 });
    expect(partitionSessionCards([future], now).delayedQueue).toHaveLength(1);
  });
});
