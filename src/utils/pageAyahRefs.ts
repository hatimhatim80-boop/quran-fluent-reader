import { loadTanzilPageIndex } from '@/utils/tanzilPageIndex';
import boundaries from '@/data/reviewBoundaries.json';
import { VERSE_COUNTS } from '@/utils/pageAssemblyModel';

export interface AyahRef {
  surah: number;
  ayah: number;
}

const cache = new Map<number, AyahRef[]>();

/**
 * Returns the ordered list of ayat that START on the given mushaf page.
 * The order matches `extractPageAyahGroups` (one group per ayah marker),
 * so `ayahIndex` from a tahfeez card maps directly onto this array.
 */
export async function getPageAyahRefs(pageNumber: number): Promise<AyahRef[]> {
  const cached = cache.get(pageNumber);
  if (cached) return cached;

  const pageIndex = await loadTanzilPageIndex();
  // Match the exact layout in public/data/mushaf.txt, including split pages
  // at the start of juz 7. reading the XML alone shifts 5:82 by one verse.
  const overrides: Record<number, number[]> = boundaries.corrections;
  const start = overrides[pageNumber] ?? pageIndex[pageNumber - 1];
  if (!start || (pageNumber < 604 && !pageIndex[pageNumber])) return [];
  const next = pageNumber < pageIndex.length ? overrides[pageNumber + 1] ?? pageIndex[pageNumber] : null;

  const refs: AyahRef[] = [];
  let surah = start[0];
  let ayah = start[1];

  while (surah <= 114) {
    if (next) {
      const [ns, na] = next;
      if (surah > ns || (surah === ns && ayah >= na)) break;
    }
    refs.push({ surah, ayah });
    ayah++;
    const max = VERSE_COUNTS[surah] || 0;
    if (ayah > max) {
      surah++;
      ayah = 1;
    }
    if (!next && refs.length > 120) break;
  }

  cache.set(pageNumber, refs);
  return refs;
}

/**
 * The ayah immediately before the given one.
 * Crossing into the previous surah only happens when it is asked for
 * explicitly (`crossSurah`); otherwise the first ayah of a surah simply has
 * no "previous ayah".
 */
export function previousAyahRef(ref: AyahRef, crossSurah = false): AyahRef | null {
  if (ref.ayah > 1) return { surah: ref.surah, ayah: ref.ayah - 1 };
  if (!crossSurah) return null;
  if (ref.surah <= 1) return null;
  const prevSurah = ref.surah - 1;
  const count = VERSE_COUNTS[prevSurah] || 0;
  if (!count) return null;
  return { surah: prevSurah, ayah: count };
}

export function nextAyahRef(ref: AyahRef, crossSurah = false): AyahRef | null {
  const count = VERSE_COUNTS[ref.surah];
  if (!count || ref.ayah < 1 || ref.ayah > count) return null;
  if (ref.ayah < count) return {surah:ref.surah, ayah:ref.ayah + 1};
  if (!crossSurah || ref.surah >= 114) return null;
  return {surah:ref.surah + 1, ayah:1};
}
