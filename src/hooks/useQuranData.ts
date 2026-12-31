import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { QuranPage, GhareebWord, SavedProgress } from '@/types/quran';
import { parseMushafText } from '@/utils/quranParser';
import { loadGhareebData, getWordsForPage } from '@/utils/ghareebLoader';
import { useDataStore } from '@/stores/dataStore';
import { getData } from '@/services/dataSource';
import { useSessionsStore } from '@/stores/sessionsStore';
import { readingBounds, readingProgress, clampPage } from '@/utils/ghareebSessionSafety';
import { useSettingsStore } from '@/stores/settingsStore';
import { DEFAULT_GHAREEB_SOURCE_SETTINGS, normalizeGhareebSourceSettings } from '@/services/ghareebSourceSettings';

const STORAGE_KEY = 'quran-app-progress';
const GHAREEB_FREE_KEY='quran-app-ghareeb-progress';

/**
 * @param options.sessionId — when provided, page position is persisted
 *   per-session (key: `quran-app-progress-{sessionId}`) and the global
 *   key is NOT written, keeping each session's position independent.
 */
export function useQuranData(options?: { sessionId?: string | null; ghareeb?: boolean; persistProgress?: boolean; initialPage?: number }) {
  const sessionId = options?.sessionId ?? null;
  const ghareeb = options?.ghareeb === true;
  const persistProgress = options?.persistProgress !== false;
  const positionLoaded = useRef(false);
  const initialPage = options?.initialPage;
  const [pages, setPages] = useState<QuranPage[]>([]);
  const [ghareebPageMap, setGhareebPageMap] = useState<Map<number, GhareebWord[]>>(new Map());
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Get user overrides from dataStore
  const applyOverrides = useDataStore((s) => s.applyOverrides);
  const userOverrides = useDataStore((s) => s.userOverrides);
  const storedGhareebSourceMode = useSettingsStore((s) => s.settings.ghareebSources?.sourceMode);
  const storedGhareebSharedMeaningMode = useSettingsStore((s) => s.settings.ghareebSources?.sharedMeaningMode);
  const ghareebSourceSettings = useMemo(() => normalizeGhareebSourceSettings({
    sourceMode: storedGhareebSourceMode,
    sharedMeaningMode: storedGhareebSharedMeaningMode,
  }), [storedGhareebSourceMode, storedGhareebSharedMeaningMode]);
  
  const [currentPage, setCurrentPage] = useState(1);
  const [currentWordIndex, setCurrentWordIndex] = useState(-1);

  // Load data on mount
  useEffect(() => {
    let cancelled = false;
    async function loadData() {
      setIsLoading(true);
      setError(null);
      
      try {
        // Load Mushaf text (15-line Madina layout) and ghareeb data in parallel
        const [mushafText, ghareebMap] = await Promise.all([
          getData('mushaf'),
          loadGhareebData(ghareebSourceSettings),
        ]);
        if (cancelled) return;
        const loadedPages = parseMushafText(mushafText);
        
        if (loadedPages.length === 0) {
          setError('لم يتم العثور على بيانات القرآن');
        } else {
          setPages(loadedPages);
          setGhareebPageMap(ghareebMap);
          
          if (ghareeb) {
            // A source change updates the dictionary, not the reading position.
            if (!positionLoaded.current) {
              const session = sessionId ? useSessionsStore.getState().getSession(sessionId) : undefined;
              let saved: unknown;
              try {
                const key = sessionId ? `${STORAGE_KEY}-${sessionId}` : GHAREEB_FREE_KEY;
                saved = persistProgress ? JSON.parse(localStorage.getItem(key) || (!sessionId ? localStorage.getItem(STORAGE_KEY) : null) || 'null') : null;
                if (!sessionId && persistProgress) {
                  const pending = localStorage.getItem('quran-app-ghareeb-pending-range');
                  if (pending) {
                    localStorage.removeItem('quran-app-ghareeb-pending-range');
                    try { useSettingsStore.getState().setAutoplay(JSON.parse(pending)); } catch {}
                  }
                  const start = localStorage.getItem('quran-app-ghareeb-start-page');
                  localStorage.removeItem('quran-app-ghareeb-start-page');
                  if(start) saved={currentPage:Number(start),currentWordIndex:-1};
                }
              } catch (e) { console.warn('[Ghareeb] saved position unavailable', e); }
              const progress = readingProgress(session ?? (initialPage ? {currentPage:initialPage,startPage:1,endPage:undefined} : undefined), saved, loadedPages.length);
              setCurrentPage(progress.currentPage);
              setCurrentWordIndex(progress.currentWordIndex);
              positionLoaded.current = true;
            }
            return;
          }
          // ── 1. تطبيق النطاق المؤقت على الـ store قبل أي شيء آخر ──
          // يُخزَّن بواسطة GhareebEntryDialog لتجاوز مشكلة zustand persist غير المتزامن
          const pendingRange = localStorage.getItem('quran-app-ghareeb-pending-range');
          if (pendingRange) {
            localStorage.removeItem('quran-app-ghareeb-pending-range');
            try {
              const rangePayload = JSON.parse(pendingRange);
              // طبّق على الـ store مباشرة (getState().setAutoplay متزامن)
              useSettingsStore.getState().setAutoplay(rangePayload);
              console.log('[useQuranData] ✅ Applied pending ghareeb range:', rangePayload);
            } catch (e) {
              console.warn('[useQuranData] Failed to parse pending range:', e);
            }
          }

          // ── 2. تحديد الصفحة الابتدائية ──
          // Check if there's a ghareeb range start page (set by GhareebEntryDialog)
          // Must be read BEFORE saved progress so it takes priority
          const review = sessionIdRef.current ? useSessionsStore.getState().getSession(sessionIdRef.current) : undefined;
          if (review?.type === 'tahfeez-review') {
            const start = review.startPage ?? 1;
            const end = review.endPage ?? loadedPages.length;
            const page = review.currentPage;
            setCurrentPage(page >= start && page <= end ? page : start);
            setCurrentWordIndex(-1);
            return;
          }
          const ghareebStartPage = localStorage.getItem('quran-app-ghareeb-start-page');
          if (ghareebStartPage) {
            localStorage.removeItem('quran-app-ghareeb-start-page');
            const pageNum = parseInt(ghareebStartPage, 10);
            if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= 604) {
              setCurrentPage(Math.min(pageNum, loadedPages.length));
              setCurrentWordIndex(-1);
            }
          } else {
            // Load saved progress — session-specific key takes priority
            const progressKey = sessionId
              ? `${STORAGE_KEY}-${sessionId}`
              : STORAGE_KEY;
            const saved = localStorage.getItem(progressKey)
              || (sessionId ? localStorage.getItem(STORAGE_KEY) : null);
            if (saved) {
              try {
                const progress: SavedProgress = JSON.parse(saved);
                setCurrentPage(Math.min(progress.currentPage || 1, loadedPages.length));
                setCurrentWordIndex(progress.currentWordIndex ?? -1);
              } catch (e) {
                console.error('Failed to load progress:', e);
              }
            }
          }
        }
      } catch (e) {
        if(cancelled) return;
        setError('حدث خطأ في تحميل البيانات');
        console.error(e);
      } finally {
        if(!cancelled) setIsLoading(false);
      }
    }
    
    loadData();
    return () => { cancelled = true; };
  }, [ghareebSourceSettings.sourceMode, ghareebSourceSettings.sharedMeaningMode, ghareeb, ghareeb ? sessionId : null, persistProgress, initialPage]);

  // Save progress — per-session when sessionId is set, otherwise global
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  useEffect(() => {
    if (pages.length > 0 && (!ghareeb || (persistProgress && positionLoaded.current && !isLoading && !error))) {
      const progress: SavedProgress = {
        currentPage,
        currentWordIndex,
      };
      const key = sessionIdRef.current
        ? `${STORAGE_KEY}-${sessionIdRef.current}`
        : ghareeb ? GHAREEB_FREE_KEY : STORAGE_KEY;
      try { localStorage.setItem(key, JSON.stringify(progress)); } catch (e) { console.warn('[QuranData] could not persist progress', e); }
      // Also update global key when no session (so ghareeb / free browsing still works)
      if (!sessionIdRef.current) {
        // no-op, already saved to STORAGE_KEY
      }
    }
  }, [currentPage, currentWordIndex, pages.length, ghareeb, persistProgress, isLoading, error]);

  const totalPages = pages.length || 604;
  const session = ghareeb && sessionId ? useSessionsStore.getState().getSession(sessionId) : undefined;
  const {start: minPage, end: maxPage} = readingBounds(session,totalPages);

  // Get current page data
  const getCurrentPageData = useCallback((): QuranPage | undefined => {
    return pages.find(p => p.pageNumber === currentPage);
  }, [pages, currentPage]);

  // Get ghareeb words for current page using text-based matching + user overrides
  const getPageGhareebWords = useMemo((): GhareebWord[] => {
    const pageData = pages.find(p => p.pageNumber === currentPage);
    if (!pageData) return [];
    
    // Get base words from file
    const baseWords = getWordsForPage(ghareebPageMap, currentPage, pageData.text);
    
    // Apply user overrides (edits, deletions, additions)
    return applyOverrides(baseWords).filter(w => w.pageNumber === currentPage);
  }, [ghareebPageMap, currentPage, pages, applyOverrides, userOverrides]);

  // Get ALL ghareeb words from all pages (for file editor)
  const allGhareebWords = useMemo((): GhareebWord[] => {
    const all: GhareebWord[] = [];
    ghareebPageMap.forEach((words) => {
      all.push(...words);
    });
    return all;
  }, [ghareebPageMap]);

  const goToPage = useCallback((page: number) => {
    const validPage = ghareeb ? clampPage(page, {start:minPage,end:maxPage}) : Math.max(1, Math.min(page, totalPages));
    setCurrentPage(validPage);
    setCurrentWordIndex(-1);
  }, [totalPages, ghareeb, minPage, maxPage]);

  const nextPage = useCallback(() => {
    if (currentPage < (ghareeb ? maxPage : totalPages)) {
      goToPage(currentPage + 1);
    }
  }, [currentPage, totalPages, goToPage, ghareeb, maxPage]);

  const prevPage = useCallback(() => {
    if (currentPage > (ghareeb ? minPage : 1)) {
      goToPage(currentPage - 1);
    }
  }, [currentPage, goToPage, ghareeb, minPage]);

  return {
    pages,
    isLoading,
    error,
    currentPage,
    currentWordIndex,
    setCurrentWordIndex,
    totalPages,
    getCurrentPageData,
    getPageGhareebWords,
    allGhareebWords,
    goToPage,
    nextPage,
    prevPage,
    // For global audit
    ghareebPageMap,
  };
}
