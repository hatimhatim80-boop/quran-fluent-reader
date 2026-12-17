import type { SRSCard } from '@/stores/srsStore';
import type { ArchiveFilter, SessionOrder, SessionType } from '@/stores/reviewSessionStore';

export interface ReviewCardFilter {
  sessionType: SessionType;
  pageNumbers: number[] | null;
  cardTypes?: SRSCard['type'][];
  archiveFilter: ArchiveFilter;
  flaggedOnly?: boolean;
  isUsable?: (card: SRSCard) => boolean;
}

/** A single filter for both the preview and the actual session creation. */
export function selectReviewCards(cards: SRSCard[], filter: ReviewCardFilter, now = Date.now()): SRSCard[] {
  const pages = filter.pageNumbers === null ? null : new Set(filter.pageNumbers);
  const ids = new Set<string>();
  const contentIds = new Set<string>();
  return cards.filter(card => {
    if (typeof card?.id !== 'string' || !card.id || typeof card.contentKey !== 'string' || typeof card.type !== 'string' || ids.has(card.id) || !Number.isInteger(card.page) || card.page < 1 || card.page > 604) return false;
    if (pages && !pages.has(card.page)) return false;
    if (filter.cardTypes && !filter.cardTypes.includes(card.type)) return false;
    if (filter.isUsable && !filter.isUsable(card)) return false;
    if (filter.flaggedOnly && !card.flagged) return false;
    if (filter.sessionType === 'archived-only') {
      if (!card.archived) return false;
    } else {
      if (filter.archiveFilter === 'exclude' && card.archived) return false;
      if (filter.archiveFilter === 'only' && !card.archived) return false;
    }
    const due = Number.isFinite(card.nextReview) && card.nextReview <= now;
    const fresh = card.lastReview === 0;
    if (filter.sessionType === 'flagged' && !card.flagged) return false;
    if (['due', 'new', 'mixed'].includes(filter.sessionType) && card.flagged && !filter.flaggedOnly) return false;
    if (filter.sessionType === 'due' && !due) return false;
    if (filter.sessionType === 'new' && !fresh) return false;
    if (filter.sessionType === 'mixed' && !due && !fresh) return false;
    const contentId = `${card.type}:${card.page}:${card.contentKey}`;
    if (card.type.startsWith('tahfeez-') && contentIds.has(contentId)) return false;
    ids.add(card.id);
    contentIds.add(contentId);
    return true;
  });
}

const numeric = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export function compareMushafCards(a: SRSCard, b: SRSCard): number {
  return a.page - b.page || numeric.compare(a.contentKey || a.id, b.contentKey || b.id) || numeric.compare(a.id, b.id);
}

export function orderReviewCards(cards: SRSCard[], order: SessionOrder, random = Math.random): SRSCard[] {
  const result = [...cards];
  if (order === 'mushaf') result.sort(compareMushafCards);
  else if (order === 'random') {
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
  } else result.sort((a, b) => a.nextReview - b.nextReview || compareMushafCards(a, b));
  return result;
}

export function requestedReviewCount(size: string, available: number): number {
  if (size === 'all') return Math.max(0, available);
  if (!/^\d+$/.test(size)) return 0;
  const n = Number(size);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, Math.max(0, available)) : 0;
}
