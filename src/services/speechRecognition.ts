/**
 * The single speech-recognition path in this project.
 *
 * Android uses the in-app NoorSpeech plugin. Browser sessions use Web Speech.
 * Each mounted hook owns its callbacks, with one active recorder at a time.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export type MicState = 'idle' | 'requestingPermission' | 'listening' | 'processing' | 'completed' | 'permissionDenied' | 'unavailable' | 'error';
export type RecognizerLifecycle = 'idle' | 'starting' | 'listening' | 'restarting' | 'stopping' | 'processing';
export type PermissionResult = 'granted' | 'denied' | 'prompt';
export type NetworkRequirement = 'required' | 'optional' | 'unknown';

export interface RecognitionCallbacks {
  onSpeechDetected?: () => void;
  onPartialResult?: (text: string) => void;
  onFinalResult?: (text: string) => void;
  onStateChange?: (state: MicState) => void;
  onError?: (message: string, technical?: unknown) => void;
}

export interface RecognitionOptions {
  /** Raw turns preserve segment boundaries, revised partials and repeated words. */
  onRecognitionFrame?: (frame: import('@/utils/recitation/reviewStream').RecognitionFrame) => void | 'waqf';
  /** Quran words/phrases that bias the native recognizer towards the recited text. */
  contextualStrings?: string[];
  nextTurnHints?: () => string[];
}

export interface LanguageCheck { lang: string; supported: boolean; substituted: boolean }

export interface QuranSpeechRecognitionProvider {
  readonly id: 'native' | 'web' | 'none';
  readonly name: string;
  readonly networkRequirement: NetworkRequirement;
  /** Arabic explanation (with a diagnostic cause) set when isAvailable() is false. */
  readonly unavailableReason?: string;
  isAvailable(): Promise<boolean>;
  checkPermission(): Promise<PermissionResult>;
  requestPermission(): Promise<PermissionResult>;
  resolveLanguage(preferred: string): Promise<LanguageCheck>;
  startListening(lang: string, callbacks: RecognitionCallbacks, options?: RecognitionOptions): Promise<boolean>;
  stopListening(): Promise<void>;
  dispose(): Promise<void>;
}

let activeProvider: object | null = null;
const acquire = (provider: object) => activeProvider === null && (activeProvider = provider) === provider;
const release = (provider: object) => { if (activeProvider === provider) activeProvider = null; };
const split = (text: string) => text.trim().split(/\s+/).filter(Boolean);

export function mergeTranscript(base: string, addition: string): string {
  const previous = split(base);
  const next = split(addition);
  for (let overlap = Math.min(previous.length, next.length); overlap > 0; overlap--) {
    if (previous.slice(-overlap).join(' ') === next.slice(0, overlap).join(' ')) {
      return [...previous, ...next.slice(overlap)].join(' ');
    }
  }
  return [...previous, ...next].join(' ');
}

const unavailableMessage = 'التعرف الصوتي غير متاح حاليًا — يمكنك التسميع لنفسك واعتماد الحفظ يدويًا.';
const startErrorMessage = 'تعذّر تشغيل الميكروفون — أعد المحاولة.';
const noPartialMessage = 'لم تصل نتيجة من خدمة التعرف. جرّب التسميع بميكروفون النظام.';
const NO_PARTIAL_TIMEOUT_MS = 18000;
const STOP_GUARD_MS = 3500;

/** Android SpeechRecognizer error codes, mapped to text the reciter can act on. */
const androidErrorText: Record<string, string> = {
  '1': 'انتهت مهلة الاتصال بخدمة التعرف — تحقق من الإنترنت.',
  '2': 'خدمة التعرف تحتاج اتصال إنترنت — شغّل الإنترنت ثم أعد المحاولة.',
  '3': 'تعذّر تسجيل الصوت من الميكروفون.',
  '4': 'خطأ من خدمة التعرف — أعد المحاولة.',
  '5': 'خطأ داخلي في خدمة التعرف — أعد المحاولة.',
  '6': 'لم يُسمع أي صوت — اقترب من الميكروفون وأعد المحاولة.',
  '7': 'لم يُتعرَّف على أي كلام — أعد التسميع بصوت أوضح.',
  '8': 'خدمة التعرف مشغولة بتطبيق آخر — أغلقه ثم أعد المحاولة.',
  '9': 'إذن الميكروفون غير ممنوح — امنح الإذن من إعدادات التطبيق.',
  '12': 'اللغة العربية غير مثبَّتة في خدمة التعرف — ثبّتها من إعدادات الصوت في الهاتف.',
  '13': 'حزمة اللغة العربية غير متاحة على الجهاز — نزّلها من إعدادات التعرف الصوتي.',
  '11': 'انقطع الاتصال بخدمة التعرف — أعد المحاولة.',
  '10': 'طلبات كثيرة على خدمة التعرف — انتظر قليلًا ثم أعد المحاولة.',
  TOO_MANY_REQUESTS: 'طلبات كثيرة على خدمة التعرف. انتظر قليلًا ثم أعد المحاولة.',
  AUDIO: 'تعذّر تسجيل الصوت من الميكروفون.',
  CLIENT: 'تعذّر بدء خدمة الميكروفون على الجهاز — أغلق المحاولة وأعدها.',
  INSUFFICIENT_PERMISSIONS: 'إذن الميكروفون غير ممنوح — امنحه من إعدادات التطبيق.',
  LANGUAGE_NOT_SUPPORTED: 'اللغة العربية غير مثبَّتة في خدمة التعرف — ثبّتها من إعدادات الهاتف.',
  LANGUAGE_UNAVAILABLE: 'حزمة اللغة العربية غير متاحة على الجهاز — نزّلها من إعدادات التعرف الصوتي.',
  NETWORK: 'خدمة التعرف تحتاج اتصال إنترنت — شغّل الإنترنت ثم أعد المحاولة.',
  NETWORK_TIMEOUT: 'انتهت مهلة الاتصال بخدمة التعرف — تحقق من الإنترنت.',
  NO_MATCH: 'لم يُتعرَّف على أي كلام — أعد التسميع بصوت أوضح.',
  RECOGNIZER_BUSY: 'خدمة التعرف مشغولة — أوقف التطبيقات التي تستخدم الميكروفون ثم أعد المحاولة.',
  SERVER: 'حدث خطأ في خدمة التعرف الصوتي — أعد المحاولة.',
  SERVER_DISCONNECTED: 'انقطع الاتصال بخدمة التعرف — أعد المحاولة.',
  SERVICE_NOT_AVAILABLE: 'خدمة التعرف الصوتي غير مثبَّتة على الجهاز.',
  SPEECH_TIMEOUT: 'لم يُسمع أي صوت — اقترب من الميكروفون وأعد المحاولة.',
};

function nativeErrorMessage(error: unknown): string {
  const raw = error as { code?: unknown; error?: unknown; message?: unknown } | undefined;
  const code = String(raw?.code ?? raw?.error ?? '').trim();
  if (androidErrorText[code]) return androidErrorText[code];
  const message = String(raw?.message || error || '').toLowerCase();
  const embedded = message.match(/\b(\d{1,2})\b/)?.[1];
  if (embedded && androidErrorText[embedded]) return androidErrorText[embedded];
  if (/permission/.test(message)) return androidErrorText['9'];
  if (/language/.test(message)) return androidErrorText['12'];
  return /network|unavailable|not available|no match|service/.test(message) ? unavailableMessage : startErrorMessage;
}

interface NoorSpeechPlugin {
  available(): Promise<{ available: boolean; onDeviceAvailable?: boolean; sdk?: number }>;
  dictate(): Promise<{ text: string }>;
  openSettings(): Promise<void>;
  checkMicPermission(): Promise<{ microphone: string }>;
  requestMicPermission(): Promise<{ microphone: string }>;
  updateReviewHints?(options: {contextualStrings: string[]}): Promise<void>;
  start(options: { language: string; contextualStrings?: string[]; preferOffline?: boolean; continuousReview?: boolean }): Promise<void>;
  stop(): Promise<void>;
  forceStop(): Promise<void>;
  getLastPartialResult(): Promise<{ text: string }>;
  addListener(event: string, handler: (data: Record<string, unknown>) => void): Promise<{ remove: () => void }>;
  removeAllListeners(): Promise<void>;
}

let noorPlugin: NoorSpeechPlugin | null = null;
// Capacitor exposes a Proxy for every method name, including "then".
// Never await that proxy or return it from an async function: Promise
// assimilation invokes NoorSpeech.then() and the tap never reaches Android.
function getNoorPlugin(): NoorSpeechPlugin {
  return noorPlugin ??= registerPlugin<NoorSpeechPlugin>('NoorSpeech');
}

export async function showSpeechSettings() {
  await getNoorPlugin().openSettings();
}

export async function dictateInAndroid(): Promise<string> {
  const owner = {};
  if (!acquire(owner)) throw new Error(androidErrorText['8']);
  try {
    const { text } = await getNoorPlugin().dictate();
    return text?.trim() || '';
  } catch (error) {
    const message = String((error as Error)?.message);
    if (message.includes('CANCELLED')) return '';
    throw new Error('تعذّر فتح ميكروفون النظام. تحقق من تفعيل خدمة التعرّف على الكلام في أندرويد.');
  } finally { release(owner); }
}

class NoorNativeProvider implements QuranSpeechRecognitionProvider {
  readonly id = 'native' as const;
  readonly name = 'التعرف الصوتي الأصلي في أندرويد';
  readonly networkRequirement: NetworkRequirement = 'optional';
  private callbacks: RecognitionCallbacks = {};
  private listeners: { remove: () => void }[] = [];
  private lifecycle: RecognizerLifecycle = 'idle';
  private committed = '';
  private interim = '';
  private stopRequested = false;
  private finalDelivered = false;
  private gotPartial = false;
  private finished = Promise.resolve();
  private resolveFinished: () => void = () => {};
  private partialTimer: ReturnType<typeof setTimeout> | null = null;
  private guardTimer: ReturnType<typeof setTimeout> | null = null;

  unavailableReason = '';

  /**
   * Asks the native engine directly. The Capacitor header check is only used
   * to explain a failure, never to skip the call: the tap must always reach
   * the plugin when it exists.
   */
  async isAvailable() {
    const platform = Capacitor.getPlatform();
    if (!Capacitor.isNativePlatform()) {
      this.unavailableReason = `محرك التسميع الأصلي يعمل داخل تطبيق أندرويد فقط. [التشخيص: المنصة ${platform}]`;
      return false;
    }
    const registered = Capacitor.isPluginAvailable('NoorSpeech');
    try {
      const result = await getNoorPlugin().available();
      console.log('[speech/noor] available():', JSON.stringify(result));
      if (result.available === true) { this.unavailableReason = ''; return true; }
      this.unavailableReason = 'خدمة التعرف الصوتي في أندرويد غير متاحة على هذا الهاتف — ثبّت أو فعّل تطبيق Google (أو «خدمات الكلام من Google») ثم أعد المحاولة. '
        + `[التشخيص: NoorSpeech مسجّل، available=false، SDK ${result.sdk ?? '؟'}]`;
      return false;
    } catch (error) {
      console.error('[speech/noor] availability failed', error);
      const detail = String((error as { message?: unknown })?.message ?? error).slice(0, 160);
      this.unavailableReason = registered
        ? `تعذّر الاتصال بمحرك التسميع الأصلي — أغلق التطبيق وافتحه ثم أعد المحاولة. [التشخيص: NoorSpeech مسجّل، ${detail}]`
        : `محرك التسميع الأصلي غير مسجّل داخل هذه النسخة من التطبيق — ثبّت أحدث ملف APK. [التشخيص: NoorSpeech غير مسجّل، المنصة ${platform}، ${detail}]`;
      return false;
    }
  }
  private normalize(value: string): PermissionResult {
    return value === 'granted' ? 'granted' : value === 'denied' ? 'denied' : 'prompt';
  }
  async checkPermission(): Promise<PermissionResult> {
    try { return this.normalize((await getNoorPlugin().checkMicPermission()).microphone); }
    catch (error) { console.error('[speech/noor] permission check failed', error); return 'prompt'; }
  }
  async requestPermission(): Promise<PermissionResult> {
    try { return this.normalize((await getNoorPlugin().requestMicPermission()).microphone); }
    catch (error) { console.error('[speech/noor] permission request failed', error); return 'denied'; }
  }
  async resolveLanguage(preferred: string): Promise<LanguageCheck> {
    const lang = preferred.toLowerCase().startsWith('ar') ? preferred : 'ar-SA';
    return { lang, supported: true, substituted: lang !== preferred };
  }

  private emit() { this.callbacks.onPartialResult?.(mergeTranscript(this.committed, this.interim)); }
  private markListening() {
    if (this.finalDelivered || this.stopRequested) return;
    if (this.lifecycle !== 'listening') this.callbacks.onStateChange?.('listening');
    this.lifecycle = 'listening';
  }

  async startListening(language: string, callbacks: RecognitionCallbacks, options: RecognitionOptions = {}): Promise<boolean> {
    if (this.lifecycle !== 'idle' || !acquire(this)) return false;
    this.lifecycle = 'starting';
    this.finished = new Promise<void>(resolve => { this.resolveFinished = resolve; });
    this.callbacks = callbacks;
    this.committed = '';
    this.interim = '';
    this.stopRequested = false;
    this.finalDelivered = false;
    this.gotPartial = false;
    try {
      const plugin = getNoorPlugin();
      if (this.finalDelivered || this.stopRequested) { await this.finish(); return false; }
      const current = () => this.callbacks === callbacks && !this.finalDelivered;
      // Prepare the next words as the marked word is recognized, before
      // Android ends the turn. Never interrupt a running recognition request.
      let lastHints = '';
      const prepareNext = () => {
        if (!current() || !options.nextTurnHints || this.stopRequested) return;
        const contextualStrings = options.nextTurnHints();
        const key = contextualStrings.join('\n');
        if (lastHints === key) return;
        lastHints = key;
        void plugin.updateReviewHints?.({contextualStrings})?.catch(() => {
          if (lastHints === key) lastHints = '';
        });
      };
      const frame = (data: Record<string,unknown>, text: string, isFinal: boolean) => {
        if (!current() || !options.onRecognitionFrame) return;
        const alternatives = Array.isArray(data.alternatives) ? data.alternatives : [];
        const hypotheses = [...new Set([text, ...alternatives.filter((s): s is string => typeof s === 'string')])];
        const boundary = options.onRecognitionFrame({alternatives:hypotheses.slice(0,5),isFinal});
        if (boundary === 'waqf') prepareNext();
      };
      this.listeners = [
        await plugin.addListener('partialResults', data => {
          const text = String(data?.text || '');
          if (!text || !current()) return;
          this.gotPartial = true;
          this.clearPartialTimer();
          this.markListening();
          this.interim = text;
          this.emit();
          frame(data, text, false);
        }),
        await plugin.addListener('segmentResults', data => {
          const text = String(data?.text || '');
          if (!text || !current()) return;
          this.gotPartial = true;
          this.clearPartialTimer();
          this.markListening();
          this.committed = mergeTranscript(this.committed, text);
          this.interim = '';
          this.emit();
          frame(data, text, true);
        }),
        // Proves Android's recognizer actually owns the microphone.
        await plugin.addListener('audioLevel', () => { if (current()) this.markListening(); }),
        await plugin.addListener('listeningState', data => {
          if (!current()) return;
          if (data?.state === 'restarting' || data?.state === 'phraseEnd' || data?.state === 'newPhrase') {
            // End-of-speech is not yet a new turn: a final can still arrive.
            // Prepare the next words early, without discarding that cursor.
            if (data.state !== 'phraseEnd') options.onRecognitionFrame?.({ alternatives:[], isFinal:true });
            if (data.state !== 'newPhrase') prepareNext();
            return;
          }
          if (data?.state === 'speaking') {
            this.callbacks.onSpeechDetected?.();
            // A recognizer can withhold all text until the speaker pauses.
            this.clearPartialTimer();
          }
          if (data?.state === 'stopped') {
            if (!this.stopRequested && options.onRecognitionFrame) {
              callbacks.onError?.('توقف الاستماع. يمكنك المتابعة من الكلمة التي وصلت إليها.');
            }
            if (this.stopRequested || options.onRecognitionFrame) void this.finish();
            return;
          }
          this.markListening();
        }),
        await plugin.addListener('error', event => {
          if (!current()) return;
          console.error('[speech/noor] recognizer error', JSON.stringify(event));
          if (this.finalDelivered) return;
          if (this.lifecycle === 'starting') { void this.failStart(event); return; }
          if (!this.stopRequested) this.callbacks.onError?.(nativeErrorMessage(event), event);
          void this.finish();
        }),
      ];
      if (this.finalDelivered || this.stopRequested) { await this.clearListeners(); await this.finish(); return false; }
      await plugin.start({
        language: language.toLowerCase().startsWith('ar') ? language : 'ar-SA',
        contextualStrings: (options.contextualStrings || []).filter(Boolean).slice(0, options.onRecognitionFrame ? 100 : 300),
        continuousReview: !!options.onRecognitionFrame,
      });
      if (this.finalDelivered || this.stopRequested) return false;
      this.markListening();
      this.clearPartialTimer();
      // Continuous review has its own native per-turn watchdog.
      if (options.onRecognitionFrame) return true;
      this.partialTimer = setTimeout(() => {
        if (this.finalDelivered || this.gotPartial) return;
        this.callbacks.onError?.(noPartialMessage);
        void this.stopListening();
      }, NO_PARTIAL_TIMEOUT_MS);
      return true;
    } catch (error) {
      await this.failStart(error);
      return false;
    }
  }

  private clearPartialTimer() { if (this.partialTimer) clearTimeout(this.partialTimer); this.partialTimer = null; }
  private clearTimers() { this.clearPartialTimer(); if (this.guardTimer) clearTimeout(this.guardTimer); this.guardTimer = null; }
  private async clearListeners() {
    const listeners = this.listeners.splice(0);
    for (const listener of listeners) { try { await listener.remove(); } catch { /* already gone */ } }
  }
  private async forceStopAndFinish() {
    this.stopRequested = true;
    try { await getNoorPlugin().forceStop(); } catch (error) { console.error('[speech/noor] forceStop failed', error); }
    await this.finish();
  }
  /** The single termination path: runs at most once per attempt. */
  private async finish() {
    if (this.finalDelivered) return;
    this.finalDelivered = true;
    this.lifecycle = 'processing';
    this.clearTimers();
    try {
      const last = await getNoorPlugin().getLastPartialResult();
      if (last?.text && !this.interim && !this.committed) this.interim = String(last.text);
    } catch { /* keep what we already have */ }
    const result = mergeTranscript(this.committed, this.interim).trim();
    await this.clearListeners();
    this.lifecycle = 'idle';
    release(this);
    this.callbacks.onStateChange?.('completed');
    this.callbacks.onFinalResult?.(result);
    this.resolveFinished();
  }
  private async failStart(error: unknown) {
    if (this.finalDelivered) return;
    console.error('[speech/noor] start failed', error);
    this.finalDelivered = true;
    this.clearTimers();
    await this.clearListeners();
    this.lifecycle = 'idle';
    release(this);
    this.callbacks.onError?.(nativeErrorMessage(error), error);
    this.callbacks.onStateChange?.('error');
    this.resolveFinished();
  }
  async stopListening() {
    if (this.lifecycle === 'idle' || this.finalDelivered || this.stopRequested) return this.finished;
    this.stopRequested = true;
    this.lifecycle = 'stopping';
    this.callbacks.onStateChange?.('processing');
    this.clearPartialTimer();
    this.guardTimer = setTimeout(() => { void this.forceStopAndFinish(); }, STOP_GUARD_MS);
    try { await getNoorPlugin().stop(); }
    catch { await this.forceStopAndFinish(); }
    await this.finished;
  }
  async dispose() {
    this.callbacks = {};
    if (this.lifecycle === 'idle' || this.finalDelivered) return this.finished;
    await this.forceStopAndFinish();
    await this.finished;
  }
}

/**
 * Browser fallback using the same Web Speech API flow as Study Noor.
 * It keeps the native Android provider as the preferred path, but makes the
 * recitation feature usable when the page is opened in Chrome or when the
 * native plugin is unavailable.
 */
type BrowserSpeechRecognition = any;

function getBrowserSpeechRecognition(): BrowserSpeechRecognition | null {
  if (typeof window === 'undefined') return null;
  const root = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognition;
    webkitSpeechRecognition?: BrowserSpeechRecognition;
  };
  return root.SpeechRecognition || root.webkitSpeechRecognition || null;
}

class WebSpeechProvider implements QuranSpeechRecognitionProvider {
  readonly id = 'web' as const;
  readonly name = 'التعرف الصوتي في المتصفح';
  readonly networkRequirement: NetworkRequirement = 'required';

  private callbacks: RecognitionCallbacks = {};
  private recognition: BrowserSpeechRecognition | null = null;
  private onFrame?: RecognitionOptions['onRecognitionFrame'];
  private running = false;
  private stopRequested = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  async isAvailable() {
    return !!getBrowserSpeechRecognition();
  }

  // Browsers do not expose a reliable microphone permission query here.
  // The permission prompt is triggered by recognition.start().
  async checkPermission(): Promise<PermissionResult> { return 'prompt'; }
  async requestPermission(): Promise<PermissionResult> { return 'granted'; }
  async resolveLanguage(preferred: string): Promise<LanguageCheck> {
    const lang = preferred.toLowerCase().startsWith('ar') ? preferred : 'ar-SA';
    return { lang, supported: true, substituted: lang !== preferred };
  }

  private scheduleRestart(language: string) {
    if (!this.running || this.stopRequested || this.restartTimer) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.running && !this.stopRequested) this.openRecognition(language);
    }, this.onFrame ? 75 : 250);
  }

  private openRecognition(language: string) {
    const SR = getBrowserSpeechRecognition();
    if (!SR || !this.running || this.stopRequested) return;

    try {
      const rec: BrowserSpeechRecognition = new SR();
      rec.lang = language.toLowerCase().startsWith('ar') ? language : 'ar-SA';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = this.onFrame ? 5 : 3;

      rec.onstart = () => this.callbacks.onStateChange?.('listening');
      rec.onresult = (event: any) => {
        if (rec !== this.recognition || this.stopRequested || !this.running) return;
        const count = event?.results?.length ?? 0;
        for (let i=event.resultIndex ?? Math.max(0,count-1); i<count; i++) {
          const result = event.results[i];
          if (!result?.length) continue;
          const alternatives = Array.from(result as ArrayLike<{transcript:string}>)
            .map(item=>item.transcript?.trim()).filter(Boolean).slice(0,5);
          if (!alternatives.length) continue;
          this.callbacks.onPartialResult?.(alternatives[0]);
          this.onFrame?.({alternatives, isFinal:!!result.isFinal});
          if (rec !== this.recognition) return;
        }
      };
      rec.onerror = (event: any) => {
        if (rec !== this.recognition) return;
        const error = String(event?.error || 'unknown');
        if (!this.running || this.stopRequested) return;
        if (error === 'no-speech' || error === 'aborted') {
          this.scheduleRestart(language);
          return;
        }
        if (error === 'not-allowed' || error === 'service-not-allowed') {
          this.running = false;
          this.callbacks.onError?.('إذن الميكروفون مرفوض. اسمح بالميكروفون من إعدادات المتصفح أو التطبيق.');
          this.callbacks.onStateChange?.('permissionDenied');
          release(this);
          return;
        }
        this.running = false;
        this.callbacks.onError?.('خطأ في التعرف الصوتي: ' + error);
        this.callbacks.onStateChange?.('error');
        release(this);
      };
      rec.onend = () => {
        if (this.recognition !== rec) return;
        this.recognition = null;
        this.onFrame?.({alternatives:[], isFinal:true});
        if (this.running && !this.stopRequested) {
          this.scheduleRestart(language);
        } else {
          release(this);
          this.callbacks.onStateChange?.('completed');
        }
      };

      this.recognition = rec;
      rec.start();
    } catch (error) {
      this.recognition = null;
      if (this.running && !this.stopRequested) {
        this.callbacks.onError?.('تعذّر تشغيل التعرف الصوتي. أعد المحاولة.');
      }
      this.running = false;
      release(this);
    }
  }

  async startListening(language: string, callbacks: RecognitionCallbacks, options: RecognitionOptions = {}): Promise<boolean> {
    const SR = getBrowserSpeechRecognition();
    if (!SR || !acquire(this)) return false;
    this.callbacks = callbacks;
    this.onFrame = options.onRecognitionFrame;
    this.running = true;
    this.stopRequested = false;
    this.openRecognition(language);
    return !!this.recognition;
  }

  async stopListening() {
    this.stopRequested = true;
    this.running = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const rec = this.recognition;
    this.recognition = null;
    try { rec?.stop(); } catch { /* already stopped */ }
    release(this);
  }

  async dispose() {
    await this.stopListening();
    this.callbacks = {};
  }
}

/** Used off-Android: the UI stays honest instead of pretending to listen. */
class NoProvider implements QuranSpeechRecognitionProvider {
  readonly id = 'none' as const;
  readonly name = 'غير متاح';
  readonly networkRequirement: NetworkRequirement = 'unknown';
  async isAvailable() { return false; }
  async checkPermission(): Promise<PermissionResult> { return 'denied'; }
  async requestPermission(): Promise<PermissionResult> { return 'denied'; }
  async resolveLanguage(preferred: string): Promise<LanguageCheck> { return { lang: preferred, supported: false, substituted: false }; }
  async startListening() { return false; }
  async stopListening() {}
  async dispose() {}
}

const browserUnsupportedMessage = 'التسميع الصوتي غير مدعوم في هذا المتصفح — افتح تطبيق أندرويد أو متصفح Chrome. [التشخيص: لا يوجد SpeechRecognition في المتصفح]';


/**
 * Inside the Android app the native engine is always the provider: whether it
 * can listen is decided (and explained) when the reciter taps, not by an
 * earlier probe that may not have finished. A missing engine is never cached,
 * so the next tap asks again.
 */
export async function getSpeechProvider(): Promise<QuranSpeechRecognitionProvider> {
  if (Capacitor.isNativePlatform()) return new NoorNativeProvider();
  const web = new WebSpeechProvider();
  if (await web.isAvailable()) return web;
  return new NoProvider();
}

/** Why recitation cannot start right now, in words the reciter can act on. */
export function describeSpeechUnavailable(provider: QuranSpeechRecognitionProvider): string {
  if (provider.id === 'none') return browserUnsupportedMessage;
  return provider.unavailableReason || unavailableMessage;
}

export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

export interface SpeechDiagnostics {
  platform: string;
  native: boolean;
  provider: string;
  pluginAvailable: string;
  pluginVersion: string;
  permissionBefore: string;
  permissionAfter: string;
  languages: string;
  online: boolean;
}

/** On-device check: every step reported, nothing swallowed. */
export async function runSpeechDiagnostics(): Promise<SpeechDiagnostics> {
  const native = Capacitor.isNativePlatform();
  const provider = await getSpeechProvider();
  const report: SpeechDiagnostics = {
    platform: Capacitor.getPlatform(),
    native,
    provider: provider.id,
    pluginAvailable: native ? 'غير مسجّلة داخل APK — ثبّت النسخة الجديدة' : 'المحرك الأصلي يعمل على الهاتف فقط',
    pluginVersion: 'NoorSpeech (محرك أندرويد الأصلي)',
    permissionBefore: 'غير مفحوص',
    permissionAfter: 'غير مطلوب',
    languages: native ? 'غير قابل للفحص' : 'ar-SA على الهاتف فقط',
    online: isOnline(),
  };
  if (native && Capacitor.isPluginAvailable('NoorSpeech')) {
    try {
      const plugin = getNoorPlugin();
      report.pluginAvailable = `NoorSpeech: ${JSON.stringify(await plugin.available())}`;
      report.languages = 'ar-SA عبر خدمة التعرف في النظام';
    } catch (error) { report.pluginAvailable = `فشل NoorSpeech: ${String(error)}`; }
  }
  report.permissionBefore = await provider.checkPermission();
  if (report.permissionBefore !== 'granted') report.permissionAfter = await provider.requestPermission();
  return report;
}
