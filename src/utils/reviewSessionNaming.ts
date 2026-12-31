import { SURAH_NAMES } from '@/utils/quranPageIndex';
import boundaries from '@/data/reviewBoundaries.json';
import type { SRSScope } from '@/components/SRSScopeSelector';

// Match the sequence of verses from Tanzil to the line breaks in the bundled
// mushaf.txt, which differ on some pages. Each pair is [page, zero-based
// verse offset on that page]. The end of a range is the next start, exclusive.
// Keep this available synchronously, including before the reader is mounted.
export interface ReviewSessionNameScope { type: string; from: number; to: number }
export const reviewScopeSizes = { surah: 114, juz: 30, hizb: 60, 'page-range': 604, 'current-page': 604 };
const names = new Map(Object.entries(SURAH_NAMES).map(([name, n]) => [n, name]));

export function savedScope(value: unknown): SRSScope | undefined {
  const s = value as ReviewSessionNameScope | undefined;
  if (!s || !Object.hasOwn(reviewScopeSizes, s.type)) return;
  const max = reviewScopeSizes[s.type as keyof typeof reviewScopeSizes];
  if (![s.from, s.to].every(n => Number.isInteger(n) && n >= 1 && n <= max)) return;
  return { type: s.type as SRSScope['type'], from: Math.min(s.from, s.to), to: Math.max(s.from, s.to) };
}

export function reviewBounds(value: ReviewSessionNameScope) {
  const scope = savedScope(value);
  if (!scope) return;
  const { type, from, to } = scope;
  const table = type === 'surah' ? boundaries.surahs :
    type === 'juz' || type === 'hizb' ? boundaries.ahzab : undefined;
  const step = type === 'juz' ? 2 : 1;
  const [start, offset] = table ? table[(from - 1) * step] : [from, 0];
  const [next, stop] = table ? table[to * step] ?? [605, 0] : [to + 1, 0];
  const end = stop ? next : next - 1;
  return { start, end, contains: (page: number, index: number) =>
    page >= start && page <= end && (page !== start || index >= offset) &&
    (page !== next || index < stop) };
}

export function reviewTitle(value: ReviewSessionNameScope): string | null {
  const scope = savedScope(value);
  if (!scope) return null;
  const { type, from, to } = scope;
  const range = from === to ? String(from) : from + '–' + to;
  if (type === 'surah') return 'سورة ' + names.get(from) + (to === from ? '' : ' إلى سورة ' + names.get(to));
  if (type === 'juz' || type === 'hizb') {
    const opening = boundaries.openings[(from - 1) * (type === 'juz' ? 2 : 1)];
    return opening + ' — ' + (type === 'juz' ? 'الجزء ' : 'الحزب ') + range;
  }
  const i = boundaries.surahs.findIndex(([page, index]) => page > from || (page === from && index > 0));
  return 'سورة ' + names.get(i < 0 ? 114 : i) + ' — ص ' + range;
}

export function automaticReviewName(name: string, flag: unknown) {
  if (typeof flag === 'boolean') return flag;
  return /^(?:مراجعة الحفظ|تحفيظ)\s*[-—]\s*[\d٠-٩\u200e\u200f]/.test(name) ||
    /^(?:الجزء|الحزب) [\d٠-٩]+(?:–[\d٠-٩]+)? — /.test(name);
}

export const buildTahfeezReviewSessionName = reviewTitle;
