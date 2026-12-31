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
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { normalizeArabic } from '@/utils/quranParser';
import { useSpeech, openNativeAppSettings } from '@/hooks/useSpeech';
import { dictateInAndroid } from '@/services/speechRecognition';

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
  cardKey?: string;
  enabled?: boolean;
  onComplete?: () => void;
}

export interface UseRecitationAnswerReturn {
  position: number;
  total: number;
  completed: boolean;
  isListening: boolean;
  native: boolean;
  detected: boolean;
  permissionDenied: boolean;
  openSettings: () => void;
  dictate: () => Promise<void>;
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

function matchesWord(expected: string, spoken: string): boolean {
  const target = normalizeWord(expected);
  const heard = normalizeWord(spoken);
  if (!target || !heard) return false;

  if (target === heard) return true;
  // Uthmani miniature alif is not always written in ordinary dictation.
  if (expected.includes('ٰ') && normalizeWord(expected.replace(/ٰ/g, 'ا')) === heard) return true;
  if (target.length >= 4 && /^(و|ف)/.test(target) && heard === target.slice(1)) return true;
  // Do not reveal a different Quran word on a one-letter substitution
  // (e.g. عليما / عظيما). Allow common differences in written long vowels.
  const longer = target.length > heard.length ? target : heard;
  const shorter = target.length > heard.length ? heard : target;
  if (shorter.length >= 4 && longer.length === shorter.length + 1) {
    for (let i = 1; i < longer.length; i++) {
      if (longer[i] === 'ا' && longer.slice(0, i) + longer.slice(i + 1) === shorter) return true;
    }
  }
  return false;
}

export function useRecitationAnswer({
  words,
  cardKey,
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
  const attempt = useRef(0);
  const inDialog = useRef(false);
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

  // A new microphone turn may start half-way through a passage. Keep the
  // matched prefix but forget the prior turn's recognizer cursor.
  const prepareTurn = useCallback(() => {
    if (!positionRef.current || positionRef.current >= wordsRef.current.length) {
      resetState();
      return;
    }
    clearMismatchTimer();
    lastTranscriptRef.current = '';
    lastConsumedTokenIdxRef.current = 0;
    consumedTranscriptPrefixRef.current = '';
    setLastHeard('');
    setLocalError(null);
  }, [clearMismatchTimer, resetState]);

  const handleTranscript = useCallback((heard: string) => {
    if (!activeRef.current || !enabledRef.current || !heard.trim()) return;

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
        if (previousExpected && normalizeWord(previousExpected) === matchedToken &&
            normalizeWord(expected) !== matchedToken) continue;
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
        if (!inDialog.current) void speech.stop();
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

  const wordSignature = (cardKey ?? '') + '\u0000' + words.join('\u0001');

  useLayoutEffect(() => {
    attempt.current++;
    inDialog.current = false;
    activeRef.current = false;
    void speech.stop();
    resetState();
    // The signature is intentional: callers may create a new array while
    // rendering the same card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordSignature]);

  useEffect(() => {
    if (!inDialog.current && speech.transcript) handleTranscript(speech.transcript);
  }, [speech.transcript, handleTranscript]);

  useEffect(() => {
    if (!speech.error || !activeRef.current || inDialog.current) return;
    setLocalError(speech.error);
    if (activeRef.current) setStatus('error');
  }, [speech.error]);

  const start = useCallback(async (): Promise<boolean> => {
    if (!enabledRef.current || wordsRef.current.length === 0) return false;

    const ticket = ++attempt.current;
    activeRef.current = false;
    await speech.stop();
    if (ticket !== attempt.current || !enabledRef.current) return false;
    inDialog.current = false;
    prepareTurn();
    setStatus('starting');
    activeRef.current = true;

    const started = await speech.start('ar-SA', {
      contextualStrings: wordsRef.current.slice(positionRef.current, positionRef.current + 300),
    });
    if (ticket !== attempt.current || !activeRef.current) return false;
    if (!started) {
      activeRef.current = false;
      setStatus(speech.isSupported ? 'error' : 'unsupported');
      return false;
    }
    setStatus('listening');
    return true;
  }, [prepareTurn, speech.isSupported, speech.start, speech.stop]);

  // A normal Stop requests the final Android result. A new card or a
  // manual reveal invalidates the attempt instead of scoring a late result.
  const stop = useCallback(async () => {
    const ticket = attempt.current;
    clearMismatchTimer();
    await speech.stop();
    if (ticket !== attempt.current || !activeRef.current || inDialog.current) return;
    handleTranscript(speech.transcriptRef.current || '');
    activeRef.current = false;
    if (positionRef.current < wordsRef.current.length) {
      setStatus('try_again');
      if (!lastTranscriptRef.current) setLocalError('لم يصل نص من الميكروفون. أعد المحاولة أو استخدم ميكروفون النظام.');
    }
  }, [clearMismatchTimer, speech.stop, speech.transcriptRef, handleTranscript]);

  const reset = useCallback(async () => {
    ++attempt.current;
    activeRef.current = false;
    inDialog.current = false;
    resetState();
    await speech.stop();
  }, [resetState, speech.stop]);

  const dictate = useCallback(async () => {
    if (!enabledRef.current || !wordsRef.current.length || inDialog.current) return;
    const ticket = ++attempt.current;
    activeRef.current = false;
    await speech.stop();
    if (ticket !== attempt.current || !enabledRef.current) return;
    inDialog.current = true;
    activeRef.current = true;
    prepareTurn();
    setStatus('starting');
    try {
      const result = await dictateInAndroid();
      if (ticket !== attempt.current || !enabledRef.current) return;
      if (result) handleTranscript(result);
      if (positionRef.current < wordsRef.current.length) {
        setStatus(result ? 'try_again' : 'idle');
        if (!result) setLocalError('لم يُرسل ميكروفون النظام أي كلمات. أعد المحاولة.');
      }
    } catch (error) {
      if (ticket === attempt.current) {
        setStatus('error');
        setLocalError((error as Error).message);
      }
    } finally {
      if (ticket === attempt.current) {
        activeRef.current = false;
        inDialog.current = false;
      }
    }
  }, [speech.stop, prepareTurn, handleTranscript]);

  useEffect(() => {
    if (!enabled) {
      ++attempt.current;
      activeRef.current = false;
      inDialog.current = false;
      void speech.stop();
    }
  }, [enabled, speech.stop]);

  useEffect(() => () => {
    ++attempt.current;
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
    error: localError || (status === 'error' ? speech.error : null),
    native: speech.providerType === 'native',
    detected: speech.detected,
    permissionDenied: speech.permissionState === 'denied',
    openSettings: () => { void openNativeAppSettings().catch(() => setLocalError('افتح إعدادات التطبيق واسمح باستخدام الميكروفون.')); },
    dictate,
    start,
    stop,
    reset,
  };
}
