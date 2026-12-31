/**
 * Thin React binding over the single speech engine (NoorSpeech, Android native).
 * No second implementation lives here: everything is delegated to
 * `@/services/speechRecognition`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { showSpeechSettings, describeSpeechUnavailable, getSpeechProvider, type QuranSpeechRecognitionProvider, type RecognitionOptions } from '@/services/speechRecognition';

export type SpeechProviderType = 'native' | 'web' | 'none';
export type PermissionState = 'prompt' | 'granted' | 'denied' | 'unknown';

export interface UseSpeechReturn {
  start: (lang?: string, options?: RecognitionOptions) => Promise<boolean>;
  stop: () => Promise<void>;
  transcript: string;
  transcriptRef: React.RefObject<string>;
  isListening: boolean;
  detected: boolean;
  isSupported: boolean;
  permissionState: PermissionState;
  error: string | null;
  providerType: SpeechProviderType;
}

export async function openNativeAppSettings(): Promise<void> { await showSpeechSettings(); }

export function useSpeech(): UseSpeechReturn {
  const providerRef = useRef<QuranSpeechRecognitionProvider | null>(null);
  const transcriptRef = useRef('');
  const attempt = useRef(0);
  const [transcript, setTranscript] = useState('');
  const [detected, setDetected] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [providerType, setProviderType] = useState<SpeechProviderType>('none');
  const [permissionState, setPermissionState] = useState<PermissionState>('unknown');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const provider = await getSpeechProvider();
      if (cancelled || providerRef.current) return;
      providerRef.current = provider;
      setProviderType(provider.id);
      setPermissionState(await provider.checkPermission());
    })();
    return () => { cancelled = true; attempt.current++; void providerRef.current?.dispose(); providerRef.current = null; };
  }, []);

  const start = useCallback(async (lang = 'ar-SA', options: RecognitionOptions = {}) => {
    const ticket = ++attempt.current;
    setDetected(false);
    setError(null);
    const provider = providerRef.current || (await getSpeechProvider());
    if (ticket !== attempt.current) return false;
    providerRef.current = provider;
    setProviderType(provider.id);
    // Never fail silently: say why the engine cannot listen.
    if (provider.id === 'none' || !(await provider.isAvailable())) {
      setError(describeSpeechUnavailable(provider));
      return false;
    }

    if (ticket !== attempt.current) return false;
    let permission = await provider.checkPermission();
    if (ticket !== attempt.current) return false;
    if (permission !== 'granted') permission = await provider.requestPermission();
    if (ticket !== attempt.current) return false;
    setPermissionState(permission);
    if (permission !== 'granted') {
      setError('إذن الميكروفون غير ممنوح. اسمح باستخدام الميكروفون ثم أعد المحاولة.');
      return false;
    }

    setError(null);
    transcriptRef.current = '';
    setTranscript('');
    const started = await provider.startListening(lang, {
      onSpeechDetected: () => setDetected(true),
      onPartialResult: text => { setDetected(true); transcriptRef.current = text; setTranscript(text); },
      onFinalResult: text => { transcriptRef.current = text; setTranscript(text); setIsListening(false); },
      onStateChange: state => setIsListening(state === 'listening'),
      onError: message => setError(message),
    }, options);
    if (ticket !== attempt.current) return false;
    setIsListening(started);
    if (!started) setError(previous => previous || 'تعذّر تشغيل التعرف الصوتي. تحقق من الميكروفون ثم أعد المحاولة.');
    return started;
  }, []);

  const stop = useCallback(async () => {
    ++attempt.current;
    await providerRef.current?.stopListening();
    setIsListening(false);
  }, []);

  return {
    start,
    stop,
    transcript,
    transcriptRef,
    isListening,
    detected,
    isSupported: providerType !== 'none',
    permissionState,
    error,
    providerType,
  };
}
