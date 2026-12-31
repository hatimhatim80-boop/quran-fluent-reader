/**
 * Answer-by-recitation matcher for memorization review.
 *
 * It deliberately follows the working Study Noor method:
 * - Arabic speech is continuous and cumulative.
 * - Only the next expected word is accepted.
 * - A transcript update may advance through several consecutive expected words.
 * - Arabic normalization and a small fuzzy tolerance absorb ordinary
 *   speech-recognition variation without changing the expected order.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeArabic } from '@/utils/quranParser';
import { useSpeech } from '@/hooks/useSpeech';

export type RecitationStatus =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'correct'
  | 'try_again'
  | 'completed'
  | 'error'
  | 'unsupported';

export interface UseRecitationAnswerOptions {
  words: string[];
  enabled?: boolean;
  onComplete?: () => void;
}

export interface UseRecitationAnswerReturn {
  position: number;
  total: number;
  completed: boolean;
  isListening: boolean;
  supported: boolean;
  status: RecitationStatus;
  lastHeard: string;
  error: string | null;
  start: () => Promise<boolean>;
  stop: () => Promise<void>;
  reset: () => Promise<void>;
}

type WordState = 'pending' | 'current' | 'correct' | 'error';

function normalizeWord(text: string): string {
  return normalizeArabic(text, 'aggressive').replace(/\s+/g, '');
}

function stripLeadingParticles(text: string): string {
  return text.replace(/^(?:و|ف|ل|ب|ك)+/, '');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const row = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j += 1) {
    let previous = row[0];
    row[0] = j;
    for (let i = 1; i <= m; i += 1) {
      const current = row[i];
      row[i] = a[i - 1] === b[j - 1]
        ? previous
        : Math.min(previous, row[i], row[i - 1]) + 1;
      previous = current;
    }
  }
  return row[m];
}

function matchesWord(expected: string, spoken: string): boolean {
  const target = normalizeWord(expected);
  const heard = normalizeWord(spoken);
  if (!target || !heard) return false;

  const targetWithoutParticle = stripLeadingParticles(target);
  const heardWithoutParticle = stripLeadingParticles(heard);

  if (
    heard === target ||
    heardWithoutParticle === target ||
    heard === targetWithoutParticle ||
    heardWithoutParticle === targetWithoutParticle
  ) return true;

  // Avoid making short stop-words match arbitrary longer recognizer output.
  if (targetWithoutParticle.length >= 4) {
    if (heard.includes(targetWithoutParticle) || heardWithoutParticle.includes(targetWithoutParticle)) return true;
    if (targetWithoutParticle.includes(heardWithoutParticle) && heardWithoutParticle.length >= 3) return true;
  }

  const tolerance = targetWithoutParticle.length >= 6 ? 2 : 1;
  return targetWithoutParticle.length >= 3 &&
    levenshtein(heardWithoutParticle, targetWithoutParticle) <= tolerance;
}

export function useRecitationAnswer({
  words,
  enabled = true,
  onComplete,
}: UseRecitationAnswerOptions): UseRecitationAnswerReturn {
  const speech = useSpeech();
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const [position, setPosition] = useState(0);
  const [wordStates, setWordStates] = useState<WordState[]>([]);
  const [status, setStatus] = useState<RecitationStatus>('idle');
  const [lastHeard, setLastHeard] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const positionRef = useRef(0);
  const activeRef = useRef(false);
  const lastTranscriptRef = useRef('');
  const lastConsumedTokenIdxRef = useRef(0);
  const consumedTranscriptPrefixRef = useRef('');
  const mismatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const makeInitialStates = useCallback((count: number): WordState[] => (
    Array.from({ length: count }, (_, index) => index === 0 ? 'current' : 'pending')
  ), []);

  const clearMismatchTimer = useCallback(() => {
    if (mismatchTimerRef.current) clearTimeout(mismatchTimerRef.current);
    mismatchTimerRef.current = null;
  }, []);

  const resetState = useCallback(() => {
    clearMismatchTimer();
    positionRef.current = 0;
    lastTranscriptRef.current = '';
    lastConsumedTokenIdxRef.current = 0;
    consumedTranscriptPrefixRef.current = '';
    setPosition(0);
    setWordStates(makeInitialStates(wordsRef.current.length));
    setStatus('idle');
    setLastHeard('');
    setLocalError(null);
  }, [clearMismatchTimer, makeInitialStates]);

  const handleTranscript = useCallback((heard: string) => {
    if (!activeRef.current || !heard.trim()) return;

    const heardNormalized = normalizeArabic(heard, 'aggressive');
    if (!heardNormalized || heardNormalized === lastTranscriptRef.current) return;
    lastTranscriptRef.current = heardNormalized;
    setLastHeard(heard);

    const currentPosition = positionRef.current;
    if (!wordsRef.current[currentPosition]) return;

    const heardTokens = heardNormalized.split(/\s+/).filter(Boolean);
    if (heardTokens.length === 0) return;

    // The native engine normally sends a cumulative transcript. If a device
    // sends a fresh short phrase instead, discard the old cursor and scan it
    // from the beginning so the word is not lost.
    const previousPrefix = consumedTranscriptPrefixRef.current;
    const cursorIsValid = previousPrefix.length > 0 &&
      (heardNormalized === previousPrefix || heardNormalized.startsWith(previousPrefix + ' '));
    const startIndex = cursorIsValid
      ? Math.min(Math.max(0, lastConsumedTokenIdxRef.current), heardTokens.length)
      : 0;

    // Consume every consecutive expected word present in this update. This is
    // important when a native final result contains several hidden words at
    // once; stopping after the first word would leave a correct answer stuck.
    const findMatch = (expected: string, previousExpected: string, fromIndex: number): number => {
      for (let index = fromIndex; index < heardTokens.length; index += 1) {
        let matchedTokenIndex = -1;
        if (matchesWord(expected, heardTokens[index])) {
          matchedTokenIndex = index;
        } else if (index + 1 < heardTokens.length &&
            matchesWord(expected, heardTokens[index] + heardTokens[index + 1])) {
          matchedTokenIndex = index + 1;
        }
        if (matchedTokenIndex < 0) continue;

        const matchedToken = heardTokens[matchedTokenIndex];
        // Do not advance when the recognizer is merely repeating the previous
        // word while the student has not yet said the current one.
        if (previousExpected && matchedToken) {
          const previousNormalized = normalizeWord(previousExpected);
          const currentNormalized = normalizeWord(expected);
          if (matchesWord(previousExpected, matchedToken) &&
              levenshtein(previousNormalized, currentNormalized) > 1) {
            continue;
          }
        }
        return matchedTokenIndex;
      }
      return -1;
    };

    let nextPosition = currentPosition;
    let searchIndex = startIndex;
    let lastMatchedTokenIndex = -1;
    while (nextPosition < wordsRef.current.length) {
      const expected = wordsRef.current[nextPosition];
      const previousExpected = nextPosition > 0 ? wordsRef.current[nextPosition - 1] : '';
      const matchedTokenIndex = findMatch(expected, previousExpected, searchIndex);
      if (matchedTokenIndex < 0) break;
      lastMatchedTokenIndex = matchedTokenIndex;
      searchIndex = matchedTokenIndex + 1;
      nextPosition += 1;
    }

    if (lastMatchedTokenIndex >= 0) {
      clearMismatchTimer();
      lastConsumedTokenIdxRef.current = lastMatchedTokenIndex + 1;
      consumedTranscriptPrefixRef.current = heardTokens.slice(0, lastMatchedTokenIndex + 1).join(' ');

      positionRef.current = nextPosition;
      setWordStates(previous => {
        const next = [...previous];
        for (let index = currentPosition; index < nextPosition; index += 1) next[index] = 'correct';
        if (nextPosition < wordsRef.current.length) next[nextPosition] = 'current';
        return next;
      });
      setPosition(nextPosition);
      setLocalError(null);

      if (nextPosition >= wordsRef.current.length) {
        activeRef.current = false;
        setStatus('completed');
        void speech.stop();
        onCompleteRef.current?.();
      } else {
        setStatus('correct');
      }
      return;
    }

    setStatus('listening');
    clearMismatchTimer();
    const expectedPosition = currentPosition;
    const transcriptAtSchedule = heardNormalized;
    mismatchTimerRef.current = setTimeout(() => {
      if (!activeRef.current ||
          positionRef.current !== expectedPosition ||
          lastTranscriptRef.current !== transcriptAtSchedule) return;
      setWordStates(previous => {
        const next = [...previous];
        next[expectedPosition] = 'error';
        return next;
      });
      setStatus('try_again');
    }, 700);
  }, [clearMismatchTimer, speech.stop]);

  const wordSignature = words.join('\u0001');

  useEffect(() => {
    activeRef.current = false;
    void speech.stop();
    resetState();
    // The signature is intentional: callers may create a new array while
    // rendering the same card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordSignature]);

  useEffect(() => {
    if (speech.transcript) handleTranscript(speech.transcript);
  }, [speech.transcript, handleTranscript]);

  useEffect(() => {
    if (!speech.error) return;
    setLocalError(speech.error);
    if (activeRef.current) setStatus('error');
  }, [speech.error]);

  const start = useCallback(async (): Promise<boolean> => {
    if (!enabledRef.current || wordsRef.current.length === 0) return false;

    activeRef.current = false;
    await speech.stop();
    resetState();
    setStatus('starting');
    activeRef.current = true;

    const started = await speech.start('ar-SA', {
      contextualStrings: wordsRef.current.slice(0, 300),
    });
    if (!started) {
      activeRef.current = false;
      setStatus(speech.isSupported ? 'error' : 'unsupported');
      return false;
    }
    setStatus('listening');
    return true;
  }, [resetState, speech.isSupported, speech.start, speech.stop]);

  const stop = useCallback(async (): Promise<void> => {
    activeRef.current = false;
    clearMismatchTimer();
    await speech.stop();
    setStatus('idle');
  }, [clearMismatchTimer, speech.stop]);

  const reset = useCallback(async (): Promise<void> => {
    activeRef.current = false;
    await speech.stop();
    resetState();
  }, [resetState, speech.stop]);

  useEffect(() => {
    if (!enabled && activeRef.current) void stop();
  }, [enabled, stop]);

  useEffect(() => () => {
    activeRef.current = false;
    clearMismatchTimer();
    void speech.stop();
  }, [clearMismatchTimer, speech.stop]);

  const total = words.length;
  return {
    position,
    total,
    completed: total > 0 && position >= total,
    isListening: speech.isListening && activeRef.current,
    supported: speech.isSupported,
    status,
    lastHeard,
    error: speech.error || localError,
    start,
    stop,
    reset,
  };
}
