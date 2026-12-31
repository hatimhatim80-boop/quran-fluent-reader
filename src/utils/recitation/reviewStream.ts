import { WordByWordEngine } from './word-by-word-engine';
import { RecitationTranscriptCursor, type AlignWord } from './recitation-align';
import { muqattaatContextualStrings, getMuqattaatAlias } from './muqattaat';
import { normalizeArabic } from './quranHelpers';

export interface RecognitionFrame {
  alternatives: string[];
  isFinal: boolean;
}

// One stream per prompt. A phone can send revisions, short final chunks
// and multiple separate recognition turns for the same passage.
export class ReviewStream {
  private cursor = new RecitationTranscriptCursor();
  private flat: AlignWord[];
  private indices: number[];
  private words: string[];
  position = 0;
  lastHeard = '';

  constructor(words: string[], runs?: number[]) {
    this.words = words;
    this.flat = words.map((word, i) => ({word, s: 0, a: runs?.[i] ?? 0}));
    this.indices = words.map((_, i) => i);
  }

  beginTurn() {
    this.cursor.reset();
    this.lastHeard = '';
  }

  hints() {
    const raw = this.words.slice(this.position, this.position + 100);
    const normalized = raw.map(normalizeArabic);
    const names = normalized.some(w => !!getMuqattaatAlias(w)) ? muqattaatContextualStrings() : [];
    return Array.from(new Set([...names, ...raw, ...normalized].filter(Boolean))).slice(0,100);
  }

  accept({alternatives, isFinal}: RecognitionFrame) {
    // At a silent Android turn boundary forget only the transcript cursor.
    // The verified word position and an unfinished letter-name cluster survive.
    if (!alternatives.length) {
      this.cursor.lastTranscript = '';
      this.cursor.consumedTokens = 0;
      return this.position;
    }
    const before = this.position;
    let selected: RecitationTranscriptCursor | undefined;
    // Consider a whole hypothesis at a time. Never splice pieces of different
    // alternatives together or count one recognition event more than once.
    for (const transcript of alternatives.slice(0,5)) {
      if (!transcript.trim()) continue;
      const cursor = new RecitationTranscriptCursor();
      cursor.consumedTokens = this.cursor.consumedTokens;
      cursor.lastTranscript = this.cursor.lastTranscript;
      cursor.muqCarry = [...this.cursor.muqCarry];
      const engine = new WordByWordEngine(this.words, before);
      cursor.feed(engine, this.flat, this.indices, [{transcript}], isFinal);
      const next = engine.getState().pos;
      if (!selected || next > this.position) {
        this.position = next;
        this.lastHeard = transcript;
        selected = cursor;
      }
      if (this.position === this.words.length) break;
    }
    if (selected) this.cursor = selected;
    return this.position;
  }
}

