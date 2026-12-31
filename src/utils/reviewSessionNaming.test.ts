import { describe, expect, it } from 'vitest';
import type { QuranPage } from '@/types/quran';
import { buildTahfeezReviewSessionName } from './reviewSessionNaming';

const page = (pageNumber: number, text: string): QuranPage => ({ pageNumber, text });
const refs = (mapping: Record<number, { surah: number; ayah: number }[]>) => async (pageNumber: number) => mapping[pageNumber] ?? [];

describe('tahfeez review session default names', () => {
  it('uses the surah name for a single-surah scope', async () => {
    expect(await buildTahfeezReviewSessionName({ type: 'surah', from: 2, to: 2 }, [])).toBe('سورة البقرة');
  });

  it('uses the actual words at the selected juz boundary, not a Fatiha default', async () => {
    const pages = [page(22, '۞سَيَقُولُ السُّفَهَاءُ مِنَ النَّاسِ ١٤٢')];
    const name = await buildTahfeezReviewSessionName(
      { type: 'juz', from: 2, to: 2 },
      pages,
      refs({ 22: [{ surah: 2, ayah: 142 }] }),
    );
    expect(name).toBe('الجزء 2 — سَيَقُولُ السُّفَهَاءُ مِنَ');
    expect(name).not.toContain('الفاتحة');
  });

  it('uses the actual words at the selected hizb boundary and skips a standalone basmala', async () => {
    const pages = [page(582, 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ\nعَمَّ يَتَسَاءَلُونَ ١')];
    const name = await buildTahfeezReviewSessionName(
      { type: 'hizb', from: 59, to: 59 },
      pages,
      refs({ 582: [{ surah: 78, ayah: 1 }] }),
    );
    expect(name).toBe('الحزب 59 — عَمَّ يَتَسَاءَلُونَ');
    expect(name).not.toContain('بِسۡمِ');
  });
});
