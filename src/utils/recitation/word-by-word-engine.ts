// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
import { normalizeArabic, isQuranWordCorrect } from './arabic-compare';
import { normalizeArabic as normalizeSpoken } from './quranHelpers';

// Only the position is needed by the review UI. Each input comes from
// RecitationTranscriptCursor, which owns token boundaries and duplicate
// suppression. Keep the current-word check conservative for hidden answers.
export class WordByWordEngine {
  private pos = 0;
  private words: string[];

  constructor(words: string[], position = 0) {
    this.words = words;
    this.pos = position;
  }

  getState() { return { pos: this.pos }; }

  handleSpoken(heard: string): void {
    const target = this.words[this.pos];
    if (!target || !heard) return;
    if (isQuranWordCorrect(target,heard) || normalizeSpoken(target) === normalizeSpoken(heard)) {
      this.pos++;
      return;
    }
    const a = normalizeArabic(target);
    const b = normalizeArabic(heard);
    const previous = normalizeArabic(this.words[this.pos - 1] ?? '');
    if (!a || !b || b === previous) return;
    if (a.length >= 4 && /^[وف]/.test(a) && a.slice(1) === b) {
      this.pos++;
      return;
    }
    // Long / dagger alif spellings. Do not forgive arbitrary substitutions.
    const [longer, shorter] = a.length > b.length ? [a,b] : [b,a];
    if (shorter.length >= 4 && longer.length === shorter.length + 1) {
      for (let i=1;i<longer.length;i++) {
        if (longer[i] === 'ا' && longer.slice(0,i) + longer.slice(i+1) === shorter) {
          this.pos++;
          return;
        }
      }
    }
  }
}

