import React, { useCallback, useEffect, useState } from 'react';
import { AutoPlayDebugPanel } from './AutoPlayDebugPanel';
import { useQuranData } from '@/hooks/useQuranData';
import { useAutoPlay } from '@/hooks/useAutoPlay';
import { useGhareebTimedRecitation } from '@/hooks/useGhareebTimedRecitation';
import { useGhareebSeenWords } from '@/hooks/useGhareebSeenWords';
import { GhareebRecitationControls, readTimedPreferences, type TimedPreferences } from './GhareebRecitationControls';
import { useKeepAwake } from '@/hooks/useKeepAwake';
import { GhareebWord } from '@/types/quran';
import { PageView } from './PageView';
import { MadinahPageView } from './MadinahPageView';
import { PageEndBanner } from './PageEndBanner';

import { GhareebReadingExtras } from './GhareebReadingExtras';
import { readTimedCheckpoint, type TimedReadingCheckpoint } from '@/utils/ghareebTimedMeaning';
import { GhareebReaderDock } from './GhareebReaderDock';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { AutoPlayControls } from './AutoPlayControls';
import { Toolbar } from './Toolbar';
import { QuranIndex } from './QuranIndex';
import { DiagnosticModeBadge } from './DiagnosticModeActivator';
import { FirstTimeSetupDialog } from './FirstTimeSetupDialog';
import { GhareebSRSPanel } from './GhareebSRSPanel';
import { useSettingsApplier } from '@/hooks/useSettingsApplier';
import { useSettingsStore } from '@/stores/settingsStore';
import { useDevDebugContextStore } from '@/stores/devDebugContextStore';
import { useDiagnosticModeStore } from '@/stores/diagnosticModeStore';
import { useHighlightOverrideStore } from '@/stores/highlightOverrideStore';
import { useTahfeezStore } from '@/stores/tahfeezStore';
import { useSRSStore } from '@/stores/srsStore';
import { useSessionsStore } from '@/stores/sessionsStore';
import { isGhareebReading, readingBounds, pageScope, nextReadingPage } from '@/utils/ghareebSessionSafety';
import { toast } from 'sonner';
import { Loader2, ChevronRight, ChevronLeft, Eye, EyeOff, GraduationCap, X, Settings, BookOpen } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { GhareebEntryDialog, GhareebEntryResetButton } from './GhareebEntryDialog';
import { SessionFontSettings } from './SessionFontSettings';
import { GhareebSourceSettings } from './GhareebSourceSettings';
import { GhareebMeaningQuizSetup, MeaningQuizConfig, DEFAULT_MEANING_QUIZ_CONFIG } from './GhareebMeaningQuizSetup';
import { GhareebMeaningQuiz } from './GhareebMeaningQuiz';

const NO_RENDERED_WORDS:GhareebWord[]=[];
export function QuranReader() {
  const [searchParams] = useSearchParams();
  const routeSessionId = searchParams.get('sessionId');
  const isResumeParam = searchParams.get('resume') === '1';
  const resolvedSessionId = routeSessionId;
  const routeSession = useSessionsStore(s=>s.sessions.find(x=>x.id===resolvedSessionId));
  const activeSessionType = routeSession?.type;
  const readingSession = isGhareebReading(activeSessionType);
  const readerSessionId = readingSession ? resolvedSessionId : null;
  const {
    pages, isLoading, error, currentPage, currentWordIndex, setCurrentWordIndex,
    totalPages, getCurrentPageData, getPageGhareebWords, allGhareebWords,
    goToPage, nextPage, prevPage, ghareebPageMap,
  } = useQuranData({ sessionId: readerSessionId, ghareeb:true, persistProgress:!resolvedSessionId || readingSession, initialPage:!readingSession ? routeSession?.startPage : undefined });
  const bounds = readingBounds(readingSession ? routeSession : undefined,totalPages);

  const settings = useSettingsApplier();
  const clearAllOverrides = useHighlightOverrideStore((s) => s.clearAllOverrides);
  useEffect(() => { clearAllOverrides(); }, [clearAllOverrides]);

  // Note: ghareeb-start-page is now handled inside useQuranData loadData
  // to avoid race condition with async setCurrentPage from saved progress

  // Auto-save session progress
  const updateSession = useSessionsStore((s) => s.updateSession);
  useEffect(() => {
    if (readerSessionId && !isLoading && !error && pages.length) updateSession(readerSessionId, { currentPage, lastOpenedAt: Date.now() });
  }, [currentPage, readerSessionId, updateSession, isLoading, error, pages.length]);
  
  const [renderedWords, setRenderedWords] = useState<GhareebWord[]>([]);
  const [renderedPage, setRenderedPage] = useState(0);
  const [timedNextPage, setTimedNextPage] = useState<number | null>(null);
  const [localTimedPrefs, setLocalTimedPrefs] = useState<TimedPreferences>(() => {
    try { return readTimedPreferences(JSON.parse(localStorage.getItem('ghareeb-timed-preferences') || 'null')); }
    catch { return readTimedPreferences(null); }
  });
  const savedTimedPrefs = useSessionsStore(s => s.sessions.find(x => x.id === resolvedSessionId)?.quizSettings?.ghareebTimedRecitation);
  const timedPrefs = resolvedSessionId ? readTimedPreferences(savedTimedPrefs,readingSession) : localTimedPrefs;
  const timedAllowed = !activeSessionType || activeSessionType === 'ghareeb-read' || activeSessionType === 'ghareeb';
  const timedEnabled = timedAllowed && timedPrefs.enabled;
  const saveTimedPrefs = (patch: Partial<TimedPreferences>) => {
    const next = { ...timedPrefs, ...patch };
    if (resolvedSessionId) {
      const session = useSessionsStore.getState().getSession(resolvedSessionId);
      if (session) updateSession(resolvedSessionId, { quizSettings: { ...session.quizSettings, ghareebTimedRecitation: next } });
    } else {
      setLocalTimedPrefs(next);
      try { localStorage.setItem('ghareeb-timed-preferences', JSON.stringify(next)); } catch { /* storage denied */ }
    }
  };
  const seen=useGhareebSeenWords(readerSessionId||'free',currentPage);
  const [selection,setSelection]=useState<{page:number;scope:string;key:string}|null>(null);
  const selectedWordKey=selection?.page===currentPage&&selection.scope===(readerSessionId||'free')?selection.key:undefined;
  const seenCount=React.useMemo(()=>new Set(renderedWords.filter(w=>seen.keys.has(w.uniqueKey)).map(w=>w.uniqueKey)).size,[renderedWords,seen.keys]);
  const displayedCount=React.useMemo(()=>new Set(renderedWords.map(w=>w.uniqueKey)).size,[renderedWords]);
  const [showIndex, setShowIndex] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [showSRS, setShowSRS] = useState(false);
  const [hideBars, setHideBars] = useState(false);
  const focusGestureRef=React.useRef(0);
  const previousReadingRef=React.useRef(false);
  const [showEntryDialog, setShowEntryDialog] = useState(false);
  const [showPageEndBanner, setShowPageEndBanner] = useState(false);
  const [pinchScale, setPinchScale] = useState(1);
  const pinchRef = React.useRef<{ startDist: number; startScale: number } | null>(null);
  const [showFirstTimeSetup, setShowFirstTimeSetup] = useState(() => !localStorage.getItem('quran-app-setup-done'));
  const contentRef = React.useRef<HTMLDivElement>(null);
  const pageContentRef = React.useRef<HTMLDivElement>(null);
  const swipeRef = React.useRef<{ startX: number; startY: number; startTime: number } | null>(null);
  const navigate = useNavigate();
  const tahfeezMode = useTahfeezStore((s) => s.selectionMode);
  const setTahfeezMode = useTahfeezStore((s) => s.setSelectionMode);
  const tahfeezSelectedCount = useTahfeezStore((s) => s.selectedWords.length);
  const clearTahfeezSelection = useTahfeezStore((s) => s.clearSelection);
  const srsDueCount = useSRSStore((s) => s.getDueCount('ghareeb'));
  const ghareebCards=useSRSStore(s=>s.cards);
  const masteryByKey=React.useMemo(()=>new Map(ghareebCards.filter(c=>c.type==='ghareeb'&&!c.archived).map(c=>[c.contentKey,(c.repetitions>=3&&c.interval>=7)?'mastered':'learning'] as const)),[ghareebCards]);

  const isMeaningQuizParam = searchParams.get('meaningQuiz') === '1';

  // ── Meaning Quiz state (separate from SRS) ────────────────────────────────
  type MQMode = 'closed' | 'setup' | 'quiz';
  const [mqMode, setMqMode] = useState<MQMode>('closed');
  const [mqPool, setMqPool] = useState<GhareebWord[]>([]);
  const [mqAllWords, setMqAllWords] = useState<GhareebWord[]>([]);
  const [mqConfig, setMqConfig] = useState<MeaningQuizConfig>(DEFAULT_MEANING_QUIZ_CONFIG);
  const [mqSessionId, setMqSessionId] = useState<string | undefined>(undefined);
  const [mqInitialIndex, setMqInitialIndex] = useState<number>(0);
  const sessionsApi = useSessionsStore();

  // Open SRS overlay only for ghareeb-review (NOT meaning-quiz now).
  useEffect(() => {
    if (activeSessionType === 'ghareeb-review') setShowSRS(true);
  }, [activeSessionType]);

  // Open meaning quiz overlay when resuming a meaning-quiz session.
  // Loads BOTH source books independently of the global ghareeb source so the
  // saved per-quiz `meaningSource` is honored on resume.
  useEffect(() => {
    if (!isMeaningQuizParam || activeSessionType !== 'ghareeb-meaning-quiz') return;
    if (!resolvedSessionId) return;
    const session = useSessionsStore.getState().getSession(resolvedSessionId);
    if (!session) return;
    const qs = (session.quizSettings || {}) as Record<string, unknown>;
    const pagesScope = Array.isArray(qs.pages) ? qs.pages.filter(p=>Number.isInteger(p)&&p>=1&&p<=604) as number[] : [];
    const cfg = { ...DEFAULT_MEANING_QUIZ_CONFIG, ...(qs.config as Partial<MeaningQuizConfig> || {}) };
    const initIdx = Math.max(0, Number(qs.currentIndex) || 0);
    let cancelled = false;
    (async () => {
      const { loadGhareebData } = await import('@/utils/ghareebLoader');
      const { filterWordsByMeaningSource } = await import('@/hooks/useAllGhareebSources');
      const map = await loadGhareebData({ sourceMode: 'both', sharedMeaningMode: 'both' });
      if (cancelled) return;
      const flat: GhareebWord[] = [];
      map.forEach((words) => words.forEach((w) => flat.push(w)));
      const filteredAll = filterWordsByMeaningSource(flat, cfg.meaningSource || 'muyassar');
      const scoped = pagesScope.length > 0 ? filteredAll.filter(w=>pagesScope.includes(w.pageNumber)) : filteredAll;
      const keys = Array.isArray(qs.poolKeys) ? qs.poolKeys.filter(k=>typeof k==='string') as string[] : [];
      const byKey = new Map(scoped.map(w=>[w.uniqueKey,w]));
      const pool = keys.length ? keys.flatMap(k=>byKey.has(k)?[byKey.get(k)!]:[]) : scoped;
      if (!pool.length) { toast.error('لم تعد كلمات الجلسة متاحة؛ اختر مصدر الغريب أو أنشئ تدريبًا جديدًا.'); setMqMode('setup'); return; }
      if(keys.length && pool.length!==keys.length) toast.warning('بعض كلمات الجلسة لم تعد متاحة في البيانات الحالية.');
      const limit = cfg.questionLimit;
      const finalPool = keys.length || qs.smartReview ? pool : limit && limit > 0 ? pool.slice(0, limit) : pool;
      setMqPool(finalPool);
      setMqAllWords(filteredAll);
      setMqConfig(cfg);
      setMqSessionId(resolvedSessionId);
      setMqInitialIndex(initIdx);
      setMqMode('quiz');
    })().catch(()=>{ if(!cancelled){toast.error('تعذر تحميل التدريب المحفوظ. أعد المحاولة من بوابة الجلسات.');setMqMode('setup');} });
    return () => { cancelled = true; };
  }, [isResumeParam, isMeaningQuizParam, activeSessionType, resolvedSessionId]);

  const ignoreOverlayNavigation = useCallback((_page:number)=>{},[]);
  const pageData = getCurrentPageData();
  const pageWords = getPageGhareebWords;

  // DEV Debug context
  const setDevDebugContext = useDevDebugContextStore((s) => s.setContext);
  const isDiagnosticEnabled = useDiagnosticModeStore((s) => s.isEnabled);
  const isDev = process.env.NODE_ENV !== 'production';

  useEffect(() => {
    if (!isDiagnosticEnabled && !isDev) return;
    if (!pageData) return;
    setDevDebugContext({
      source: 'reader', page: pageData, pageNumber: currentPage,
      ghareebWords: pageWords, renderedWords,
      invalidateCache: () => window.location.reload(),
      allPages: pages, ghareebPageMap, onNavigateToPage: goToPage,
    });
  }, [currentPage, pageData, pageWords, renderedWords, setDevDebugContext, isDiagnosticEnabled, isDev, pages, ghareebPageMap, goToPage]);

  const autoAdvancePage = useSettingsStore(s => s.settings.autoplay.autoAdvancePage);
  const autoPlayOnWordClick = useSettingsStore(s => s.settings.autoplay.autoPlayOnWordClick);
  const keepScreenAwake = useSettingsStore(s => s.settings.autoplay.keepScreenAwake ?? false);

  // Keep currentPage in a ref so handlePageEnd always reads the latest value (avoids stale closure)
  const currentPageRef = React.useRef(currentPage);
  useEffect(() => { currentPageRef.current = currentPage; }, [currentPage]);

  // ── ALWAYS use refs for range settings to avoid stale closures in setTimeout chains ──
  const autoAdvancePageRef = React.useRef(autoAdvancePage);
  useEffect(() => { autoAdvancePageRef.current = autoAdvancePage; }, [autoAdvancePage]);

  const getGhareebPagesRange = useCallback((): number[] | null => {
    const session = readerSessionId ? useSessionsStore.getState().getSession(readerSessionId) : undefined;
    if(session) return session.endPage ? pageScope('page-range',readingBounds(session).start,readingBounds(session).end) : null;
    const s=useSettingsStore.getState().settings.autoplay;
    return pageScope(s.ghareebRangeType,s.ghareebRangeFrom,s.ghareebRangeTo);
  },[readerSessionId]);
  const isLastPageInRange = useCallback(() => nextReadingPage(currentPage,getGhareebPagesRange(),true,bounds)===null,[currentPage,getGhareebPagesRange,bounds.start,bounds.end]);
  const handlePageEnd = useCallback(() => {
    const next = nextReadingPage(currentPageRef.current,getGhareebPagesRange(),autoAdvancePageRef.current,bounds);
    if(next===null){setShowPageEndBanner(true);return false;}
    setShowPageEndBanner(false);goToPage(next);return true;
  },[getGhareebPagesRange,bounds.start,bounds.end,goToPage]);

  const {
    isPlaying, speed, setSpeed, play, pause, resume, stop, nextWord, prevWord, jumpTo,
  } = useAutoPlay({
    words: renderedPage === currentPage ? renderedWords : NO_RENDERED_WORDS,
    wordsReady: renderedPage===currentPage&&!isLoading,
    currentWordIndex,
    setCurrentWordIndex,
    onPageEnd: handlePageEnd,
    portal: 'غريب',
    currentPage,
  });

  const timedReady = timedEnabled && renderedPage === currentPage && !isLoading && !showSRS && mqMode === 'closed' && !tahfeezMode && !showEntryDialog;
  const checkpointKey=readerSessionId?`ghareeb-timed-checkpoint-${readerSessionId}`:'ghareeb-timed-checkpoint-free';
  const saveCheckpoint=useCallback((checkpoint:TimedReadingCheckpoint|null)=>{
    try{if(checkpoint)localStorage.setItem(checkpointKey,JSON.stringify(checkpoint));else localStorage.removeItem(checkpointKey);}catch{/* progress storage unavailable */}
  },[checkpointKey]);
  const getCheckpoint=()=>{
    try{return readTimedCheckpoint(JSON.parse(localStorage.getItem(checkpointKey)||'null'),currentPage,timedPrefs.reciterId);}catch{return null;}
  };
  const timed = useGhareebTimedRecitation({
    enabled: timedReady, page: pageData, words: renderedWords,
    reciterId: timedPrefs.reciterId, rate: timedPrefs.rate, meaningPauseSeconds:timedPrefs.meaningPauseSeconds, autoWordRepeatCount:timedPrefs.autoWordRepeatCount, wordRepeatGapSeconds:timedPrefs.wordRepeatGapSeconds, smartPause:timedPrefs.smartPause,studyMode:timedPrefs.studyMode,meaningOffsetMs:timedPrefs.meaningOffsetMs,
    needsReview:index=>masteryByKey.get(renderedWords[index]?.uniqueKey)!=='mastered',
    onCheckpoint:saveCheckpoint,checkpointScope:checkpointKey,
    onMeaning: index => { if (index >= 0) setCurrentWordIndex(index); },
    onPageComplete: () => {
      const cur = currentPageRef.current;
      const next = nextReadingPage(cur,getGhareebPagesRange(),timedPrefs.continuePages,bounds);
      if (next !== null) {
        setTimedNextPage(next);
        goToPage(next);
      }
    },
  });
  useEffect(() => {
    if (timedEnabled) { stop(); setShowPageEndBanner(false); }
    else setTimedNextPage(null);
  }, [timedEnabled, stop]);
  useEffect(() => {
    if (timedNextPage !== null && timedNextPage === currentPage && timedReady) {
      setTimedNextPage(null);
      void timed.start();
    }
  }, [timedNextPage, currentPage, timedReady, timed.start]);
  useEffect(()=>{if(showSRS || mqMode!=='closed' || showEntryDialog || isLoading){pause();setTimedNextPage(null);}},[showSRS,mqMode,showEntryDialog,isLoading,pause]);
  const readingActive=timedEnabled?(timed.status==='playing'||timed.status==='holding'||timed.status==='loading'||timedNextPage!==null):isPlaying;
  useEffect(()=>{
    if(readingActive&&!previousReadingRef.current&&timedPrefs.focusOnPlay&&!tahfeezMode)setHideBars(true);
    if(!readingActive&&previousReadingRef.current)setHideBars(false);
    previousReadingRef.current=readingActive;
  },[readingActive,timedPrefs.focusOnPlay,tahfeezMode]);
  useEffect(()=>{
    if(!hideBars)return;
    const reveal=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();setHideBars(false);}};
    window.addEventListener('keydown',reveal);return()=>window.removeEventListener('keydown',reveal);
  },[hideBars]);
  useEffect(()=>{
    if(!readingActive||hideBars||!timedPrefs.focusOnPlay||showControls||showIndex||showSRS||showEntryDialog||mqMode!=='closed'||tahfeezMode)return;
    let timer:ReturnType<typeof setTimeout>;
    const restart=()=>{clearTimeout(timer);timer=setTimeout(()=>setHideBars(true),7000);};
    restart();document.addEventListener('pointerdown',restart);document.addEventListener('keydown',restart);
    return()=>{clearTimeout(timer);document.removeEventListener('pointerdown',restart);document.removeEventListener('keydown',restart);};
  },[readingActive,hideBars,timedPrefs.focusOnPlay,showControls,showIndex,showSRS,showEntryDialog,mqMode,tahfeezMode]);
  useKeepAwake(timedEnabled?timedPrefs.keepAwake&&readingActive:keepScreenAwake&&isPlaying);

  const handleRenderedWordsChange = useCallback((words: GhareebWord[]) => {
    if (settings.debugMode) console.log('[QuranReader] Rendered words:', words.length);
    setRenderedWords(words);
    setRenderedPage(currentPage);
  }, [settings.debugMode, currentPage]);

  useEffect(()=>{if(renderedPage===currentPage && currentWordIndex>=renderedWords.length && currentWordIndex>=0)setCurrentWordIndex(-1);},[renderedPage,currentPage,currentWordIndex,renderedWords.length,setCurrentWordIndex]);
  const handleWordClick = useCallback((word: GhareebWord, index: number) => {
    if (timedEnabled) { timed.stop(); setTimedNextPage(null); setSelection({page:currentPage,scope:readerSessionId||'free',key:word.uniqueKey});setCurrentWordIndex(index); return; }
    jumpTo(index);
    // Start autoplay on word click if setting enabled OR bars are hidden
    if ((autoPlayOnWordClick || hideBars) && !isPlaying) {
      // Use resume() instead of play() to start from the clicked word, not from 0
      resume();
    }
  }, [jumpTo, autoPlayOnWordClick, hideBars, isPlaying, resume, timedEnabled, timed.stop, setCurrentWordIndex,currentPage,readerSessionId]);

  const handlePlayPause = useCallback(() => {
    if (timedEnabled) {
      if (timed.status === 'playing') timed.pause();
      else if (timed.status === 'paused' || timed.status === 'holding') void timed.resume();
      else if (timed.status === 'loading') timed.stop();
      else if (timedReady) {
        if(selectedWordKey){timed.repeat('word',selectedWordKey);}
        else void timed.start(getCheckpoint());
      }
      return;
    }
    if(isPlaying) pause(); else if(currentWordIndex>=0 && currentWordIndex<renderedWords.length) resume(); else play();
  }, [isPlaying, play, pause, resume, currentWordIndex, renderedWords.length, timedEnabled, timedReady, timed.status, timed.pause, timed.resume, timed.stop, timed.start, currentPage,checkpointKey,timedPrefs.reciterId,selectedWordKey,timed.repeat]);
  useEffect(()=>{if(timed.status==='playing')setSelection(null);},[timed.status]);
  const handleRepeat=(kind:'word'|'ayah')=>{
    if(!timedReady)return;
    if(timed.repeat(kind,selectedWordKey,kind==='word'?timedPrefs.wordRepeatCount:timedPrefs.ayahRepeatCount)){setTimedNextPage(null);setShowControls(false);if(timedPrefs.focusOnPlay)setHideBars(true);}
    else toast.info(kind==='word'?'اختر كلمة أو انتظر نطق كلمة ذات توقيت موثوق.':'اختر كلمة أو شغّل التلاوة أولًا.');
  };

  // ── Banner action handlers ────────────────────────────────────────────────
  const handleBannerRepeat = useCallback(() => {
    setShowPageEndBanner(false);
    play();
  }, [play]);

  const handleBannerNextPage = useCallback(() => {
    setShowPageEndBanner(false);
    const next=nextReadingPage(currentPageRef.current,getGhareebPagesRange(),true,bounds);
    if(next!==null) goToPage(next);
  }, [getGhareebPagesRange,bounds.start,bounds.end,goToPage]);

  const handleBannerRevealAll = useCallback(() => {
    const lastIdx = renderedWords.length - 1;
    if (lastIdx >= 0) jumpTo(lastIdx);
  }, [renderedWords.length, jumpTo]);

  const handleBannerStop = useCallback(() => {
    setShowPageEndBanner(false);
    stop();
  }, [stop]);

  // Pinch-to-zoom handler
  useEffect(() => {
    const el = pageContentRef.current;
    if (!el) return;
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        focusGestureRef.current=Date.now();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchRef.current = { startDist: Math.hypot(dx, dy), startScale: pinchScale };
      } else if (e.touches.length === 1) {
        swipeRef.current = { startX: e.touches[0].clientX, startY: e.touches[0].clientY, startTime: Date.now() };
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const newScale = Math.min(3, Math.max(0.5, pinchRef.current.startScale * (dist / pinchRef.current.startDist)));
        setPinchScale(newScale);
      }
      if (e.touches.length === 1 && swipeRef.current) {
        // Cancel swipe if vertical movement is dominant
        const dy = Math.abs(e.touches[0].clientY - swipeRef.current.startY);
        const dx = Math.abs(e.touches[0].clientX - swipeRef.current.startX);
        if (dy > dx * 1.5) swipeRef.current = null;
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      // Handle swipe for page navigation
      if (swipeRef.current && e.changedTouches.length === 1) {
        const dx = e.changedTouches[0].clientX - swipeRef.current.startX;
        const dy = Math.abs(e.changedTouches[0].clientY - swipeRef.current.startY);
        const elapsed = Date.now() - swipeRef.current.startTime;
        const absDx = Math.abs(dx);
        // Require: horizontal > 60px, faster than 400ms, and more horizontal than vertical
        if (absDx > 60 && elapsed < 400 && absDx > dy * 1.5) {
          focusGestureRef.current=Date.now();
          setTimedNextPage(null);setShowPageEndBanner(false);
          // RTL: swipe left = next page, swipe right = prev page (reversed for RTL)
          if (dx < 0) nextPage();
          else prevPage();
        }
      }
      swipeRef.current = null;
      pinchRef.current = null;
    };
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [pinchScale, nextPage, prevPage]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" dir="rtl">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 mx-auto rounded-full bg-primary/10 flex items-center justify-center">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
          </div>
          <p className="font-arabic text-muted-foreground">جاري تحميل القرآن الكريم...</p>
        </div>
      </div>
    );
  }

  if (error || pages.length === 0) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4" dir="rtl">
        <div className="page-frame p-8 max-w-md text-center">
          <p className="font-arabic text-destructive text-lg mb-2">{error || 'لم يتم تحميل البيانات'}</p>
          <p className="font-arabic text-muted-foreground text-sm">تأكد من وجود ملفات البيانات في مجلد public/data</p>
        </div>
      </div>
    );
  }

  const meaningActive = timedEnabled ? timed.activeIndex >= 0 && !timed.recalling : isPlaying || currentWordIndex >= 0;

  return (
    <div className={`bg-background flex ${hideBars?"h-[100dvh] overflow-hidden":"min-h-screen"}`} data-ghareeb-focus={hideBars?"true":"false"} dir="rtl" ref={contentRef}>
      {!hideBars&&<DiagnosticModeBadge />}
      <FirstTimeSetupDialog open={showFirstTimeSetup} onClose={() => setShowFirstTimeSetup(false)} />
      <GhareebEntryDialog open={showEntryDialog} onClose={() => setShowEntryDialog(false)} onApply={page=>{if(page!==undefined)goToPage(page);}} />

      {/* SRS Review Panel */}
      {showSRS && (
        <div className="fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowSRS(false)} />
          <div className="relative z-50 w-full max-w-md h-[100dvh] bg-background border-l border-border shadow-xl overflow-auto mr-auto">
            <GhareebSRSPanel
              onClose={()=>setShowSRS(false)}
              pageWords={pageWords}
              allWords={allGhareebWords}
              currentPage={currentPage}
              resumeSessionId={activeSessionType === 'ghareeb-review' ? resolvedSessionId : null}
              resumeMeaningQuizSessionId={isResumeParam && isMeaningQuizParam && activeSessionType === 'ghareeb-meaning-quiz' ? resolvedSessionId : null}
              onNavigateToPage={ignoreOverlayNavigation}
              renderPageWithHighlight={(pg, wordKey, highlightStyle) => {
                const pgData = pages.find(p => p.pageNumber === pg);
                if (!pgData) return null;
                const pgWords = allGhareebWords.filter(w => w.pageNumber === pg);
                const hlVars: Record<string, string> = {
                  '--ghareeb-active-color': 'hsl(var(--primary))',
                  '--ghareeb-active-bg': 'hsl(var(--primary) / 0.14)',
                  '--ghareeb-active-border': 'hsl(var(--primary))',
                  '--ghareeb-active-shadow': '0 0 0 2px hsl(var(--primary) / 0.18)',
                };
                if (highlightStyle === 'color') {
                  hlVars['--ghareeb-active-color'] = 'hsl(var(--primary))';
                } else if (highlightStyle === 'border') {
                  hlVars['--ghareeb-active-border'] = 'hsl(var(--primary))';
                } else if (highlightStyle === 'bg') {
                  hlVars['--ghareeb-active-bg'] = 'hsl(var(--primary) / 0.2)';
                }
                return (
                  <div
                    className="relative"
                    style={hlVars as React.CSSProperties}
                    data-ghareeb-review-surface="true"
                    data-srs-highlight-style={highlightStyle}
                    data-srs-word-key={wordKey}
                  >
                    <PageView
                      page={pgData}
                      ghareebWords={pgWords}
                      highlightedWordIndex={-1}
                      highlightedWordKey={wordKey}
                      activeHighlightStyle={highlightStyle}
                      meaningEnabled={false}
                      disablePopover
                      onWordClick={() => {}}
                    />
                  </div>
                );
              }}
            />
          </div>
        </div>
      )}

      {/* Meaning Quiz Overlay (separate from SRS) */}
      {mqMode !== 'closed' && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setMqMode('closed')}
          />
          <div className="relative z-50 w-full max-w-md h-[100dvh] bg-background border-l border-border shadow-xl overflow-hidden mr-auto flex flex-col">
            {mqMode === 'setup' && (
              <GhareebMeaningQuizSetup
                allWords={allGhareebWords}
                currentPage={currentPage}
                onClose={() => setMqMode('closed')}
                onStart={({ pool, quizAllWords, config, sessionId, isPreview }) => {
                  setMqPool(pool);
                  setMqAllWords(quizAllWords);
                  setMqConfig(config);
                  setMqSessionId(isPreview ? undefined : sessionId);
                  setMqInitialIndex(0);
                  setMqMode('quiz');
                }}
              />
            )}
            {mqMode === 'quiz' && (
              <GhareebMeaningQuiz
                pool={mqPool}
                allWords={mqAllWords.length ? mqAllWords : allGhareebWords}
                config={mqConfig}
                sessionId={mqSessionId}
                initialIndex={mqInitialIndex}
                onClose={() => setMqMode('closed')}
                onNavigateToPage={ignoreOverlayNavigation}
                onSourceChange={async (src) => {
                  // Re-load both source books and re-filter pool/allWords for new source.
                  const { loadGhareebData } = await import('@/utils/ghareebLoader');
                  const { filterWordsByMeaningSource } = await import('@/hooks/useAllGhareebSources');
                  const map = await loadGhareebData({ sourceMode: 'both', sharedMeaningMode: 'both' });
                  const flat: GhareebWord[] = [];
                  map.forEach((words) => words.forEach((w) => flat.push(w)));
                  const filteredAll = filterWordsByMeaningSource(flat, src);
                  // Keep the same page scope from the current pool (or session).
                  const sess = mqSessionId ? useSessionsStore.getState().getSession(mqSessionId) : undefined;
                  const sessPages = (sess?.quizSettings as Record<string, unknown> | undefined)?.pages as number[] | undefined;
                  const scopePages = sessPages && sessPages.length > 0
                    ? sessPages
                    : Array.from(new Set(mqPool.map((w) => w.pageNumber)));
                  const newPool = scopePages.length > 0
                    ? filteredAll.filter((w) => scopePages.includes(w.pageNumber))
                    : filteredAll;
                  if (newPool.length === 0) {
                    throw new Error('لا توجد كلمات من هذا المصدر في النطاق المختار');
                  }
                  const limit = mqConfig.questionLimit;
                  const finalPool = limit && limit > 0 ? newPool.slice(0, limit) : newPool;
                  if(mqSessionId){const sess=useSessionsStore.getState().getSession(mqSessionId); if(sess)updateSession(mqSessionId,{quizSettings:{...sess.quizSettings,poolKeys:finalPool.map(w=>w.uniqueKey),quizCheckpoint:undefined,currentIndex:0,correct:0,wrong:0}});}
                  setMqInitialIndex(0);
                  setMqAllWords(filteredAll);
                  setMqPool(finalPool);
                  setMqConfig({ ...mqConfig, meaningSource: src });
                }}
                renderPage={(pg) => {
                  const pgData = pages.find((p) => p.pageNumber === pg);
                  if (!pgData) return null;
                  const pgWords = (mqAllWords.length ? mqAllWords : allGhareebWords).filter((w) => w.pageNumber === pg);
                  return (
                    <PageView
                      page={pgData}
                      ghareebWords={pgWords}
                      highlightedWordIndex={-1}
                      meaningEnabled={false}
                      disablePopover
                      onWordClick={() => {}}
                    />
                  );
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Index Sidebar */}
      {showIndex && (
        <div className="fixed inset-0 z-40 flex">
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowIndex(false)} />
          <div className="relative z-50 w-[min(92vw,22rem)] h-[100dvh] shrink-0 border-l border-border shadow-xl bg-card" role="dialog" aria-label="فهرس المصحف">
            <QuranIndex currentPage={currentPage} minPage={bounds.start} maxPage={bounds.end} onNavigateToPage={(page)=>{setTimedNextPage(null);setShowPageEndBanner(false);goToPage(page);}} onClose={() => setShowIndex(false)} />
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        {!hideBars && (
          <div className="sticky top-0 z-30 bg-background/95 backdrop-blur-md border-b border-border/50" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            <div className="max-w-2xl mx-auto px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <Toolbar
                  readerLayout
                  isPlaying={timedEnabled ? timed.status === 'playing' : isPlaying}
                  onPlayPause={handlePlayPause}
                  wordsCount={renderedWords.length}
                  currentWordIndex={currentWordIndex}
                  currentPage={currentPage}
                  pages={pages}
                  pageWords={renderedWords}
                  allWords={allGhareebWords}
                  renderedWords={renderedWords}
                  onNavigateToPage={goToPage}
                  onHighlightWord={(index) => { if (timedEnabled) { timed.stop(); setCurrentWordIndex(index); } else jumpTo(index); }}
                  onRefreshData={() => window.location.reload()}
                  onForceRebuild={() => window.location.reload()}
                />
              </div>
            </div>
          </div>
        )}

        {timedAllowed && !hideBars && (
          <GhareebRecitationControls
            externalPlayback
            prefs={timedPrefs}
            onChange={patch => {
              if (patch.enabled !== undefined || patch.reciterId !== undefined) {
                timed.stop(); setTimedNextPage(null); stop();
              }
              saveTimedPrefs(patch);
            }}
            status={timed.status}
            holdSeconds={timed.holdSeconds} repeatGapActive={timed.repeatGapActive}
            recalling={timed.recalling}
            error={timed.error}
            unmatched={timed.unmatched}
            activeRef={timed.activeRef}
            ready={timedReady}
            onPlayPause={handlePlayPause}
            onStop={() => { setTimedNextPage(null); timed.stop(); setCurrentWordIndex(-1); }}
          />
        )}
        {readingSession && !hideBars && <div className="mx-auto w-full max-w-2xl px-3 pt-1 font-arabic text-xs text-muted-foreground" role="status">{routeSession?.name} · ص {bounds.start}–{bounds.end}</div>}
        {/* Page Content */}
        <div
          className={hideBars?"w-full max-w-2xl mx-auto flex-1 min-h-0 overflow-y-auto overscroll-contain px-0":"w-full max-w-2xl mx-auto px-1 sm:px-3 py-2 sm:py-6"}
          ref={pageContentRef}
          data-ghareeb-reader-surface="true"
          data-ghareeb-reader-scroll={hideBars?'true':undefined}
          aria-label={hideBars?'صفحة المصحف، المس الصفحة لإظهار الأزرار':undefined}
          tabIndex={hideBars?0:undefined}
          onClickCapture={e=>{if(hideBars&&Date.now()-focusGestureRef.current>350){e.preventDefault();e.stopPropagation();setHideBars(false);}}}
          onKeyDown={e=>{if(hideBars&&(e.key==='Enter'||e.key===' '||e.key==='Escape')){e.preventDefault();setHideBars(false);}}}
          style={hideBars?{paddingTop:'env(safe-area-inset-top)',paddingBottom:'env(safe-area-inset-bottom)'}:undefined}
        >
          {!hideBars && settings.debugMode && isPlaying && (
            <div className="fixed top-16 right-4 z-50 bg-black/80 text-white text-xs px-3 py-2 rounded-lg font-mono">
              Running {currentWordIndex + 1} / {renderedWords.length}
            </div>
          )}
          {!hideBars&&<AutoPlayDebugPanel visible={!!settings.debugMode} />}

          <div style={{ transform: pinchScale !== 1 ? `scale(${pinchScale})` : undefined, transformOrigin: 'center center', transition: 'transform 0.1s ease-out' }}>
            {pageData ? (
              <PageView
                page={pageData}
                ghareebWords={pageWords}
                highlightedWordIndex={timedEnabled && timed.status !== 'idle' ? timed.activeIndex : currentWordIndex}
                meaningEnabled={meaningActive}
                isPlaying={timedEnabled ? timed.status === 'playing' || timed.status === 'paused' || timed.status === 'holding' || timed.repeatGapActive : isPlaying}
                onWordClick={handleWordClick}
                onRenderedWordsChange={handleRenderedWordsChange}
                hidePageBadge={hideBars}
                masteryByKey={timedPrefs.masteryColors?masteryByKey:undefined}
                seenWordKeys={timedPrefs.seenColors?seen.keys:undefined}
                onMeaningShown={seen.mark}
                suppressMeaning={timedEnabled&&timed.recalling}
              />
            ) : null}
          </div>
        </div>

        {!hideBars && (
          <div data-ghareeb-bottom-bar className="sticky bottom-0 z-30 bg-background/95 backdrop-blur-md border-t border-border/70 mt-auto" style={{paddingBottom:'env(safe-area-inset-bottom)'}}>
            <div className="max-w-2xl mx-auto px-2 py-2">
              <GhareebReaderDock page={currentPage} minPage={bounds.start} maxPage={bounds.end} totalPages={totalPages}
                playing={timedEnabled ? timed.status==='playing' : isPlaying}
                holding={timedEnabled && timed.status==='holding'} holdSeconds={timed.holdSeconds} recalling={timed.recalling}
                paused={timedEnabled ? timed.status==='paused' || timed.status==='holding' : !isPlaying && currentWordIndex>=0}
                loading={timedEnabled && timed.status==='loading'}
                canPlay={timedEnabled ? timedReady : renderedPage===currentPage && renderedWords.length>0}
                canStop={timedEnabled ? timed.status!=='idle' : isPlaying || currentWordIndex>=0}
                timed={timedEnabled} wordsCount={displayedCount} wordIndex={currentWordIndex} dueCount={srsDueCount}
                seenCount={seenCount} showSeen={timedPrefs.seenColors}
                canReplayWord={timedReady&&timed.status!=='loading'&&(!!selectedWordKey||timed.canReplayWord)} canReplayAyah={timedReady&&timed.status!=='loading'&&(!!selectedWordKey||timed.canReplayAyah)}
                onRepeatWord={()=>handleRepeat('word')} onRepeatAyah={()=>handleRepeat('ayah')}
                wordRepeatCount={timedPrefs.wordRepeatCount} ayahRepeatCount={timedPrefs.ayahRepeatCount}
                onWordRepeatCount={count=>saveTimedPrefs({wordRepeatCount:count})} onAyahRepeatCount={count=>saveTimedPrefs({ayahRepeatCount:count})}
                repeatProgress={timed.repeatProgress}
                onPrev={()=>{setTimedNextPage(null);setShowPageEndBanner(false);prevPage();}}
                onNext={()=>{setTimedNextPage(null);setShowPageEndBanner(false);nextPage();}}
                onIndex={()=>setShowIndex(true)} onPlayPause={handlePlayPause}
                onStop={()=>{setShowPageEndBanner(false);setTimedNextPage(null);if(timedEnabled){timed.stop();setSelection(null);setCurrentWordIndex(-1);}else stop();}}
                onReview={()=>setShowSRS(true)} onQuiz={()=>setMqMode('setup')} onTools={()=>setShowControls(true)} />
              {tahfeezMode && (
                <div className="flex items-center justify-between flex-wrap gap-2 border-t border-border pt-2 mt-2 font-arabic text-xs">
                  <span className="text-primary font-bold">التحديد ({tahfeezSelectedCount})</span>
                  <button onClick={clearTahfeezSelection} disabled={!tahfeezSelectedCount} className="min-h-[44px] rounded-lg bg-muted px-3 disabled:opacity-40">مسح التحديد</button>
                  <button onClick={()=>navigate('/tahfeez')} className="min-h-[44px] rounded-lg bg-primary text-primary-foreground px-3">بوابة التحفيظ</button>
                </div>
              )}
            </div>
          </div>
        )}
        <Dialog open={showControls} onOpenChange={setShowControls}>
          <DialogContent className="font-arabic max-h-[85dvh] overflow-y-auto overscroll-contain w-[calc(100%-1rem)] gap-3">

            <DialogHeader className="pe-10 text-right">
              <DialogTitle>أدوات القراءة</DialogTitle>
              <DialogDescription>التنقل وتخصيص عرض الغريب</DialogDescription>
            </DialogHeader>
            <section className="rounded-lg border border-border p-2 space-y-1">
              <label className="flex items-center justify-between min-h-[44px] gap-2 text-sm">إخفاء الأزرار تلقائيًا عند القراءة<input type="checkbox" aria-label="إخفاء الأزرار تلقائيًا عند القراءة" checked={timedPrefs.focusOnPlay} onChange={e=>saveTimedPrefs({focusOnPlay:e.target.checked})} className="w-5 h-5 accent-primary"/></label>
              <p className="text-xs text-muted-foreground">المس صفحة المصحف لإظهار الأزرار مجددًا.</p>
              <label className="flex items-center justify-between min-h-[44px] gap-2 text-sm">تمييز المعاني التي ظهرت<input type="checkbox" aria-label="تمييز المعاني التي ظهرت" checked={timedPrefs.seenColors} onChange={e=>saveTimedPrefs({seenColors:e.target.checked})} className="w-5 h-5 accent-primary"/></label>
              {timedPrefs.seenColors&&<div className="flex flex-wrap items-center gap-2 text-xs"><span className="rounded bg-emerald-100 text-emerald-900 px-2 py-1">ظهر المعنى</span><span className="rounded bg-slate-200 text-slate-700 px-2 py-1">لم يظهر</span><span className="rounded bg-sky-200 text-sky-900 px-2 py-1">الكلمة الحالية</span><span>{seenCount}/{displayedCount}</span></div>}
              <label className="flex items-center justify-between min-h-[44px] gap-2 text-sm">إبقاء الشاشة مضاءة عند التلاوة<input type="checkbox" aria-label="إبقاء الشاشة مضاءة عند التلاوة" checked={timedPrefs.keepAwake} onChange={e=>saveTimedPrefs({keepAwake:e.target.checked})} className="w-5 h-5 accent-primary"/></label>
              <label className="flex items-center justify-between min-h-[44px] gap-2 text-sm">متابعة الصفحات تلقائيًا<input type="checkbox" aria-label="متابعة الصفحات تلقائيًا" checked={timedPrefs.continuePages} onChange={e=>saveTimedPrefs({continuePages:e.target.checked})} className="w-5 h-5 accent-primary"/></label>
              <label className="flex items-center justify-between min-h-[44px] gap-2 text-sm">تمييز الكلمات بحسب الإتقان<input type="checkbox" aria-label="تمييز الكلمات بحسب الإتقان" checked={timedPrefs.masteryColors} onChange={e=>saveTimedPrefs({masteryColors:e.target.checked})} className="w-5 h-5 accent-primary"/></label>
              {timedPrefs.masteryColors&&<p className="text-xs text-muted-foreground"><span className="text-green-700">خط أخضر: متقنة</span> · <span className="text-orange-600">خط برتقالي: قيد المراجعة</span></p>}
            </section>
            {timedEnabled&&<section className="rounded-lg border border-border p-2 space-y-2">
              <h3 className="text-xs text-muted-foreground font-semibold">إعادة التلاوة</h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button disabled={!timedReady} onClick={()=>{saveCheckpoint(null);setSelection(null);setShowControls(false);if(timedPrefs.focusOnPlay)setHideBars(true);void timed.start();}} className="col-span-2 min-h-[44px] rounded-lg bg-muted disabled:opacity-40">التلاوة من بداية الصفحة</button>
                <button disabled={!seenCount} onClick={()=>{if(window.confirm('مسح علامة ظهور المعاني في هذه الصفحة فقط؟'))seen.reset();}} className="col-span-2 min-h-[44px] rounded-lg border border-border disabled:opacity-40">إعادة تمييز الصفحة من جديد</button>
              </div>
            </section>}
                <button onClick={()=>{timed.stop();setTimedNextPage(null);saveTimedPrefs(readTimedPreferences(null,readingSession));toast.success('استُعيدت الإعدادات الموصى بها دون حذف الجلسة');}} className="w-full min-h-[44px] rounded-lg border border-border">استعادة الإعدادات الموصى بها</button>
            <GhareebReadingExtras page={currentPage} bounds={bounds} sessionId={readerSessionId} word={renderedWords[timed.activeIndex>=0?timed.activeIndex:currentWordIndex]} allWords={allGhareebWords} reciterId={timedPrefs.reciterId} onReciterChange={id=>{timed.stop();setTimedNextPage(null);saveTimedPrefs({reciterId:id});}}/>
            <section className="space-y-2">
              <h3 className="text-xs text-muted-foreground font-semibold">التنقل</h3>
              <div className="grid grid-cols-2 gap-2">
                <button className="min-h-[44px] rounded-lg border border-border flex items-center justify-center gap-1 text-sm disabled:opacity-40" disabled={currentPage<=bounds.start} onClick={()=>{setTimedNextPage(null);setShowPageEndBanner(false);goToPage(bounds.start);setShowControls(false);}}><ChevronRight className="h-4 w-4"/>الصفحة الأولى</button>
                <button className="min-h-[44px] rounded-lg border border-border flex items-center justify-center gap-1 text-sm disabled:opacity-40" disabled={currentPage>=bounds.end} onClick={()=>{setTimedNextPage(null);setShowPageEndBanner(false);goToPage(bounds.end);setShowControls(false);}}>الصفحة الأخيرة<ChevronLeft className="h-4 w-4"/></button>
              </div>
            </section>
            {!timedEnabled && renderedWords.length>0 && <section className="rounded-lg border border-border p-3 space-y-3">
              <h3 className="text-sm font-semibold">سرعة ظهور المعاني</h3>
              <AutoPlayControls showPlayback={false} isPlaying={isPlaying} speed={speed} wordsCount={renderedWords.length} currentWordIndex={currentWordIndex}
                onPlay={play} onPause={pause} onStop={stop} onNext={nextWord} onPrev={prevWord} onSpeedChange={setSpeed}/>
            </section>}
            <details className="rounded-lg border border-border px-3">
              <summary className="min-h-[44px] cursor-pointer flex items-center gap-2 text-sm"><Settings className="h-4 w-4"/> إعدادات خط الجلسة</summary>
              <div className="pb-3"><SessionFontSettings sessionType={activeSessionType || 'ghareeb'} compact/></div>
            </details>
            <details className="rounded-lg border border-border px-3">
              <summary className="min-h-[44px] cursor-pointer flex items-center gap-2 text-sm"><BookOpen className="h-4 w-4"/> مصادر الكلمات والمعاني</summary>
              <div className="pb-3"><GhareebSourceSettings compact/></div>
            </details>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <button className="min-h-[44px] rounded-lg bg-muted flex items-center justify-center gap-2" onClick={()=>{setShowControls(false);setHideBars(true);}}><EyeOff className="h-4 w-4"/> وضع التركيز</button>
              <button className="min-h-[44px] rounded-lg bg-muted flex items-center justify-center gap-2" onClick={()=>navigate('/sessions')}><BookOpen className="h-4 w-4"/> جلساتي</button>
              <button className="min-h-[44px] rounded-lg bg-muted flex items-center justify-center gap-2" onClick={()=>navigate('/tahfeez')}><GraduationCap className="h-4 w-4"/> بوابة التحفيظ{tahfeezSelectedCount>0?` (${tahfeezSelectedCount})`:''}</button>
              {!resolvedSessionId && <GhareebEntryResetButton onReset={()=>{setShowControls(false);setShowEntryDialog(true);}}/>}
            </div>
            <button className="min-h-[44px] bg-primary text-primary-foreground rounded-lg font-semibold" onClick={()=>setShowControls(false)}>تم</button>
          </DialogContent>
        </Dialog>

        {/* Page End Banner - shows when autoplay finishes a page */}
        <PageEndBanner
          visible={showPageEndBanner && !timedEnabled && !hideBars}
          onRepeat={handleBannerRepeat}
          onNextPage={handleBannerNextPage}
          onRevealAll={handleBannerRevealAll}
          onStop={handleBannerStop}
          isLastPage={isLastPageInRange()}
        />

      </div>
    </div>
  );
}
