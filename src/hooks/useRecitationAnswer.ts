import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ReviewStream, type RecognitionFrame } from '@/utils/recitation/reviewStream';
import { endsAtWaqf } from '@/utils/reviewText';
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
  runs?: number[];
  cardKey?: string;
  enabled?: boolean;
  onComplete?: () => void;
}

export interface UseRecitationAnswerReturn {
  position: number;
  total: number;
  completed: boolean;
  unconfirmed: number | null;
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

export function useRecitationAnswer({
  words, runs, cardKey, enabled = true, onComplete,
}: UseRecitationAnswerOptions): UseRecitationAnswerReturn {
  const speech = useSpeech();
  const stream = useRef<ReviewStream>(null!);
  const wordsRef = useRef(words);
  const runsRef = useRef(runs);
  const enabledRef = useRef(enabled);
  const onCompleteRef = useRef(onComplete);
  wordsRef.current = words;
  runsRef.current = runs;
  enabledRef.current = enabled;
  onCompleteRef.current = onComplete;

  const [position, setPosition] = useState(0);
  const [unconfirmed, setUnconfirmed] = useState<number | null>(null);
  const [status, setStatus] = useState<RecitationStatus>('idle');
  const [lastHeard, setLastHeard] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const activeRef = useRef(false);
  const attempt = useRef(0);
  const inDialog = useRef(false);
  const mismatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearMismatchTimer = useCallback(() => {
    if (mismatchTimerRef.current) clearTimeout(mismatchTimerRef.current);
    mismatchTimerRef.current = null;
  }, []);

  const resetState = useCallback(() => {
    clearMismatchTimer();
    stream.current = new ReviewStream(wordsRef.current, runsRef.current);
    setPosition(0);
    setUnconfirmed(null);
    setStatus('idle');
    setLastHeard('');
    setLocalError(null);
  }, [clearMismatchTimer]);

  // Process callbacks before React batches updates. Two finals may arrive
  // together or have identical words even though both were spoken.
  const receive = useCallback((frame: RecognitionFrame) => {
    if (!activeRef.current || !enabledRef.current) return;
    const engine = stream.current;
    const before = engine.position;
    const pending = engine.unconfirmed;
    const previousText = engine.lastHeard;
    const next = engine.accept(frame);
    if (!frame.alternatives.length) return;
    setLastHeard(engine.lastHeard);
    setUnconfirmed(engine.unconfirmed);
    if (next > before || pending !== engine.unconfirmed) {
      clearMismatchTimer();
      setPosition(next);
      setLocalError(null);
      if (next === wordsRef.current.length && engine.unconfirmed === null) {
        activeRef.current = false;
        setStatus('completed');
        if (!inDialog.current) void speech.stop();
        onCompleteRef.current?.();
      } else {
        setStatus(engine.unconfirmed === null ? 'correct' : 'try_again');
      }
    } else if (previousText !== engine.lastHeard) {
      setStatus('listening');
      clearMismatchTimer();
      mismatchTimerRef.current = setTimeout(() => {
        if (activeRef.current && engine === stream.current && engine.position === before) setStatus('try_again');
      }, 700);
    }
  }, [clearMismatchTimer, speech.stop]);

  const wordSignature = (cardKey ?? '') + '\u0000' + words.join('\u0001') + '\u0000' + (runs?.join(',') ?? '');
  useLayoutEffect(() => {
    attempt.current++;
    inDialog.current = false;
    activeRef.current = false;
    void speech.stop();
    resetState();
  }, [wordSignature, resetState, speech.stop]);

  useEffect(() => {
    if (!speech.error || !activeRef.current || inDialog.current) return;
    clearMismatchTimer();
    activeRef.current = false;
    setLocalError(speech.error);
    setStatus('error');
  }, [speech.error, clearMismatchTimer]);

  const start = useCallback(async (): Promise<boolean> => {
    if (!enabledRef.current || !wordsRef.current.length || inDialog.current) return false;
    const ticket = ++attempt.current;
    activeRef.current = false;
    clearMismatchTimer();
    await speech.stop();
    if (ticket !== attempt.current || !enabledRef.current) return false;
    if (stream.current.position >= wordsRef.current.length && stream.current.unconfirmed === null) resetState();
    stream.current.beginTurn();
    setLastHeard('');
    setLocalError(null);
    setStatus('starting');
    activeRef.current = true;
    const started = await speech.start('ar-SA', {
      contextualStrings: stream.current.hints(),
      nextTurnHints: () => stream.current.hints(),
      onRecognitionFrame: frame => {
        if (ticket !== attempt.current) return;
        const before = stream.current.position;
        receive(frame);
        const at = stream.current.position;
        if (activeRef.current && at > before && endsAtWaqf(wordsRef.current[at-1])) return 'waqf';
      },
    });
    if (ticket !== attempt.current || !activeRef.current) return false;
    if (!started) {
      activeRef.current = false;
      setStatus(speech.isSupported ? 'error' : 'unsupported');
      return false;
    }
    setStatus(prev => prev === 'starting' ? 'listening' : prev);
    return true;
  }, [resetState, receive, clearMismatchTimer, speech.isSupported, speech.start, speech.stop]);

  const stop = useCallback(async () => {
    const ticket = attempt.current;
    clearMismatchTimer();
    await speech.stop();
    if (ticket !== attempt.current || !activeRef.current || inDialog.current) return;
    const last = speech.transcriptRef.current;
    if (last && !stream.current.lastHeard) receive({alternatives:[last], isFinal:true});
    clearMismatchTimer();
    activeRef.current = false;
    if (stream.current.position < wordsRef.current.length || stream.current.unconfirmed !== null) {
      setStatus('try_again');
      if (!stream.current.lastHeard) setLocalError('لم يصل نص من الميكروفون. أعد المحاولة أو استخدم ميكروفون النظام.');
    }
  }, [clearMismatchTimer, speech.stop, speech.transcriptRef, receive]);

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
    stream.current.beginTurn();
    setLastHeard('');
    setLocalError(null);
    clearMismatchTimer();
    setStatus('starting');
    try {
      const result = await dictateInAndroid();
      if (ticket !== attempt.current || !enabledRef.current) return;
      if (result) receive({ alternatives:[result], isFinal:true });
      if (stream.current.position < wordsRef.current.length || stream.current.unconfirmed !== null) {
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
  }, [speech.stop, clearMismatchTimer, receive]);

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
    unconfirmed,
    completed: total > 0 && position >= total && unconfirmed === null,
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
