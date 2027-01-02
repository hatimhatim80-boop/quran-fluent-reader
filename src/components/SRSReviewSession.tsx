import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useSRSStore, SRSCard, SRSRating, RATING_OPTIONS, formatInterval, previewIntervals } from '@/stores/srsStore';
import { useReviewSessionStore, SessionRevealMode, SessionAudioMode, SessionAnswerMethod } from '@/stores/reviewSessionStore';
import { useSessionsStore } from '@/stores/sessionsStore';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { ReviewCardIndex } from './ReviewCardIndex';
import { Ban, ChevronLeft, ChevronRight, X, Eye, Settings2, Flag, List, Archive, ArchiveRestore, Play, Pause, SkipForward, Clock, Volume2, Mic, Square } from 'lucide-react';
import { ReviewQueueEntry, partitionSessionCards, promoteDueQueue, getNextDueCountdownLabel } from '@/utils/reviewQueue';
import { compareMushafCards } from '@/utils/reviewSessionPlanning';
import { SessionFontSettings } from '@/components/SessionFontSettings';
import { GhareebSourceSettings } from '@/components/GhareebSourceSettings';
import { SessionRevealAudioSettings } from '@/components/SessionRevealAudioSettings';
import { useTahfeezStore } from '@/stores/tahfeezStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { captureTahfeezSettings, applyTahfeezSettings } from '@/utils/tahfeezSessionSettings';
import { playAyahSequence, stopAudio, DEFAULT_RECITER_ID } from '@/services/quranAudio';
import type { HifzPrompt } from '@/utils/tahfeezReviewRecitation';
import { endsAtWaqf } from '@/utils/reviewText';
import { useSpokenReveal } from '@/hooks/useSpokenReveal';
import { useRecitationAnswer } from '@/hooks/useRecitationAnswer';
import { toast } from 'sonner';
import { ReviewDisplayContext, ReviewSettingsScreen, initialDisplay, type ReviewDisplay } from './ReviewDisplay';
import { AyahRef, previousAyahRef, nextAyahRef } from '@/utils/pageAyahRefs';

export type AnswerDisplayMode = 'bottom' | 'tooltip' | 'inline';

/** Progressive reveal state handed to the card renderer. */
export interface CardRevealState {
  mode: SessionRevealMode;
  prompt?: HifzPrompt;
  /** Number of words already uncovered (word-by-word modes). */
  revealedWords: number;
  unconfirmed?: number | null;
  keepUnconfirmedHidden?: boolean;
  /** True when the whole ayah should be shown. */
  full: boolean;
}

interface SRSReviewSessionProps {
  cards: SRSCard[];
  sessionId?: string;
  sessionName?: string;
  onFinish: () => void;
  onNavigateToPage: (page: number) => void;
  renderCard: (card: SRSCard, answerRevealed: boolean, answerDisplayMode: AnswerDisplayMode, revealState?: CardRevealState) => React.ReactNode;
  portalName: string;
  renderAnswer?: (card: SRSCard) => React.ReactNode;
  defaultAnswerMode?: AnswerDisplayMode;
  answerModeOptions?: AnswerDisplayMode[];
  headerExtra?: React.ReactNode;
  focusMode?: boolean;
  /** Extra settings shown inside the in-session settings drawer. */
  settingsPanel?: React.ReactNode;
  colorsPanel?: React.ReactNode;
  /** Enables the reveal-method + recitation options (tahfeez review). */
  enableRevealModes?: boolean;
  /** Resolve the ordered passage from this session's active cards only. */
  getHifzPrompt?: (card: SRSCard, active: SRSCard[]) => HifzPrompt;
  /** Exact surah/ayah of the card — needed for recitation. */
  getCardAyahRef?: (card: SRSCard) => Promise<AyahRef | null>;
}

type QueueOrder = 'smart' | 'mushaf' | 'random';

function formatReviewElapsedTime(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const ANSWER_MODE_LABEL: Record<AnswerDisplayMode, string> = {
  bottom: 'أسفل',
  tooltip: 'عند الكلمة',
  inline: 'في السطر',
};


export function SRSReviewSession({
  cards,
  sessionId,
  sessionName,
  onFinish,
  onNavigateToPage,
  renderCard,
  portalName,
  renderAnswer,
  defaultAnswerMode = 'bottom',
  answerModeOptions = ['bottom', 'tooltip', 'inline'],
  headerExtra,
  focusMode = false,
  settingsPanel,
  colorsPanel,
  enableRevealModes = false,
  getHifzPrompt,
  getCardAyahRef,

}: SRSReviewSessionProps) {
  const rateCards = useSRSStore(s => s.rateCards);
  const toggleFlag = useSRSStore(s => s.toggleFlag);
  const archiveCard = useSRSStore(s => s.archiveCard);
  const unarchiveCard = useSRSStore(s => s.unarchiveCard);
  const updateSessionMeta = useReviewSessionStore(s => s.updateSession);
  const updateGeneralSession = useSessionsStore(s => s.updateSession);
  const markGeneralSessionPaused = useSessionsStore(s => s.markSessionPaused);
  const markGeneralSessionCompleted = useSessionsStore(s => s.markSessionCompleted);

  const updateSessionSettings = useReviewSessionStore(s => s.updateSessionSettings);

  const hifz = !!(enableRevealModes && getHifzPrompt);
  const readDisplay = useCallback(() => {
    const saved = sessionId ? useReviewSessionStore.getState().getSessionSettings(sessionId)?.extra?.reviewDisplay : null;
    return { ...initialDisplay, ...(saved as Partial<ReviewDisplay> | null) };
  },[sessionId]);
  const [display, setDisplay] = useState<ReviewDisplay>(readDisplay);
  React.useLayoutEffect(() => { setDisplay(readDisplay()); }, [readDisplay]);
  const changeDisplay = (patch: Partial<ReviewDisplay>) => {
    const next = {...display,...patch};
    setDisplay(next);
    if (sessionId) updateSessionSettings(sessionId, {extra:{reviewDisplay:next}});
  };
  const audioTicket = useRef(0);
  const playingRequest = useRef<string | null>(null);
  const [playingAudio, setPlayingAudio] = useState(false);
  const stopReviewAudio = useCallback(() => {
    audioTicket.current++;
    playingRequest.current = null;
    stopAudio();
    setPlayingAudio(false);
  }, []);

  const [answerRevealed, setAnswerRevealed] = useState(false);
  const [showManualInterval, setShowManualInterval] = useState(false);
  const [showIndex, setShowIndex] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [queueOrder, setQueueOrder] = useState<QueueOrder>(() => {
    const saved = sessionId ? useReviewSessionStore.getState().getSessionSettings(sessionId)?.order : undefined;
    return (saved as QueueOrder) || 'smart';
  });
  // Answer mode is restored from THIS session's saved settings (never shared).
  const [answerMode, setAnswerMode] = useState<AnswerDisplayMode>(() => {
    if (sessionId) {
      const saved = useReviewSessionStore.getState().getSessionSettings(sessionId)?.answerMode;
      if (saved) return saved as AnswerDisplayMode;
    }
    return defaultAnswerMode;
  });

  // ── Reveal method + recitation (saved per session, applied live) ──────────
  const initialRevealSettings = sessionId
    ? useReviewSessionStore.getState().getSessionSettings(sessionId)
    : undefined;

  const [revealMode, setRevealMode] = useState<SessionRevealMode>(() => initialRevealSettings?.revealMode ?? 'smart');
  const [wordRevealInterval, setWordRevealInterval] = useState<number>(() => initialRevealSettings?.wordRevealInterval ?? 1);
  const [audioMode, setAudioMode] = useState<SessionAudioMode>(() => initialRevealSettings?.audioBeforeReveal ?? 'none');
  const [answerMethod, setAnswerMethod] = useState<SessionAnswerMethod>(() => initialRevealSettings?.answerMethod ?? 'both');
  const [reciterId, setReciterId] = useState<string>(() => initialRevealSettings?.audioReciter ?? DEFAULT_RECITER_ID);
  const [crossSurah, setCrossSurah] = useState<boolean>(() => initialRevealSettings?.audioPreviousCrossSurah ?? false);
  /** Reveal method used by the card on screen (changes apply from the next card
      when the current one is already mid-reveal). */
  const [activeRevealMode, setActiveRevealMode] = useState<SessionRevealMode>(revealMode);
  const [revealedWords, setRevealedWords] = useState(0);
  const [autoPaused, setAutoPaused] = useState(false);

  /** Any answer-mode change is saved immediately under this session id. */
  const applyAnswerMode = useCallback((mode: AnswerDisplayMode) => {
    setAnswerMode(mode);
    if (sessionId) updateSessionSettings(sessionId, { answerMode: mode });
  }, [sessionId, updateSessionSettings]);

  const applyRevealMode = useCallback((mode: SessionRevealMode) => {
    setRevealMode(mode);
    if (sessionId) updateSessionSettings(sessionId, { revealMode: mode });
    // Only switch the live card when it is not mid-reveal, so progress is safe.
    setAnswerRevealed(revealed => {
      if (!revealed) setActiveRevealMode(mode);
      return revealed;
    });
  }, [sessionId, updateSessionSettings]);

  const applyWordRevealInterval = useCallback((seconds: number) => {
    setWordRevealInterval(seconds);
    if (sessionId) updateSessionSettings(sessionId, { wordRevealInterval: seconds });
  }, [sessionId, updateSessionSettings]);

  const applyAudioMode = useCallback((mode: SessionAudioMode) => {
    setAudioMode(mode);
    if (sessionId) updateSessionSettings(sessionId, { audioBeforeReveal: mode });
  }, [sessionId, updateSessionSettings]);
  const applyAnswerMethod = useCallback((method: SessionAnswerMethod) => {
    setAnswerMethod(method);
    if (sessionId) updateSessionSettings(sessionId, { answerMethod: method });
  }, [sessionId, updateSessionSettings]);


  const applyReciter = useCallback((id: string) => {
    stopReviewAudio();
    setReciterId(id);
    if (sessionId) updateSessionSettings(sessionId, { audioReciter: id });
  }, [sessionId, updateSessionSettings]);

  const applyCrossSurah = useCallback((on: boolean) => {
    setCrossSurah(on);
    if (sessionId) updateSessionSettings(sessionId, { audioPreviousCrossSurah: on });
  }, [sessionId, updateSessionSettings]);


  // Dual-queue system
  const queueRef = useRef({ activeQueue: [] as ReviewQueueEntry[], delayedQueue: [] as ReviewQueueEntry[], currentIdx: 0 });
  const [queues, setQueues] = useState(queueRef.current);
  const { activeQueue, delayedQueue, currentIdx } = queues;
  const commitQueues = useCallback((activeQueue: ReviewQueueEntry[], delayedQueue: ReviewQueueEntry[], index: number) => {
    const next = { activeQueue, delayedQueue, currentIdx: Math.max(0, Math.min(index, activeQueue.length - 1)) };
    queueRef.current = next;
    setQueues(next);
  }, []);
  const [scheduledOutIds, setScheduledOutIds] = useState<Set<string>>(new Set());
  const [initialized, setInitialized] = useState(false);
  const ratingLock = useRef<number | null>(null);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [totalSeen, setTotalSeen] = useState(1);
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(new Set());
  const [ratingsMap, setRatingsMap] = useState<Map<string, SRSRating>>(new Map());
  const [archivedIds, setArchivedIds] = useState<Set<string>>(new Set());
  const [suspendedIds, setSuspendedIds] = useState<Set<string>>(new Set());
  const [nextDueCountdown, setNextDueCountdown] = useState<string | null>(null);
  const nextOrderRef = useRef(cards.length);
  const sessionCreatedAt = useRef(Date.now());
  const [elapsedMs, setElapsedMs] = useState(() =>
    sessionId ? useReviewSessionStore.getState().getSession(sessionId)?.elapsedMs ?? 0 : 0
  );
  const elapsedBaseMsRef = useRef(0);
  const elapsedStartedAtRef = useRef(Date.now());
  const lastSavedElapsedBucketRef = useRef(0);

  // Count time only while this review screen is open. Persist periodically so
  // an interrupted app can resume from its last saved elapsed time.
  useEffect(() => {
    if (!sessionId || !enableRevealModes) {
      setElapsedMs(0);
      return;
    }
    elapsedBaseMsRef.current = useReviewSessionStore.getState().getSession(sessionId)?.elapsedMs ?? 0;
    elapsedStartedAtRef.current = Date.now();
    lastSavedElapsedBucketRef.current = Math.floor(elapsedBaseMsRef.current / 5000);
    const elapsedNow = () => elapsedBaseMsRef.current + Math.max(0, Date.now() - elapsedStartedAtRef.current);
    setElapsedMs(elapsedBaseMsRef.current);

    const persistElapsed = () => {
      const value = elapsedNow();
      lastSavedElapsedBucketRef.current = Math.floor(value / 5000);
      setElapsedMs(value);
      updateSessionMeta(sessionId, { elapsedMs: value });
    };
    const timer = window.setInterval(() => {
      const value = elapsedNow();
      setElapsedMs(value);
      const bucket = Math.floor(value / 5000);
      if (bucket > lastSavedElapsedBucketRef.current) {
        lastSavedElapsedBucketRef.current = bucket;
        updateSessionMeta(sessionId, { elapsedMs: value });
      }
    }, 1000);

    window.addEventListener('pagehide', persistElapsed);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', persistElapsed);
      persistElapsed();
    };
  }, [sessionId, enableRevealModes, updateSessionMeta]);

  const resetReviewElapsed = useCallback(() => {
    if (!sessionId || !enableRevealModes) return;
    elapsedBaseMsRef.current = 0;
    elapsedStartedAtRef.current = Date.now();
    lastSavedElapsedBucketRef.current = 0;
    setElapsedMs(0);
    updateSessionMeta(sessionId, { elapsedMs: 0 });
  }, [sessionId, enableRevealModes, updateSessionMeta]);

  /** Reorders the remaining cards live and saves the choice on this session. */
  const applyQueueOrder = useCallback((mode: QueueOrder) => {
    setQueueOrder(mode);
    if (sessionId) updateSessionSettings(sessionId, { order: mode });
    const snapshot = queueRef.current;
    {
      const arr = [...snapshot.activeQueue];
      if (mode === 'mushaf') {
        arr.sort((a, b) => compareMushafCards(a.card, b.card));
      } else if (mode === 'random') {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
      } else {
        arr.sort((a, b) => a.card.nextReview - b.card.nextReview);
      }
      commitQueues(arr, snapshot.delayedQueue, 0);
    }
  }, [sessionId, updateSessionSettings, commitQueues]);



  const getSavedSessionState = useCallback(() => {
    if (!sessionId) return undefined;
    return useReviewSessionStore.getState().getSession(sessionId);
  }, [sessionId]);

  const currentEntry = activeQueue[currentIdx];
  const card = currentEntry?.card;


  const persistSessionState = useCallback(() => {
    if (!sessionId || !initialized) return;
    const savedSession = useReviewSessionStore.getState().getSession(sessionId);
    const generalSessionId = savedSession?.settings?.generalSessionId;
    const reviewed = Array.from(reviewedIds);
    updateSessionMeta(sessionId, {
      reviewedIds: Array.from(reviewedIds),
      archivedInSession: Array.from(archivedIds),
      suspendedIds: Array.from(suspendedIds),
      currentIdx,
      currentCardId: card?.id,
      queueOrderIds: [...activeQueue, ...delayedQueue].map(entry => entry.card.id),
      scheduledOutIds: Array.from(scheduledOutIds),
      pendingDueById: Object.fromEntries([...activeQueue, ...delayedQueue].map(entry => [entry.card.id, entry.dueAt])),
      ratingsMap: Object.fromEntries(ratingsMap),
    });
    if (generalSessionId) {
      updateGeneralSession(generalSessionId, {
        currentPage: card?.page ?? useSessionsStore.getState().getSession(generalSessionId)?.currentPage ?? 1,
        lastOpenedAt: Date.now(),
        progress: totalSeen > 0 ? Math.min(100, Math.round((reviewed.length / totalSeen) * 100)) : 0,
      });
    }
  }, [sessionId, initialized, reviewedIds, archivedIds, suspendedIds, currentIdx, ratingsMap, updateSessionMeta, updateGeneralSession, card?.page, card?.id, activeQueue, delayedQueue, totalSeen, scheduledOutIds]);

  // Reset on new session
  useEffect(() => {
    const savedSession = getSavedSessionState();
    const savedArchivedIds = new Set(savedSession?.archivedInSession ?? []);
    const savedSuspendedIds = new Set(savedSession?.suspendedIds ?? []);
    const savedReviewedIds = new Set(savedSession?.reviewedIds ?? []);
    const savedRatingsMap = new Map(
      Object.entries(savedSession?.ratingsMap ?? {}).map(([id, rating]) => [id, rating as SRSRating])
    );
    const savedScheduled = new Set(enableRevealModes ? (savedSession?.scheduledOutIds ??
      cards.filter(c => savedReviewedIds.has(c.id) && c.interval >= 1).map(c => c.id)) : []);
    const availableCards = cards.filter(
      (sessionCard) => !savedArchivedIds.has(sessionCard.id) && !savedSuspendedIds.has(sessionCard.id) && !savedScheduled.has(sessionCard.id)
    );
    setScheduledOutIds(savedScheduled);
    const now = Date.now();
    const queues = partitionSessionCards(availableCards, now, enableRevealModes ? savedReviewedIds : undefined, savedSession?.pendingDueById);
    // Honour this session's saved order so the chosen order really applies.
    const savedOrder = (savedSession?.settings?.order as QueueOrder) || 'smart';
    // Card IDs already have the chosen order at creation. Restore the actual
    // remaining order on resume rather than reshuffling random sessions.
    if (savedSession?.queueOrderIds?.length) {
      const rank = new Map(savedSession.queueOrderIds.map((id, i) => [id, i]));
      queues.activeQueue.sort((a, b) => (rank.get(a.card.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.card.id) ?? Number.MAX_SAFE_INTEGER));
    } else if (savedOrder === 'mushaf') {
      queues.activeQueue.sort((a, b) => compareMushafCards(a.card, b.card));
    }
    setQueueOrder(savedOrder);
    nextOrderRef.current = queues.nextOrder;
    const savedIndex = savedSession?.currentCardId ? queues.activeQueue.findIndex(entry => entry.card.id === savedSession.currentCardId) : -1;
    commitQueues(queues.activeQueue, queues.delayedQueue, savedIndex >= 0 ? savedIndex : savedSession?.currentIdx ?? 0);
    setReviewedCount(savedReviewedIds.size);
    setTotalSeen(Math.max(savedSession?.cardIds.length ?? cards.length, 1));
    setReviewedIds(savedReviewedIds);
    setRatingsMap(savedRatingsMap);
    setArchivedIds(savedArchivedIds);
    setSuspendedIds(savedSuspendedIds);
    setNextDueCountdown(getNextDueCountdownLabel(queues.delayedQueue));
    setAnswerRevealed(false);
    setShowManualInterval(false);
    sessionCreatedAt.current = savedSession?.createdAt ?? Date.now();
    ratingLock.current = null;
    setInitialized(true);
  }, [cards, getSavedSessionState, enableRevealModes, commitQueues]);

  // Timer: promote delayed → active
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      const snapshot = queueRef.current;
      const { readyQueue, delayedQueue: nextDelayed } = promoteDueQueue(snapshot.delayedQueue, now);
      setNextDueCountdown(getNextDueCountdownLabel(nextDelayed, now));
      if (readyQueue.length) {
        const readySorted = [...readyQueue].sort((a, b) => a.dueAt - b.dueAt);
        const after = snapshot.activeQueue.length ? snapshot.currentIdx + 1 : 0;
        commitQueues([...snapshot.activeQueue.slice(0, after), ...readySorted, ...snapshot.activeQueue.slice(after)], nextDelayed, snapshot.currentIdx);
      }
    };
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [commitQueues]);

  // Persist session state
  useEffect(() => {
    if (!sessionId) return;
    persistSessionState();
  }, [sessionId, reviewedIds, archivedIds, suspendedIds, currentIdx, ratingsMap, persistSessionState]);

  const activeSessionType = useSessionsStore(s => s.getActiveSession()?.type);

  const availableAnswerModes = useMemo(() => {
    if (!answerModeOptions.length) return ['bottom', 'tooltip', 'inline'] as AnswerDisplayMode[];
    const uniq = Array.from(new Set(answerModeOptions));
    return uniq.length > 0 ? uniq : (['bottom', 'tooltip', 'inline'] as AnswerDisplayMode[]);
  }, [answerModeOptions]);

  // Navigate to card's page
  useEffect(() => { if (card) onNavigateToPage(card.page); }, [card, onNavigateToPage]);

  // Reset answer state on card change


  useEffect(() => {
    if (!availableAnswerModes.includes(answerMode)) applyAnswerMode(availableAnswerModes[0]);
  }, [availableAnswerModes, answerMode, applyAnswerMode]);

  // When switching to another session, load THAT session's own answer mode
  // (falling back to the portal default) instead of keeping the previous one.
  useEffect(() => {
    const saved = sessionId
      ? (useReviewSessionStore.getState().getSessionSettings(sessionId)?.answerMode as AnswerDisplayMode | undefined)
      : undefined;
    setAnswerMode(saved ?? defaultAnswerMode);
  }, [sessionId, defaultAnswerMode]);

  // Per-session tahfeez/quiz settings: restore this session's snapshot on open,
  // then save every later change immediately under the same session id.
  useEffect(() => {
    if (!sessionId) return;
    const saved = useReviewSessionStore.getState().getSessionSettings(sessionId)?.extra?.tahfeezSettings;
    if (saved) applyTahfeezSettings(saved as never);
    const persist = () => {
      useReviewSessionStore.getState().updateSessionSettings(sessionId, {
        extra: { tahfeezSettings: captureTahfeezSettings() },
      });
    };
    const unsubTahfeez = useTahfeezStore.subscribe(persist);
    const unsubFonts = useSettingsStore.subscribe(persist);
    window.addEventListener('beforeunload', persist);
    return () => {
      persist();
      unsubTahfeez();
      unsubFonts();
      window.removeEventListener('beforeunload', persist);
    };
  }, [sessionId]);

  // Reload reveal/recitation options when another session is opened.
  useEffect(() => {
    const s = sessionId ? useReviewSessionStore.getState().getSessionSettings(sessionId) : undefined;
    const mode = (s?.revealMode as SessionRevealMode) ?? 'smart';
    setRevealMode(mode);
    setActiveRevealMode(mode);
    setWordRevealInterval(s?.wordRevealInterval ?? 1);
    setAudioMode((s?.audioBeforeReveal as SessionAudioMode) ?? 'none');
    setAnswerMethod((s?.answerMethod as SessionAnswerMethod) ?? 'both');
    setReciterId(s?.audioReciter ?? DEFAULT_RECITER_ID);
    setCrossSurah(s?.audioPreviousCrossSurah ?? false);
  }, [sessionId]);

  const prompt = useMemo(
    () => card && getHifzPrompt ? getHifzPrompt(card, activeQueue.map(e => e.card)) : undefined,
    [card, getHifzPrompt, activeQueue],
  );
  const passage = useMemo(() => prompt?.cards.length ? prompt.cards : card ? [card] : [], [card, prompt]);
  const promptKey = [sessionId, currentEntry?.order, card?.id, prompt?.key].join('/');
  const recitationWords = prompt?.words ?? [];
  const totalCardWords = recitationWords.length;
  const wordByWord = enableRevealModes && activeRevealMode !== 'smart' && totalCardWords > 0;
  const fullyRevealed = !wordByWord || revealedWords >= totalCardWords;
  const recitationAllowed = answerMethod === 'both' || answerMethod === 'recitation';
  const recitation = useRecitationAnswer({
    words: recitationWords,
    runs: prompt?.runs,
    cardKey: promptKey,
    enabled: enableRevealModes && recitationAllowed && !answerRevealed,
  });
  const spoken = useSpokenReveal(promptKey, recitationAllowed ? recitation.position : 0, recitationWords);
  const pendingWord = !answerRevealed && recitationAllowed && recitation.unconfirmed != null &&
    recitation.unconfirmed < spoken ? recitation.unconfirmed : null;
  const needsRepeat = pendingWord !== null && spoken === recitation.total;
  const missedAfterStop = pendingWord !== null && pendingWord > 0 &&
    prompt?.runs[pendingWord] === prompt?.runs[pendingWord-1] && endsAtWaqf(recitationWords[pendingWord-1]);
  const pendingLabel = pendingWord === null ? '' : recitationWords[pendingWord];
  const verifiedCount = spoken - (pendingWord === null ? 0 : 1);
  const finishing = recitation.completed && recitationAllowed && !answerRevealed;
  const micBusy = recitation.isListening || recitation.status === 'starting' || finishing;
  // No rating, full-answer state or automatic reveal until the final matched
  // word has actually appeared. A page crossing never completes the prompt.
  useEffect(() => {
    if (!finishing || !totalCardWords || spoken !== totalCardWords) return;
    setRevealedWords(totalCardWords);
    setAutoPaused(false);
    setAnswerRevealed(true);
    if (!hifz) toast.success('اكتمل التسميع');
  }, [finishing, spoken, totalCardWords, hifz]);
  // Keep the text mounted so controls never reset scroll or the cursor.
  const listeningToReview = !!prompt && recitation.isListening && !answerRevealed && !recitation.error;
  const [controlsTap, setControlsTap] = useState(0);
  const showControls = useCallback(() => setControlsTap(n => n + 1), []);
  const hideByDefault = hifz && (display.immersive || playingAudio || listeningToReview);
  const controlsHidden = hideByDefault && !controlsTap && !showSettings && !showIndex;
  React.useLayoutEffect(() => { setControlsTap(0); }, [promptKey]);
  useEffect(() => {
    if (hifz && recitation.error) toast.error(recitation.error);
  },[hifz,recitation.error]);
  useEffect(() => {
    if (!hideByDefault) { setControlsTap(0); return; }
    if (!controlsTap || showSettings || showIndex) return;
    const timeout = setTimeout(() => setControlsTap(0), 4000);
    return () => clearTimeout(timeout);
  }, [hideByDefault, controlsTap, showSettings, showIndex, promptKey]);

  const micBusyRef = useRef(micBusy);
  micBusyRef.current = micBusy;
  // The recitation control is offered whenever the card has expected words;
  // engine support is decided (and explained) when the reciter taps it.
  const recitationOffered = recitationAllowed && enableRevealModes && !!getHifzPrompt;
  const showManualAnswer = answerMethod !== 'recitation' || recitationWords.length === 0 || !recitation.supported ||
    recitation.status === 'unsupported' || Boolean(recitation.error);

  useEffect(() => {
    if (answerRevealed) void recitation.stop();
  }, [answerRevealed, recitation.stop]);

  // Changing the number of hidden verses or their positions creates a new
  // prompt. Do not leave an old answer visible or eligible for group rating.
  React.useLayoutEffect(() => {
    setAnswerRevealed(false);
    setShowManualInterval(false);
    setRevealedWords(0);
    setAutoPaused(false);
    setActiveRevealMode(revealMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptKey, currentIdx]);

  // Automatic word-by-word reveal.
  useEffect(() => {
    if (!answerRevealed || !wordByWord || activeRevealMode !== 'wordByWordAuto') return;
    if (autoPaused || revealedWords >= totalCardWords) return;
    const t = setTimeout(() => setRevealedWords(n => Math.min(n + 1, totalCardWords)), Math.max(0.2, wordRevealInterval) * 1000);
    return () => clearTimeout(t);
  }, [answerRevealed, wordByWord, activeRevealMode, autoPaused, revealedWords, totalCardWords, wordRevealInterval]);

  // ── Recitation (never touches text reveal or session progress) ────────────
  const [resolvedPassage, setResolvedPassage] = useState<{ key: string; refs: AyahRef[] } | null>(null);
  const passageRefs = resolvedPassage?.key === promptKey ? resolvedPassage.refs : undefined;
  const cardAyahRef = passageRefs?.[0];
  useEffect(() => {
    let cancelled = false;
    if (!getCardAyahRef || !passage.length) return;
    Promise.all(passage.map(item => getCardAyahRef(item))).then(refs => {
      if (cancelled) return;
      if (!refs.every(Boolean)) { setResolvedPassage(null); return; }
      // A due card joining the queue can rebuild the prompt. React compares
      // arrays by identity, so preserve the current references if no ayah
      // changed: the autoplay effect must not rewind the active MP3.
      const next = refs as AyahRef[];
      setResolvedPassage(previous => {
        if (previous?.key === promptKey && previous.refs.length === next.length &&
          previous.refs.every((r,i) => r.surah === next[i].surah && r.ayah === next[i].ayah)) {
          return previous;
        }
        return {key:promptKey, refs:next};
      });
    }).catch(() => { if (!cancelled) setResolvedPassage(null); });
    return () => { cancelled = true; };
  }, [passage, promptKey, getCardAyahRef]);

  /** Plays audio only — reveal state, progress and ratings stay untouched. */
  const playRefs = useCallback((refs: (AyahRef | null)[], manual = false) => {
    if (micBusyRef.current) {
      if (manual) toast.info('أوقف التسميع قبل تشغيل التلاوة');
      return;
    }
    const list = refs.filter(Boolean) as AyahRef[];
    if (list.length === 0) {
      if (manual) toast.info('لا توجد آية مجاورة ضمن النطاق المسموح به');
      return;
    }
    const request = reciterId + '/' + list.map(r => r.surah + ':' + r.ayah).join(',');
    setControlsTap(0);
    if (playingRequest.current === request) return;
    playingRequest.current = request;
    const ticket = ++audioTicket.current;
    setPlayingAudio(true);
    void playAyahSequence(reciterId, list).then(res => {
      if (ticket !== audioTicket.current) return;
      if (manual && res.played === 0 && res.failed > 0) {
        toast.error(
          res.notDownloaded
            ? 'هذه التلاوة غير محمّلة على الجهاز — افتح ⚙ ثم «إدارة التلاوة الصوتية»'
            : 'تعذّر تشغيل التلاوة',
        );
      }
    }).catch(() => {
      if (ticket === audioTicket.current && manual) toast.error('تعذّر تشغيل التلاوة');
    }).finally(() => {
      if (ticket === audioTicket.current) {
        playingRequest.current = null;
        setPlayingAudio(false);
      }
    });
  }, [reciterId]);

  const prevRef = useCallback(
    (ref: AyahRef) => previousAyahRef(ref, crossSurah),
    [crossSurah],
  );

  const playPrevious = useCallback(() => { if (cardAyahRef) playRefs([prevRef(cardAyahRef)], true); }, [cardAyahRef, playRefs, prevRef]);
  const playCurrent = useCallback(() => { if (passageRefs) playRefs(passageRefs, true); }, [passageRefs, playRefs]);
  const lastRef = passageRefs?.[passageRefs.length-1];
  const nextRef = lastRef ? nextAyahRef(lastRef,crossSurah) : null;
  const playNext = () => playRefs([nextRef],true);
  // Auto recitation when a hidden ayah appears — the text stays hidden.
  useEffect(() => {
    if (!enableRevealModes || audioMode === 'none' || !cardAyahRef || !passageRefs) return;
    if (audioMode === 'previous') playRefs([prevRef(cardAyahRef)]);
    else if (audioMode === 'current') playRefs(passageRefs);
    else playRefs([prevRef(cardAyahRef), ...passageRefs]);
    return () => stopReviewAudio();
  }, [cardAyahRef, passageRefs, audioMode, enableRevealModes, playRefs, prevRef, stopReviewAudio]);

  useEffect(() => () => stopReviewAudio(), [promptKey, stopReviewAudio]);

  const sessionPages = useMemo(() => Array.from(new Set(cards.map(c => c.page))), [cards]);

  const intervals = useMemo(() => card ? previewIntervals(card) : [], [card]);
  const handleRevealAnswer = useCallback(() => {
    void recitation.stop();
    setAnswerRevealed(true);
    if (enableRevealModes && activeRevealMode !== 'smart') {
      setRevealedWords(Math.max(1, spoken));
      setAutoPaused(false);
    }
  }, [enableRevealModes, activeRevealMode, recitation.stop, spoken]);

  const revealNextWord = useCallback(() => setRevealedWords(n => Math.min(n + 1, Math.max(totalCardWords, 1))), [totalCardWords]);
  const revealWholeAyah = useCallback(() => setRevealedWords(Math.max(totalCardWords, 1)), [totalCardWords]);


  // Remove from both queues without skipping the current card if an earlier card was removed.
  const removeFromQueues = useCallback((id: string) => {
    const snapshot = queueRef.current;
    const currentId = snapshot.activeQueue[snapshot.currentIdx]?.card.id;
    const active = snapshot.activeQueue.filter(e => e.card.id !== id);
    const delayed = snapshot.delayedQueue.filter(e => e.card.id !== id);
    const retainedIndex = active.findIndex(e => e.card.id === currentId);
    commitQueues(active, delayed, retainedIndex >= 0 ? retainedIndex : snapshot.currentIdx);
    setNextDueCountdown(getNextDueCountdownLabel(delayed));
    if (id === currentId) { setAnswerRevealed(false); setShowManualInterval(false); }
  }, [commitQueues]);

  const handleSuspendCard = useCallback(() => {
    if (!card) return;
    if (!useSRSStore.getState().cards.find(c => c.id === card.id)?.flagged) toggleFlag(card.id);
    setSuspendedIds(prev => new Set(prev).add(card.id));
    removeFromQueues(card.id);
  }, [card, toggleFlag, removeFromQueues]);

  const handleArchiveCard = useCallback((cardId: string) => {
    archiveCard(cardId);
    setArchivedIds(prev => new Set(prev).add(cardId));
    removeFromQueues(cardId);
  }, [archiveCard, removeFromQueues]);

  const handleUnarchiveCard = useCallback((cardId: string) => {
    unarchiveCard(cardId);
    setArchivedIds(prev => { const next = new Set(prev); next.delete(cardId); return next; });
    const fresh = useSRSStore.getState().cards.find(c => c.id === cardId);
    const snapshot = queueRef.current;
    if (fresh && !suspendedIds.has(cardId) && !scheduledOutIds.has(cardId) &&
        ![...snapshot.activeQueue, ...snapshot.delayedQueue].some(e => e.card.id === cardId)) {
      const entry = { card: fresh, dueAt: Date.now(), order: nextOrderRef.current++ };
      commitQueues([...snapshot.activeQueue, entry], snapshot.delayedQueue, snapshot.currentIdx);
    }
  }, [unarchiveCard, suspendedIds, scheduledOutIds, commitQueues]);

  const handleRate = useCallback((rating: SRSRating, customInterval?: number) => {
    void recitation.stop();
    if (!card || !currentEntry || !answerRevealed || !fullyRevealed || ratingLock.current === currentEntry.order || queueRef.current.activeQueue[queueRef.current.currentIdx]?.order !== currentEntry.order) return;
    if (customInterval !== undefined && (!Number.isFinite(customInterval) || customInterval < 0)) return;
    const snapshot = queueRef.current;
    const ids = new Set(passage.map(item => item.id));
    if (snapshot.activeQueue.filter(entry => ids.has(entry.card.id)).length !== ids.size) return;
    ratingLock.current = currentEntry.order;
    rateCards([...ids], rating, customInterval);
    const fresh = new Map(useSRSStore.getState().cards.filter(c => ids.has(c.id)).map(c => [c.id, c]));
    const now = Date.now();
    const baseActive = snapshot.activeQueue.filter(e => !ids.has(e.card.id));
    const { readyQueue, delayedQueue: nextDelayed } = promoteDueQueue(snapshot.delayedQueue, now);
    const immediate: ReviewQueueEntry[] = [];
    const scheduled: string[] = [];
    for (const id of ids) {
      const updated = fresh.get(id);
      if (!updated) continue;
      if (enableRevealModes && updated.interval >= 1) {
        scheduled.push(id);
        continue;
      }
      const entry = { card: updated, dueAt: updated.nextReview, order: nextOrderRef.current++ };
      (updated.nextReview > now ? nextDelayed : immediate).push(entry);
    }
    if (scheduled.length) setScheduledOutIds(prev => new Set([...prev, ...scheduled]));
    commitQueues([...immediate, ...readyQueue.sort((a, b) => a.dueAt - b.dueAt), ...baseActive], nextDelayed, 0);
    setNextDueCountdown(getNextDueCountdownLabel(nextDelayed, now));
    setReviewedCount(c => c + [...ids].filter(id => !reviewedIds.has(id)).length);
    setReviewedIds(prev => new Set([...prev, ...ids]));
    setRatingsMap(prev => {
      const ratings = new Map(prev);
      for (const id of ids) ratings.set(id, rating);
      return ratings;
    });
    setAnswerRevealed(false);
    setShowManualInterval(false);
  }, [card, currentEntry, passage, rateCards, answerRevealed, reviewedIds, fullyRevealed, enableRevealModes, commitQueues, recitation.stop]);

  const completeReviewSession = useCallback(() => {
    persistSessionState();
    if (sessionId) {
      const saved = useReviewSessionStore.getState().getSession(sessionId);
      useReviewSessionStore.getState().completeSession(sessionId);
      if (saved?.settings?.generalSessionId) markGeneralSessionCompleted(saved.settings.generalSessionId);
    }
    onFinish();
  }, [persistSessionState, sessionId, markGeneralSessionCompleted, onFinish]);

  const finishReviewSession = useCallback(() => {
    persistSessionState();
    const savedSession = sessionId ? useReviewSessionStore.getState().getSession(sessionId) : undefined;
    const generalSessionId = savedSession?.settings?.generalSessionId;
    if (generalSessionId) markGeneralSessionPaused(generalSessionId);
    onFinish();
  }, [persistSessionState, sessionId, markGeneralSessionPaused, onFinish]);

  const goToCard = useCallback((idx: number) => {
    const snapshot = queueRef.current;
    if (idx >= 0 && idx < snapshot.activeQueue.length) {
      setAnswerRevealed(false);
      setShowManualInterval(false);
      commitQueues(snapshot.activeQueue, snapshot.delayedQueue, idx);
    }
  }, [commitQueues]);

  const switchAnswerMode = useCallback(() => {
    const ci = availableAnswerModes.indexOf(answerMode);
    applyAnswerMode(availableAnswerModes[(ci + 1) % availableAnswerModes.length]);
  }, [answerMode, availableAnswerModes, applyAnswerMode]);

  if (!initialized) return <div className="p-8 text-center font-arabic text-muted-foreground" role="status">جاري تجهيز بطاقات الجلسة…</div>;

  // Waiting state
  if (!card && delayedQueue.length > 0) {
    return (
      <div className="text-center py-8 font-arabic text-muted-foreground space-y-3" dir="rtl">
        <p className="text-lg">⏳ في انتظار البطاقات المعلقة...</p>
        {nextDueCountdown && <p className="text-2xl font-bold text-primary animate-pulse">{nextDueCountdown}</p>}
        <p className="text-sm">ستعود البطاقات تلقائياً عند حلول موعد مراجعتها</p>
        <p className="text-xs text-muted-foreground/60">تمت مراجعة {reviewedCount} بطاقة</p>
        <Button variant="outline" onClick={finishReviewSession} className="mt-4 font-arabic">حفظ وخروج مؤقت</Button>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="text-center py-8 font-arabic text-muted-foreground" dir="rtl">
        <p className="text-lg font-bold text-foreground">انتهت بطاقات الجلسة</p>
        <p className="text-sm mt-2">تمت مراجعة {reviewedCount} بطاقة{scheduledOutIds.size > 0 ? `، وحدد موعد لاحق لـ ${scheduledOutIds.size} منها` : ''}.</p>
        <Button onClick={completeReviewSession} className="mt-4 font-arabic">إتمام الجلسة</Button>
      </div>
    );
  }

  const ghareebFocus = focusMode && portalName === 'الغريب';
  const total = activeQueue.length;
  const progress = totalSeen > 0 ? Math.min(100, (reviewedIds.size / totalSeen) * 100) : 0;

  return (
    <div className="flex h-full min-h-0 overflow-hidden" dir="rtl" data-testid="review-live"
      data-page={card.page} data-verse-index={card.meta?.ayahIndex} data-revealed={answerRevealed}
      data-passage-size={passage.length} data-spoken-words={spoken}
      data-listening={listeningToReview} data-controls-hidden={controlsHidden}
      data-playing-audio={playingAudio} data-immersive={hifz && display.immersive}
      onPointerDownCapture={hideByDefault && !controlsHidden && !showSettings ? showControls : undefined}
      onClick={controlsHidden ? showControls : undefined}
      onKeyDown={hideByDefault && !showSettings && !showIndex ? event => {
        if (event.key === 'Escape' || (controlsHidden && ['Enter',' '].includes(event.key))) {
          event.preventDefault();
          showControls();
        }
      } : undefined}>
      {hifz && <span className="sr-only" aria-live="polite">
        {recitation.completed ? 'اكتمل التسميع' : ''}
      </span>}
      {/* Card Index */}
      <ReviewCardIndex
        open={showIndex}
        onOpenChange={setShowIndex}
        sessionCards={cards}
        scheduledOutIds={scheduledOutIds}
        activeQueue={activeQueue}
        delayedQueue={delayedQueue}
        currentIdx={currentIdx}
        reviewedIds={reviewedIds}
        ratingsMap={ratingsMap}
        archivedIds={archivedIds}
        suspendedIds={suspendedIds}
        portalName={portalName}
        sessionName={sessionName}
        sessionCreatedAt={sessionCreatedAt.current}
        onGoToCard={goToCard}
        onArchiveCard={handleArchiveCard}
        onUnarchiveCard={handleUnarchiveCard}
        onToggleFlag={(id) => toggleFlag(id)}
      />

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {!controlsHidden && <>
        {ghareebFocus && <header className="shrink-0 border-b border-border bg-card/80 px-3 pt-2 pb-2 space-y-2 font-arabic">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-primary">مراجعة الغريب</h2>
            <span className="text-xs text-muted-foreground">{currentIdx+1}/{total}{delayedQueue.length>0?` · مؤجلة ${delayedQueue.length}`:''}{nextDueCountdown?` · ${nextDueCountdown}`:''}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <button onClick={()=>setShowIndex(!showIndex)} className="flex items-center justify-center gap-1 min-h-[44px] rounded-lg bg-muted"><List className="h-4 w-4"/> الفهرس</button>
            <button onClick={()=>setShowSettings(v=>!v)} aria-expanded={showSettings} className="flex items-center justify-center gap-1 min-h-[44px] rounded-lg bg-muted"><Settings2 className="h-4 w-4"/> الإعدادات</button>
            <button onClick={finishReviewSession} className="flex items-center justify-center gap-1 min-h-[44px] rounded-lg bg-muted"><X className="h-4 w-4"/> حفظ وخروج</button>
          </div>
        </header>}
        {/* Header — hidden in focus mode, replaced with minimal bar */}
        {!focusMode && (
          <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-card/80 backdrop-blur-sm shrink-0">
            <div className="flex items-center gap-2">
              <span className="font-arabic text-sm font-bold text-primary">{portalName} — مراجعة</span>
              <span className="text-xs text-muted-foreground font-arabic">
                {reviewedCount}/{totalSeen}
                {delayedQueue.length > 0 ? ` · ⏳${delayedQueue.length}` : ''}
                {nextDueCountdown ? ` · ⏱${nextDueCountdown}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => setShowIndex(!showIndex)} className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${showIndex ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}>
                <List className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => setShowSettings(v => !v)} title="إعدادات الجلسة" className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${showSettings ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}>
                <Settings2 className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => toggleFlag(card.id)} className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${card.flagged ? 'text-orange-500' : 'hover:bg-accent text-muted-foreground'}`}>
                <Flag className="w-3.5 h-3.5" />
              </button>
              <button onClick={handleSuspendCard} className="w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:bg-destructive/10 text-muted-foreground hover:text-destructive">
                <Ban className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => goToCard(currentIdx - 1)} disabled={currentIdx <= 0} className="nav-button w-7 h-7 rounded-full disabled:opacity-30">
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="text-xs font-arabic text-muted-foreground min-w-[3rem] text-center">{currentIdx + 1} / {total}</span>
              <button onClick={() => goToCard(currentIdx + 1)} disabled={currentIdx >= total - 1} className="nav-button w-7 h-7 rounded-full disabled:opacity-30">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button onClick={finishReviewSession} className="nav-button w-7 h-7 rounded-full mr-2"><X className="w-4 h-4" /></button>
            </div>
          </div>
        )}

        <Progress value={progress} className="h-1 rounded-none shrink-0" />
        {/* Session title — always visible, focus mode included */}
        {sessionName && !(portalName === 'التحفيظ' && sessionId) && (
          <div className="min-h-8 shrink-0 px-3 flex items-center border-b border-border/70 bg-card/50 font-arabic text-xs">
            <span data-testid="review-session-title" className="min-w-0 break-words font-bold text-primary" title={sessionName}>{sessionName}</span>
          </div>
        )}
        {portalName === 'التحفيظ' && sessionId && (
          <div className="min-h-8 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-border/70 bg-card/50 font-arabic text-[11px]">
            {sessionName
              ? <span data-testid="review-session-title" className="min-w-0 flex-1 leading-5 break-words py-1 text-xs font-bold text-primary" title={sessionName}>{sessionName}</span>
              : <span className="text-muted-foreground">وقت جلسة الحفظ</span>}
            <div className="flex shrink-0 items-center gap-2">
              <span className="flex items-center gap-1 text-primary font-mono tabular-nums" aria-live="off">
                <Clock className="h-3.5 w-3.5" />
                {formatReviewElapsedTime(elapsedMs)}
              </span>
              <button
                type="button"
                onClick={resetReviewElapsed}
                className="rounded px-2 py-1 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="تصفير عداد وقت الجلسة"
                title="تصفير وقت الجلسة"
              >
                تصفير
              </button>
            </div>
          </div>
        )}

        {!focusMode && (
          <details className="border-b border-border bg-card/40 px-3 py-2 shrink-0">
            <summary className="cursor-pointer text-xs font-arabic text-muted-foreground list-none flex items-center gap-1">
              <Settings2 className="w-3 h-3" /> إعدادات خط الجلسة
            </summary>
            <div className="pt-3">
              <SessionFontSettings sessionType={activeSessionType || 'tahfeez-review'} reviewSessionId={sessionId} compact />
            </div>
          </details>
        )}

        {(headerExtra || (!focusMode && portalName === 'الغريب')) && (
          <details className="border-b border-border bg-card/40 px-3 py-2 shrink-0">
            <summary className="cursor-pointer text-xs font-arabic text-muted-foreground list-none flex items-center gap-1">
              <Settings2 className="w-3 h-3" /> مصادر الكلمات والمعاني
            </summary>
            <div className="pt-3">
              {headerExtra ?? <GhareebSourceSettings compact />}
            </div>
          </details>
        )}

        </>}
        {/* Card content — scrollable */}
        <div
          data-review-scroll-container="true"
          tabIndex={controlsHidden ? 0 : undefined}
          aria-label={controlsHidden ? 'المصحف، المس لإظهار الأزرار' : undefined}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
          onClick={controlsHidden ? undefined :
            answerRevealed && wordByWord && activeRevealMode === 'wordByWordManual' && !fullyRevealed
              ? revealNextWord : hideByDefault ? () => setControlsTap(0) : undefined}
        >
          <ReviewDisplayContext.Provider value={display}>
          {renderCard(card, answerRevealed, answerMode, {
            mode: activeRevealMode,
            prompt,
            revealedWords: answerRevealed ? revealedWords : spoken,
            unconfirmed: pendingWord,
            keepUnconfirmedHidden: missedAfterStop,
            full: answerRevealed && fullyRevealed,
          })}
          </ReviewDisplayContext.Provider>
        </div>

        {controlsHidden ? (listeningToReview ? (
          <div className="shrink-0 flex gap-2 items-center justify-center px-2 py-2 text-xs font-arabic text-muted-foreground"
            data-testid="listening-hint" style={{paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))'}}>
            <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
            <span className="text-primary font-bold" role="status">{missedAfterStop ?
              (needsRepeat ? 'أعد أول كلمتين بعد الوقف' : 'تابع، فاتتني كلمة بعد الوقف') :
              needsRepeat ? <>أعد «{pendingLabel}» وحدها</> :
              pendingWord !== null ? <>تابع، وراجع «{pendingLabel}»</> :
              recitation.status === 'try_again' ? 'أعد الكلمة التالية' : 'أستمع'}</span>
            <bdi dir="ltr" data-testid="recognized-count">{verifiedCount}/{recitation.total}</bdi>
            <span>المس لإظهار الأزرار</span>
          </div>
        ) : null) : <>
        {/* Answer panel (bottom mode) */}
        {answerRevealed && answerMode === 'bottom' && renderAnswer && (
          <div className="border-t border-border bg-accent/30 px-3 py-3 animate-fade-in shrink-0">
            {renderAnswer(card)}
          </div>
        )}

        {/* Card info — compact in focus mode */}
        {!focusMode && (
          <div className="px-3 py-1 text-center shrink-0">
            <p className="font-arabic text-sm text-muted-foreground">
              {portalName === 'الغريب' && !answerRevealed ? (card.meta.wordText as string) || 'كلمة غريب' : card.label}
            </p>
            {card.lastReview > 0 && (
              <p className="text-[10px] text-muted-foreground/60 font-arabic">
                آخر مراجعة: {new Date(card.lastReview).toLocaleDateString('ar-SA')} · الفاصل: {formatInterval(card.interval)}
                {card.successCount != null && ` · ✓${card.successCount} ✗${card.failCount || 0}`}
              </p>
            )}
          </div>
        )}

        {showSettings && hifz && (
          <ReviewSettingsScreen value={display} change={changeDisplay}
            close={() => {setShowSettings(false);setControlsTap(0);}}
            order={<div className="space-y-1.5">
              <div className="flex flex-wrap gap-1.5">
                {([
                  { value: 'smart' as const, label: 'ذكي (الأقدم)' },
                  { value: 'mushaf' as const, label: 'ترتيب المصحف' },
                  { value: 'random' as const, label: 'عشوائي' },
                ]).map(opt => (
                  <Button
                    key={opt.value}
                    size="sm"
                    variant={queueOrder === opt.value ? 'default' : 'outline'}
                    className="text-[11px] h-7 px-2.5 font-arabic"
                    onClick={() => applyQueueOrder(opt.value)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              {queueOrder === 'random' && (
                <button onClick={() => applyQueueOrder('random')} className="text-[11px] text-primary font-arabic hover:underline">
                  إعادة الخلط الآن
                </button>
              )}
            </div>}
            review={settingsPanel}
            reveal={colorsPanel}
            audio={<SessionRevealAudioSettings
                  revealMode={revealMode}
                  onRevealMode={applyRevealMode}
                  wordRevealInterval={wordRevealInterval}
                  onWordRevealInterval={applyWordRevealInterval}
                  audioMode={audioMode}
                  onAudioMode={applyAudioMode}
                  answerMethod={answerMethod}
                  onAnswerMethod={applyAnswerMethod}
                  reciterId={reciterId}
                  onReciterChange={applyReciter}
                  crossSurah={crossSurah}
                  onCrossSurah={applyCrossSurah}
                  sessionPages={sessionPages}
                />}
            fonts={<SessionFontSettings sessionType={activeSessionType || 'tahfeez-review'}
              reviewSessionId={sessionId} fit={display.fit} onManualSize={()=>changeDisplay({fit:false})} />}
          />
        )}
        {showSettings && !hifz && (
          <div className="border-t border-border bg-card/95 px-3 py-3 shrink-0 max-h-[45vh] overflow-y-auto overscroll-contain space-y-3 animate-fade-in" dir="rtl">
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground font-arabic">ترتيب المراجعة</p>
              <div className="flex gap-1.5">
                {([
                  { value: 'smart' as const, label: 'ذكي (الأقدم)' },
                  { value: 'mushaf' as const, label: 'ترتيب المصحف' },
                  { value: 'random' as const, label: 'عشوائي' },
                ]).map(opt => (
                  <Button
                    key={opt.value}
                    size="sm"
                    variant={queueOrder === opt.value ? 'default' : 'outline'}
                    className="text-[11px] h-7 px-2.5 font-arabic"
                    onClick={() => applyQueueOrder(opt.value)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              {queueOrder === 'random' && (
                <button onClick={() => applyQueueOrder('random')} className="text-[11px] text-primary font-arabic hover:underline">
                  إعادة الخلط الآن
                </button>
              )}
            </div>
            {enableRevealModes && (
              <div className="border-t border-border pt-3">
                <SessionRevealAudioSettings
                  revealMode={revealMode}
                  onRevealMode={applyRevealMode}
                  wordRevealInterval={wordRevealInterval}
                  onWordRevealInterval={applyWordRevealInterval}
                  audioMode={audioMode}
                  onAudioMode={applyAudioMode}
                  answerMethod={answerMethod}
                  onAnswerMethod={applyAnswerMethod}
                  reciterId={reciterId}
                  onReciterChange={applyReciter}
                  crossSurah={crossSurah}
                  onCrossSurah={applyCrossSurah}
                  sessionPages={sessionPages}
                />
              </div>
            )}
            <SessionFontSettings sessionType={activeSessionType || 'tahfeez-review'} reviewSessionId={sessionId} compact />

            {ghareebFocus && <div className="grid grid-cols-2 gap-2 text-xs font-arabic">
              <button onClick={()=>toggleFlag(card.id)} aria-pressed={!!card.flagged} className="min-h-[44px] bg-muted rounded-lg flex items-center justify-center gap-1"><Flag className="h-4 w-4"/> {card.flagged?'إلغاء التمييز':'تمييز البطاقة'}</button>
              <button onClick={()=>{if(window.confirm('أرشفة البطاقة الحالية؟')){handleArchiveCard(card.id);setShowSettings(false);}}} className="min-h-[44px] bg-muted rounded-lg flex items-center justify-center gap-1"><Archive className="h-4 w-4"/> أرشفة البطاقة</button>
              {availableAnswerModes.length>1&&<button onClick={switchAnswerMode} className="min-h-[44px] bg-muted rounded-lg col-span-2">عرض: {ANSWER_MODE_LABEL[answerMode]}</button>}
            </div>}
            {settingsPanel}
            {headerExtra}
          </div>
        )}

        {/* Actions — always fixed at bottom */}
        <div className="border-t border-border bg-card/95 backdrop-blur-sm px-3 py-2 space-y-2 shrink-0 max-h-[74%] overflow-y-auto overscroll-contain" onScroll={hideByDefault ? showControls : undefined} style={{paddingBottom: 'max(8px, env(safe-area-inset-bottom))'}}> 
          {/* Focus mode: top bar with index + exit + counter + actions */}
          {focusMode && !ghareebFocus && (
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowIndex(!showIndex)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${showIndex ? 'bg-primary text-primary-foreground' : 'hover:bg-accent text-muted-foreground'}`}
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setShowSettings(v => !v)}
                  title="إعدادات الجلسة"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${showSettings ? 'bg-primary text-primary-foreground' : 'hover:bg-accent text-muted-foreground'}`}
                >
                  <Settings2 className="w-4 h-4" />
                </button>
                <span className="text-xs text-muted-foreground font-arabic">
                  {currentIdx + 1}/{total}
                  {passage.length > 1 && <span className="ms-2 text-primary font-bold" data-testid="passage-size">
                    {passage.length === 2 ? 'آيتان' : passage.length + (passage.length <= 10 ? ' آيات' : ' آية')}
                  </span>}
                  {delayedQueue.length > 0 && ` · ⏳${delayedQueue.length}`}
                  {nextDueCountdown && ` · ⏱${nextDueCountdown}`}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => toggleFlag(card.id)}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${card.flagged ? 'text-orange-500' : 'hover:bg-accent text-muted-foreground'}`}
                  title="تعليق"
                >
                  <Flag className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => handleArchiveCard(card.id)}
                  className="w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:bg-accent text-muted-foreground"
                  title="أرشفة"
                >
                  <Archive className="w-3.5 h-3.5" />
                </button>
                <button onClick={finishReviewSession} className="text-muted-foreground hover:text-foreground p-1 rounded">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Recitation — fully independent from text reveal */}
          {enableRevealModes && cardAyahRef && (
            <div className="grid grid-cols-3 gap-1 font-arabic">
              <Button size="sm" variant="outline" data-testid="play-previous" disabled={!prevRef(cardAyahRef)} className="text-xs h-auto min-h-10 px-1 whitespace-normal gap-1" onClick={playPrevious}>
                <Volume2 className="w-3.5 h-3.5" /> سماع الآية السابقة
              </Button>
              <Button size="sm" variant="outline" data-testid="play-current" className="text-xs h-auto min-h-10 px-1 whitespace-normal gap-1" onClick={playCurrent}>
                <Volume2 className="w-3.5 h-3.5" /> {passage.length > 1 ? 'سماع الآيات' : 'سماع الآية المخفية'}
              </Button>
              <Button size="sm" variant="outline" data-testid="play-next" disabled={!nextRef}
                className="text-xs h-auto min-h-10 px-1 whitespace-normal gap-1" onClick={playNext}>
                <Volume2 className="w-3.5 h-3.5" /> سماع الآية اللاحقة
              </Button>
              {playingAudio && <Button size="sm" data-testid="stop-review-audio" variant="secondary" className="col-span-3 gap-2" onClick={stopReviewAudio}>
                <Square className="h-4 w-4"/> إيقاف التلاوة
              </Button>}
            </div>
          )}

          {/* Word-by-word reveal controls */}
          {answerRevealed && wordByWord && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span className="text-[11px] text-muted-foreground font-arabic">
                {Math.min(revealedWords, totalCardWords)} / {totalCardWords}
              </span>
              {!fullyRevealed && activeRevealMode === 'wordByWordAuto' && (
                <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic gap-1" onClick={() => setAutoPaused(p => !p)}>
                  {autoPaused ? <><Play className="w-3.5 h-3.5" /> متابعة</> : <><Pause className="w-3.5 h-3.5" /> إيقاف مؤقت</>}
                </Button>
              )}
              {!fullyRevealed && (
                <>
                  <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic gap-1" onClick={revealNextWord}>
                    <SkipForward className="w-3.5 h-3.5" /> الكلمة التالية
                  </Button>
                  <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic gap-1" onClick={revealWholeAyah}>
                    <Eye className="w-3.5 h-3.5" /> إظهار الآية كاملة
                  </Button>
                </>
              )}
            </div>
          )}

          {!answerRevealed ? (

            <div className="space-y-2">
              {recitationOffered && recitationWords.length === 0 && (
                <p className="text-[11px] text-center text-muted-foreground font-arabic" data-testid="recitation-unavailable">
                  تعذّر تحديد الكلمات المخفية لهذه البطاقة، فالتسميع غير متاح لها — استخدم «إظهار الإجابة».
                </p>
              )}
              {recitationOffered && recitationWords.length > 0 && (
                <div className="space-y-1.5">
                  <Button
                    data-testid="recite-answer"
                    disabled={finishing || (recitation.status === 'starting' && !recitation.isListening)}
                    onClick={() => {
                      if (recitation.isListening) { void recitation.stop(); return; }
                      setShowSettings(false);
                      setShowIndex(false);
                      setControlsTap(0);
                      stopReviewAudio();
                      void recitation.start();
                    }}
                    variant={recitation.isListening ? 'destructive' : 'default'}
                    className="w-full font-arabic text-base gap-2"
                    size="lg"
                  >
                    {recitation.isListening ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                    {finishing ? 'اكتمل التسميع' : recitation.isListening ? 'إيقاف التسميع' : spoken > 0 ? 'متابعة التسميع' : 'التسميع كلمة بكلمة'}
                  </Button>
                  <div className="flex items-center justify-center gap-2 text-[11px] font-arabic text-muted-foreground">
                    <span data-testid="recognized-count"><bdi dir="ltr">{verifiedCount}/{recitation.total}</bdi> كلمات</span>
                    {spoken > 0 && !micBusy && <button className="text-primary underline px-1 py-1" type="button" onClick={() => void recitation.reset()}>من البداية</button>}
                    {recitation.isListening && <span role="status" className="font-bold text-primary">{recitation.detected ? 'تم التقاط الكلام' : 'أستمع الآن…'}</span>}
                    {recitation.status === 'starting' && <span>جارٍ تشغيل الميكروفون…</span>}
                    {pendingWord === null && recitation.status === 'try_again' && <span className="text-destructive">أعد الكلمة التالية</span>}
                    {recitation.status === 'correct' && <span className="text-primary">✓ تطابق</span>}
                  </div>
                  {recitation.native && !micBusy && <div className="flex items-center justify-center flex-wrap gap-1">
                    <Button type="button" size="sm" variant="outline" data-testid="android-dictation" className="text-xs gap-1"
                      onClick={() => { stopReviewAudio(); void recitation.dictate(); }}>
                      <Mic className="w-4 h-4" /> التسميع بميكروفون النظام
                    </Button>
                    {recitation.permissionDenied && <Button variant="link" size="sm" onClick={recitation.openSettings}>فتح إعدادات الإذن</Button>}
                  </div>}
                  {pendingWord !== null && (
                    <div className="text-center font-arabic text-sm space-y-1" data-testid="opening-check">
                      {missedAfterStop
                        ? <p>لم ألتقط أول كلمة بعد الوقف. يمكنك المتابعة ثم إعادة الكلمة مع التي تليها دون فصل.</p>
                        : <p>لم يتأكّد سماع «{pendingLabel}». {needsRepeat ? 'أعدها وحدها، وستبقى بقية قراءتك محفوظة.' : 'تابع القراءة ثم أعدها وحدها.'}</p>}
                      {needsRepeat && !missedAfterStop && (
                        <Button type="button" size="sm" variant="outline" onClick={handleRevealAnswer}>
                          راجعتُ نطق «{pendingLabel}» بنفسي
                        </Button>
                      )}
                    </div>
                  )}
                  {recitation.lastHeard && (
                    <details className="text-xs text-center text-muted-foreground" dir="rtl">
                      <summary className="cursor-pointer">ما سمعه التطبيق</summary>
                      <p className="max-h-14 overflow-y-auto">{recitation.lastHeard}</p>
                    </details>
                  )}
                  {recitation.error && (
                    <p role="alert" data-testid="recitation-error" className="rounded-md bg-destructive/10 px-2 py-1.5 text-xs leading-5 text-center text-destructive font-arabic">{recitation.error}</p>
                  )}
                </div>
              )}
              {showManualAnswer && <div className="flex gap-2">
                <Button onClick={handleRevealAnswer} className="flex-1 font-arabic text-base gap-2" size="lg">
                  <Eye className="w-5 h-5" />
                  إظهار الإجابة
                </Button>
                <Button onClick={handleSuspendCard} variant="outline" size="lg" className="font-arabic gap-1 text-destructive hover:bg-destructive/10">
                  <Ban className="w-4 h-4" />
                  {ghareebFocus?'تعليق البطاقة':'تعليق'}
                </Button>
              </div>}
              {!showManualAnswer && (
                <Button onClick={handleSuspendCard} variant="outline" size="lg" className="w-full font-arabic gap-1 text-destructive hover:bg-destructive/10">
                  <Ban className="w-4 h-4" />
                  {ghareebFocus?'تعليق البطاقة':'تعليق'}
                </Button>
              )}
              {!focusMode && availableAnswerModes.length > 1 && (
                <div className="flex items-center justify-center gap-3 text-[10px] text-muted-foreground font-arabic">
                  <button onClick={switchAnswerMode} className="flex items-center gap-1 hover:text-foreground transition-colors">
                    <Settings2 className="w-3 h-3" />
                    عرض: {ANSWER_MODE_LABEL[answerMode]}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Smart Timing Buttons */}
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground font-arabic text-center font-bold">{passage.length > 1 ? 'موعد الإعادة لجميع الآيات المعروضة' : '⏱ مدة الإعادة الذكية'}</p>
                {!fullyRevealed && <p className="text-xs text-center text-muted-foreground font-arabic">أكمل إظهار الآية لتحديد موعد مراجعتها.</p>}
                <div className="grid grid-cols-5 gap-2">
                  {[
                    { label: 'فوري', days: 0 },
                    { label: '١ دقيقة', days: 1 / 1440 },
                    { label: '٥ دقائق', days: 5 / 1440 },
                    { label: '١٠ دقائق', days: 10 / 1440 },
                    { label: 'ساعة', days: 1 / 24 },
                  ].map(({ label, days }) => (
                    <button
                      key={days}
                      disabled={!fullyRevealed}
                      onClick={() => handleRate(3, days)}
                      className="min-h-[44px] py-2 px-1 rounded-lg border-2 border-primary/30 bg-primary/5 text-sm font-arabic font-bold hover:bg-primary/15 hover:border-primary/50 transition-colors"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {showManualInterval ? (
                  <div className="grid grid-cols-5 gap-1.5 animate-fade-in">
                    {[
                      { label: 'يوم', days: 1 },
                      { label: '٣ أيام', days: 3 },
                      { label: 'أسبوع', days: 7 },
                      { label: 'أسبوعان', days: 14 },
                      { label: 'شهر', days: 30 },
                    ].map(({ label, days }) => (
                      <button
                        key={days}
                        disabled={!fullyRevealed}
                        onClick={() => handleRate(3, days)}
                        className="min-h-[44px] py-2 px-1 rounded-md border border-border text-[11px] font-arabic hover:bg-accent transition-colors"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex justify-center">
                    <button onClick={() => setShowManualInterval(true)} className="min-h-[44px] px-4 rounded-lg bg-muted text-xs text-primary font-arabic hover:underline">
                      مدد مراجعة أطول
                    </button>
                  </div>
                )}
              </div>

              {/* Difficulty Rating — collapsed */}
              {!focusMode && (
                <details className="group">
                  <summary className="text-[10px] text-muted-foreground font-arabic text-center cursor-pointer hover:text-foreground transition-colors list-none flex items-center justify-center gap-1">
                    <span>تقييم إضافي (اختياري)</span>
                    <span className="group-open:rotate-180 transition-transform">▼</span>
                  </summary>
                  <div className="mt-2 space-y-2">
                    <div className="grid grid-cols-4 gap-2">
                      {RATING_OPTIONS.map(({ rating, label, icon }) => {
                        const intervalInfo = intervals.find(i => i.rating === rating);
                        return (
                          <button
                            key={rating}
                            disabled={!fullyRevealed}
                            onClick={() => handleRate(rating)}
                            className="flex flex-col items-center gap-0.5 py-1.5 px-1 rounded-lg border border-border hover:bg-accent transition-colors"
                          >
                            <span className="text-base">{icon}</span>
                            <span className="font-arabic text-[10px]">{label}</span>
                            {intervalInfo && (
                              <span className="text-[8px] text-muted-foreground font-arabic">{formatInterval(intervalInfo.interval)}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </details>
              )}
            </>
          )}

          {/* Quick index dots — only outside focus mode */}
          {!focusMode && total <= 50 && (
            <div className="flex flex-wrap justify-center gap-1 pt-1">
              {activeQueue.map((entry, i) => (
                <button
                  key={`dot_${i}`}
                  onClick={() => goToCard(i)}
                  className={`w-2.5 h-2.5 rounded-full transition-colors ${
                    i === currentIdx ? 'bg-primary scale-125' :
                    archivedIds.has(entry.card.id) ? 'bg-muted-foreground/40' :
                    reviewedIds.has(entry.card.id) ? (ratingsMap.get(entry.card.id)! >= 3 ? 'bg-green-400' : 'bg-red-400') :
                    'bg-muted-foreground/20'
                  }`}
                  title={`بطاقة ${i + 1}`}
                />
              ))}
            </div>
          )}
        </div>
        </>}
      </div>
    </div>
  );
}
