import type { QuranPage } from '@/types/quran';
import type { SRSCard } from '@/stores/srsStore';
import { isActualWord } from '@/utils/distributedBlanking';
import { getHiddenWordTokensForAyah } from '@/utils/tahfeezSrsWordBlanking';
import { tokenizeReviewPage, type ReviewWordToken } from '@/utils/reviewPageTokens';

export interface TahfeezReviewRecitationSettings {
  reviewMode: 'ayah' | 'word' | 'mixed';
  hiddenAyatCount?: number;
  hiddenWordsCount: number;
  hiddenWordsMode: 'fixed-count' | 'percentage';
  hiddenWordsPercentage: number;
  wordBlankPosition: 'start' | 'middle' | 'end' | 'mixed';
  distributionSeed: number;
}

type ParsedPage = ReturnType<typeof tokenizeReviewPage>;
export interface HifzPromptPage {
  page: number;
  offset: number;
  keys: string[];
  wholeAyahIds: string[];
}

export interface HifzPrompt {
  cards: SRSCard[];
  pages: HifzPromptPage[];
  words: string[];
  /** A token such as هوالذي may only span consecutive words of one ayah. */
  runs: number[];
  key: string;
}

function hiddenTokens(parsed: ParsedPage, card: SRSCard, settings: TahfeezReviewRecitationSettings): ReviewWordToken[] {
  if (card.type === 'tahfeez-word') {
    const start = parsed.allWordTokens.findIndex(t => t.key === card.contentKey);
    if (start < 0) return [];
    return parsed.allWordTokens.slice(start, start + Math.max(1, settings.hiddenWordsCount))
      .filter(token => isActualWord(token.text));
  }
  const index = Number(card.meta?.ayahIndex);
  const group = parsed.ayahGroups[index];
  if (!group || card.type !== 'tahfeez-ayah') return [];
  if (settings.reviewMode === 'ayah') return group.filter(token => isActualWord(token.text));
  return getHiddenWordTokensForAyah(group, {
    ...settings,
    distributionSeed: settings.distributionSeed + card.page + index,
  });
}

/** Only consecutive active cards from this session can be grouped. Never pull
 * a missing verse from the global deck, an adjacent scope or a delayed queue.
 * Page-local keys and offsets give voice, manual reveal and the renderer the
 * same exact ordered set of words even when a group spans a page break. */
export function buildHifzPrompt(
  first: SRSCard,
  available: readonly SRSCard[],
  parse: (page: number) => ParsedPage | undefined,
  settings: TahfeezReviewRecitationSettings,
): HifzPrompt {
  const count = first.type === 'tahfeez-ayah' && settings.reviewMode !== 'word'
    ? Math.max(1, Math.min(15, Math.trunc(settings.hiddenAyatCount || 1))) : 1;
  const byIndex = new Map<string, SRSCard>();
  if (count > 1) {
    for (const card of available) {
      if (card.type === 'tahfeez-ayah' && card.page >= first.page && card.page < first.page + count &&
          !card.archived && Number.isInteger(card.meta?.ayahIndex)) {
        byIndex.set(card.page + '/' + card.meta!.ayahIndex, card);
      }
    }
  }
  const cards: SRSCard[] = [];
  const pages: HifzPromptPage[] = [];
  const words: string[] = [];
  const runs: number[] = [];
  let run = 0;
  let next: SRSCard | undefined = first;
  while (next && cards.length < count) {
    const card: SRSCard = next;
    const parsed = parse(card.page);
    if (!parsed) break;
    const tokens = hiddenTokens(parsed, card, settings);
    if (!tokens.length) break;
    let group = pages[pages.length - 1];
    if (group?.page !== card.page) {
      group = { page: card.page, offset: words.length, keys: [], wholeAyahIds: [] };
      pages.push(group);
    }
    cards.push(card);
    group.keys.push(...tokens.map(t => t.key));
    const selected = new Set(tokens.map(t => t.key));
    for (const verse of parsed.ayahGroups) {
      let consecutive = false;
      for (const t of verse) {
        if (!selected.has(t.key)) { consecutive = false; continue; }
        if (!consecutive) run++;
        runs.push(run);
        words.push(t.text);
        consecutive = true;
      }
    }
    const index = Number(card.meta?.ayahIndex);
    if (card.type === 'tahfeez-ayah' && settings.reviewMode === 'ayah') {
      group.wholeAyahIds.push('ayah_' + card.page + '_' + index);
    }
    next = index + 1 < parsed.ayahGroups.length
      ? byIndex.get(card.page + '/' + (index + 1))
      : byIndex.get((card.page + 1) + '/0');
  }
  const key = cards.map(c => c.id).join(',') + '|' + settings.reviewMode + '|' +
    pages.map(p => p.page + ':' + p.keys.join(',')).join('|');
  return { cards, pages, words, runs, key };
}

export function getTahfeezReviewRecitationWords(
  page: QuranPage | undefined,
  card: SRSCard,
  settings: TahfeezReviewRecitationSettings,
): string[] {
  if (!page) return [];
  return hiddenTokens(tokenizeReviewPage(page.text, page.pageNumber), card, settings).map(token => token.text);
}

/** The same key (e.g. 0_0) can occur on different pages. */
export function visibleHifzKeys(page: HifzPromptPage, matched: number) {
  return new Set(page.keys.slice(0, Math.max(0, matched - page.offset)));
}
