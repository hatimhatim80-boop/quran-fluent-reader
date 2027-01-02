import { WordByWordEngine } from './word-by-word-engine';
import { RecitationTranscriptCursor, type AlignWord } from './recitation-align';
import { muqattaatContextualStrings, getMuqattaatAlias } from './muqattaat';
import { normalizeArabic } from './quranHelpers';
import { dictationHint } from '../reviewText';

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
  /** A contextual display hint is not a verified recitation. */
  unconfirmed: number | null = null;
  private openingAt = -1;
  private openingTail: string[] = [];

  constructor(words: string[], runs?: number[]) {
    this.words = words;
    this.flat = words.map((word, i) => ({word, s: 0, a: runs?.[i] ?? 0}));
    this.indices = words.map((_, i) => i);
  }

  beginTurn() {
    this.cursor.reset();
    this.openingTail = [];
    this.openingAt = -1;
    this.lastHeard = '';
  }

  hints() {
    const start = this.position < this.words.length ? this.position : (this.unconfirmed ?? this.position);
    const raw = this.words.slice(start, start + 100);
    const normalized = raw.map(normalizeArabic);
    const usual = raw.map(dictationHint);
    const names = normalized.some(w => !!getMuqattaatAlias(w)) ? muqattaatContextualStrings() : [];
    // Bias Android towards short spoken phrases as well as isolated words.
    // Never join across an ayah or across unrelated hidden word positions.
    const phrases: string[] = [];
    for (let i=0; i<raw.length && phrases.length<20; i++) {
      if (i && this.flat[start+i].a === this.flat[start+i-1].a) continue;
      for (const n of [2,3]) {
        if (this.flat[start+i+n-1]?.a === this.flat[start+i].a) {
          phrases.push(normalized.slice(i,i+n).join(' '));
        }
      }
    }
    // Include short phrases within the upcoming stretch too. The recognizer
    // may reopen mid-verse, or transcribe a quiet word in context only.
    for (let i=0; i<Math.min(16,raw.length-1); i++) {
      if (this.flat[start+i].a === this.flat[start+i+1].a) phrases.push(usual.slice(i,i+2).join(' '));
    }
    const correction = this.unconfirmed === null ? [] : [dictationHint(this.words[this.unconfirmed])];
    return Array.from(new Set([...correction, ...phrases, ...names, ...usual, ...normalized, ...raw].filter(Boolean))).slice(0,100);
  }

  /**
   * Some recognizers clip the final vowel of قالا or drop the first sound.
   * Do not change single-word equality. At an opening only, two adjacent
   * anchors in the same verse allow the student to keep reciting. The missing
   * word is explicitly flagged until repeated or reviewed by the student.
   */
  private checkOpening(alternatives: string[], isFinal: boolean) {
    const at = this.position;
    const run = this.flat[at]?.a;
    if (at !== this.openingAt) {
      this.openingAt = at;
      this.openingTail = [];
    }
    if (run === undefined || this.flat[at-1]?.a === run || this.flat[at+2]?.a !== run ||
        normalizeArabic(this.words[at]) !== 'قالا') return;
    const second = normalizeArabic(this.words[at+1]);
    const third = normalizeArabic(this.words[at+2]);
    // Wait for the next uninterrupted pair, including when Android splits
    // them across turns. Do not look ahead for unrelated words or guess
    // from a single قال / قالوا. Prefer a literal spelling on any hypothesis.
    let candidate: { transcript:string; pos:number; verified:boolean; cursor:RecitationTranscriptCursor } | null = null;
    let tail: string[] = [];
    for (const transcript of alternatives.slice(0,5)) {
      const current = normalizeArabic(transcript).split(' ').filter(Boolean);
      if (!current.length) continue;
      let prefix = this.openingTail;
      if (prefix.length && current[0] === prefix[prefix.length-1]) prefix = prefix.slice(0,-1);
      const tokens = [...prefix, ...current];
      if (!tail.length) tail = tokens.slice(-3);
      for (let i=0; i+1<tokens.length; i++) {
        if (tokens[i] !== second || tokens[i+1] !== third || i+1 < prefix.length) continue;
        const prior = tokens[i-1];
        const exact = prior === 'قالا' || (prior === 'لا' && tokens[i-2] === 'قا');
        if (i && !exact && !['قال','قالوا','قاله','قلا','قالي'].includes(prior) &&
            !(prior === 'لا' && tokens[i-2] === 'قال')) continue;
        // Already heard anchors account for precisely two words. Feed only
        // the remainder into the normal matcher, with the original ASR cursor.
        const cursor = new RecitationTranscriptCursor();
        const engine = new WordByWordEngine(this.words, at+3);
        const offset = i+2-prefix.length;
        const rest = current.slice(offset).join(' ');
        if (rest) cursor.feed(engine,this.flat,this.indices,[{transcript:rest}],isFinal);
        if (!isFinal) {
          cursor.lastTranscript = current.join(' ');
          cursor.consumedTokens += offset;
        }
        const pos = engine.getState().pos;
        if (!candidate || (exact && !candidate.verified) || (exact === candidate.verified && pos > candidate.pos)) {
          candidate = {transcript,pos,verified:exact,cursor};
        }
        break;
      }
    }
    if (candidate) {
      this.unconfirmed = candidate.verified ? null : at;
      this.position = candidate.pos;
      this.lastHeard = candidate.transcript;
      this.cursor = candidate.cursor;
      this.openingTail = [];
    } else if (tail.length) {
      // Some services send only a short partial before the next chunk.
      // Keep just the suffix that can still contribute to this opening.
      this.openingTail = [second,'قا','قال','قالوا','قاله','قلا','قالي','لا'].includes(tail[tail.length-1])
        ? tail : [];
    }
  }

  accept({alternatives, isFinal}: RecognitionFrame) {
    // At a silent Android turn boundary forget only the transcript cursor.
    // The verified word position and an unfinished letter-name cluster survive.
    if (!alternatives.length) {
      if (this.cursor.lastTranscript && this.openingAt === this.position) {
        this.openingTail = this.cursor.lastTranscript.split(' ').slice(-3);
      }
      this.cursor.lastTranscript = '';
      this.cursor.consumedTokens = 0;
      return this.position;
    }
    const before = this.position;
    // A turn boundary may fall inside a word. Join only exact fragments,
    // leaving a bare قال insufficient for قالا.
    const carry = this.openingAt === before ? this.openingTail[this.openingTail.length-1] : undefined;
    if ((carry === 'قا' || carry === 'قال') && normalizeArabic(this.words[before] ?? '') === 'قالا') {
      alternatives = alternatives.map(value => {
        const [part,...rest] = normalizeArabic(value).split(' ');
        return carry + part === 'قالا' ? ['قالا', ...rest].join(' ') : value;
      });
    }
    const pending = this.unconfirmed;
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
    if (pending !== null) {
      // Only a corrected opening in a revised result or a separate repetition
      // can verify the dual. A later قال (7:24) must never verify it.
      const following = normalizeArabic(this.words[pending+1]);
      const verified = alternatives.slice(0,5).some(text => {
        const value = normalizeArabic(text).replace(/^(?:قا لا|قال ا)(?= |$)/u,'قالا');
        return value === 'قالا' || (value + ' ').startsWith('قالا ' + following + ' ');
      });
      if (verified) this.unconfirmed = null;
    }
    if (this.unconfirmed === null) this.checkOpening(alternatives, isFinal);
    return this.position;
  }
}

