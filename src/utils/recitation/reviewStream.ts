import { WordByWordEngine } from './word-by-word-engine';
import { RecitationTranscriptCursor, type AlignWord } from './recitation-align';
import { muqattaatContextualStrings, getMuqattaatAlias } from './muqattaat';
import { normalizeArabic } from './quranHelpers';
import { dictationHint, endsAtWaqf } from '../reviewText';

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
  private pausePrefix = '';
  private pauseSpelling = '';
  private blockWidth = 0;
  private fragment = '';

  constructor(words: string[], runs?: number[]) {
    this.words = words;
    this.flat = words.map((word, i) => ({word, s: 0, a: runs?.[i] ?? 0}));
    this.indices = words.map((_, i) => i);
  }

  beginTurn() {
    this.cursor.reset();
    this.blockWidth = 0;
    this.pausePrefix = '';
    this.pauseSpelling = '';
    this.fragment = '';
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
    // A long ayah can contain several pauses before the next mic restart.
    // Include the words just after them even beyond the first 16 tokens.
    for (let i=1; i<raw.length && phrases.length<12; ++i) {
      if (!endsAtWaqf(raw[i-1]) || this.flat[start+i-1].a !== this.flat[start+i].a) continue;
      phrases.push(usual[i]);
      for (const n of [2,3]) {
        if (this.flat[start+i+n-1]?.a === this.flat[start+i].a) {
          phrases.push(usual.slice(i,i+n).join(' '));
        }
      }
    }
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

  private afterPause(at: number) {
    return at > 0 && at < this.words.length && this.flat[at-1].a === this.flat[at].a &&
      endsAtWaqf(this.words[at-1]);
  }

  // At a waqf Android can close a turn during the very first word back.
  // Remember only a strict prefix of that specific word. An unrelated
  // hypothesis, a stop or movement to another word invalidates the prefix.
  private rememberPause(before: number) {
    const at = this.position;
    if (at !== before) {
      this.fragment = '';
      this.pausePrefix = '';
      this.pauseSpelling = '';
    }
    if (!this.afterPause(at)) return;
    const tokens = normalizeArabic(this.lastHeard).split(' ');
    const last = tokens.at(-1) || '';
    const expected = normalizeArabic(this.words[at]);
    const spelling = normalizeArabic(dictationHint(this.words[at]));
    const tail = (last.length < expected.length && expected.startsWith(last)) ||
      (last.length < spelling.length && spelling.startsWith(last));
    const previous = normalizeArabic(this.words[at-1]);
    const written = normalizeArabic(dictationHint(this.words[at-1]));
    const followsMark = tokens.length > 1 && (tokens.at(-2) === previous || tokens.at(-2) === written);
    this.fragment = tail && (at === before || followsMark) ? last : '';
    if (at !== before && (last === previous || last === written) && tokens.length >= 2) {
      this.pausePrefix = tokens.join(' ');
      if (previous !== written) {
        this.pauseSpelling = [...tokens.slice(0,-1),last === written ? previous : written].join(' ');
      }
    }
  }

  accept({alternatives, isFinal}: RecognitionFrame) {
    // At a silent Android turn boundary forget only the transcript cursor.
    // The verified word position and an unfinished letter-name cluster survive.
    if (!alternatives.length) {
      if (this.cursor.lastTranscript && this.openingAt === this.position) {
        this.openingTail = this.cursor.lastTranscript.split(' ').slice(-3);
      }
      this.blockWidth = 0;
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
    const atPause = this.afterPause(before);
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
      let input = transcript;
      if (atPause) {
        const value = normalizeArabic(transcript);
        const [head,...rest] = value.split(' ');
        const expected = normalizeArabic(this.words[before]);
        const joined = this.fragment + head;
        if (this.fragment && head && (joined === expected ||
            joined === normalizeArabic(dictationHint(this.words[before])))) {
          input = [joined,...rest].join(' ');
        }
        // Some recognizers roll over without an end event and send just one
        // new word, occasionally the same word that began the old phrase.
        if (!rest.length && head === expected && cursor.consumedTokens > 1 &&
            cursor.lastTranscript.startsWith(head + ' ')) {
          cursor.reset();
        } else if (this.pausePrefix) {
          // A cumulative final may instead replay the entire old phrase.
          // Consume its verified prefix once, including repeated phrases.
          const prefix = [this.pausePrefix,this.pauseSpelling].find(p => p &&
            (value === p || value.startsWith(p+' ')));
          if (prefix) {
            cursor.lastTranscript = prefix;
            cursor.consumedTokens = prefix.split(' ').length;
          }
        }
      }
      const engine = new WordByWordEngine(this.words, before);
      cursor.feed(engine, this.flat, this.indices, [{transcript:input}], isFinal);
      // Android can report separate fixed-size partials without emitting
      // a segment event. Two such blocks must already have been observed.
      // In 6:158 "أو يأتي ربك" and "أو يأتي بعض" share their opening. A
      // revision or duplicate must not fill the next phrase: only a complete,
      // different block matching every next word of the same run qualifies.
      if (engine.getState().pos === before && this.blockWidth >= 3 &&
          this.flat[before-1]?.a === this.flat[before+this.blockWidth-1]?.a) {
        const previous = this.cursor.lastTranscript;
        const value = normalizeArabic(input);
        const block = value.split(' ');
        if (block.length === this.blockWidth && value !== previous &&
            previous.startsWith(block[0]+' '+block[1]+' ') &&
            block.every((w,i) => w === normalizeArabic(this.words[before+i]))) {
          cursor.reset();
          cursor.feed(engine, this.flat, this.indices, [{transcript:input}], isFinal);
        }
      }
      const next = engine.getState().pos;
      if (!selected || next > this.position) {
        this.position = next;
        this.lastHeard = transcript;
        selected = cursor;
      }
      if (this.position === this.words.length) break;
    }
    if (selected) {
      if (isFinal || selected.lastTranscript !== this.cursor.lastTranscript) {
        const width = this.position - before;
        this.blockWidth = !isFinal && width >= 3 && width <= 12 &&
          this.cursor.consumedTokens === width && selected.consumedTokens === width &&
          this.cursor.lastTranscript.split(' ').length === width &&
          selected.lastTranscript.split(' ').length === width ? width : 0;
      }
      this.cursor = selected;
    }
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
    if (selected) this.rememberPause(before);
    return this.position;
  }
}

