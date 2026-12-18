import React, { useState, useMemo, useCallback, useLayoutEffect, useEffect, useRef } from 'react';
import { ensureGhareebMeaningVisibleAboveBottomBar } from '@/utils/ghareebAutoScroll';
import { useSRSStore, SRSCard } from '@/stores/srsStore';
import { SRSReviewSession } from './SRSReviewSession';
import { ReviewSessionSetup } from './ReviewSessionSetup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GhareebWord } from '@/types/quran';
import { Plus, Download, Upload, Trash2, Target, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { useSettingsStore } from '@/stores/settingsStore';
import { canonicalize, canonicalFormsCompatible } from '@/utils/canonicalMatch';
import { GhareebSourceSettings } from './GhareebSourceSettings';
import { GhareebMeaningQuiz } from './GhareebMeaningQuiz';
import { SRSScopeSelector, SRSScope, scopeToPages } from './SRSScopeSelector';
import { useSessionsStore } from '@/stores/sessionsStore';

interface GhareebSRSPanelProps {
  pageWords: GhareebWord[];
  allWords: GhareebWord[];
  currentPage: number;
  onClose?:()=>void;
  resumeSessionId?: string | null;
  resumeMeaningQuizSessionId?: string | null;
  onNavigateToPage: (page: number) => void;
  renderPageWithHighlight: (page: number, wordKey: string | null, highlightStyle: 'color' | 'bg' | 'border') => React.ReactNode;
}

export function GhareebSRSPanel({
  pageWords,
  allWords,
  currentPage,
  onClose,
  resumeSessionId,
  resumeMeaningQuizSessionId,
  onNavigateToPage,
  renderPageWithHighlight,
}: GhareebSRSPanelProps) {
  const { addCards, cards, exportData, importData, clearAll } = useSRSStore();
  const sessionsStore = useSessionsStore();
  const [sessionMode, setSessionMode] = useState<'setup' | 'review' | 'meaning-quiz' | 'meaning-setup' | 'meaning-smart-setup'>('setup');
  const [sessionCards, setSessionCards] = useState<SRSCard[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [sessionName, setSessionName] = useState<string>('');
  const [highlightStyle] = useState<'color' | 'bg' | 'border'>('color');
  const [meaningScope, setMeaningScope] = useState<SRSScope>({ type: 'current-page', from: currentPage, to: currentPage });
  const [meaningSessionName, setMeaningSessionName] = useState('');
  const [meaningPool, setMeaningPool] = useState<GhareebWord[]>([]);

  const totalCards = cards.filter(c => c.type === 'ghareeb').length;

  // ── All hooks MUST be declared before any conditional return below ──
  const meaningScopePages = useMemo(
    () => scopeToPages({ ...meaningScope, from: meaningScope.type === 'current-page' ? currentPage : meaningScope.from }),
    [meaningScope, currentPage],
  );

  const addWordsAsCards = useCallback((words: GhareebWord[]) => addCards(words.filter(w=>w.uniqueKey&&w.meaning&&w.wordText).map(w=>({
    id:`ghareeb_${w.uniqueKey}`,type:'ghareeb' as const,page:w.pageNumber,contentKey:w.uniqueKey,label:`${w.wordText} — ${w.meaning}`,
    meta:{wordText:w.wordText,meaning:w.meaning,surahName:w.surahName,surahNumber:w.surahNumber,verseNumber:w.verseNumber}
  }))),[addCards]);

  const addPageWords = useCallback(() => {
    const added = addWordsAsCards(pageWords);
    if (added > 0) toast.success(`تمت إضافة ${added} كلمة للمراجعة`);
    else toast.info('جميع الكلمات مضافة بالفعل');
  }, [pageWords, addWordsAsCards]);

  const handleAutoGenerate = useCallback((pages: number[]) => {
    const pageSet = new Set(pages);
    const words = allWords.filter(w => pageSet.has(w.pageNumber));
    return addWordsAsCards(words);
  }, [allWords, addWordsAsCards]);

  const handleStartSession = useCallback((cards: SRSCard[], sid: string, name: string) => {
    setSessionCards(cards);
    setSessionId(sid);
    setSessionName(name);
    setSessionMode('review');
  }, []);

  const resolveHighlightKey = useCallback((card: SRSCard) => {
    if (allWords.some(word=>word.uniqueKey===card.contentKey && word.pageNumber===card.page && (!card.meta?.verseNumber||word.verseNumber===Number(card.meta.verseNumber)))) return card.contentKey;

    const surahNumber = Number(card.meta?.surahNumber || 0);
    const verseNumber = Number(card.meta?.verseNumber || 0);
    const cardWord = canonicalize(String(card.meta?.wordText || ''));
    const cardWordAlifless = cardWord.replace(/ا/g, '');
    const candidates = allWords.filter((word) => {
      if (word.pageNumber !== card.page) return false;
      if (surahNumber && word.surahNumber !== surahNumber) return false;
      if (verseNumber && word.verseNumber !== verseNumber) return false;
      const wordText = canonicalize(word.wordText);
      if (wordText === cardWord) return true;
      if (wordText.replace(/ا/g, '').length >= 3 && wordText.replace(/ا/g, '') === cardWordAlifless) return true;
      if (canonicalFormsCompatible(word.wordText, String(card.meta?.wordText || ''))) return true;
      return false;
    });

    return candidates.length === 1 ? candidates[0].uniqueKey : null;
  }, [allWords]);

  const handleExport = useCallback(() => {
    const json = exportData('ghareeb');
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `srs-data-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('تم التصدير');
  }, [exportData]);

  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {const text=await file.text(); if(importData(text,'ghareeb'))toast.success('تم استيراد بطاقات الغريب');else toast.error('ملف بطاقات الغريب غير صالح');}catch{toast.error('تعذر قراءة الملف');}
    };
    input.click();
  }, [importData]);

  const meaningPoolPreview = useMemo(() => {
    if (!meaningScopePages || meaningScopePages.length === 0) return allWords;
    const set = new Set(meaningScopePages);
    return allWords.filter(w => set.has(w.pageNumber));
  }, [meaningScopePages, allWords]);

  const startMeaningQuiz = useCallback((pool: GhareebWord[], name: string, saveAsSession: boolean, scopeLabel: string, pages: number[] | null) => {
    if (!pool.length) { toast.info('لا توجد كلمات في النطاق المحدد'); return; }
    setMeaningPool(pool);
    if (saveAsSession) {
      const firstPage = pool[0]?.pageNumber || currentPage;
      const lastPage = pool.reduce((max, w) => Math.max(max, w.pageNumber), firstPage);
      const id = sessionsStore.createSession(
        name || `المعنى ← الكلمة (${scopeLabel})`,
        'ghareeb-meaning-quiz',
        firstPage,
        lastPage,
      );
      sessionsStore.updateSession(id, {
        quizSettings: { scopeLabel, pages: pages || [], wordCount: pool.length },
      });
      sessionsStore.setActiveSession(id);
      toast.success('تم إنشاء الجلسة وحفظها');
    }
    setSessionMode('meaning-quiz');
  }, [currentPage, sessionsStore]);

  // Auto-resume meaning quiz from URL param
  useEffect(() => {
    if (!resumeMeaningQuizSessionId) return;
    const session = sessionsStore.getSession(resumeMeaningQuizSessionId);
    if (!session) return;
    const pages = (session.quizSettings?.pages as number[]) || [];
    const pool = pages.length > 0
      ? allWords.filter(w => pages.includes(w.pageNumber))
      : allWords;
    if (pool.length > 0) {
      setMeaningPool(pool);
      setSessionMode('meaning-quiz');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeMeaningQuizSessionId, allWords.length]);

  // ── Conditional renders (after all hooks) ──
  if (sessionMode === 'review') {
    return (
      <SRSReviewSession
        cards={sessionCards}
        sessionId={sessionId}
        sessionName={sessionName}
        onFinish={() => setSessionMode('setup')}
        onNavigateToPage={onNavigateToPage}
        portalName="الغريب"
        defaultAnswerMode="tooltip"
        answerModeOptions={['tooltip', 'inline']}
        headerExtra={<GhareebSourceSettings compact />}
        focusMode
        renderCard={(card, answerRevealed, answerDisplayMode) => (
          <GhareebReviewCardContent
            card={card}
            answerRevealed={answerRevealed}
            answerDisplayMode={answerDisplayMode}
            highlightStyle={highlightStyle}
            activeContentKey={resolveHighlightKey(card)}
            renderPageWithHighlight={renderPageWithHighlight}
          />
        )}
      />
    );
  }

  if (sessionMode === 'meaning-quiz') {
    return (
      <GhareebMeaningQuiz
        pool={meaningPool}
        allWords={allWords}
        onClose={() => setSessionMode('setup')}
        onNavigateToPage={onNavigateToPage}
        renderPage={(pg) => renderPageWithHighlight(pg, null, highlightStyle)}
      />
    );
  }

  if (sessionMode === 'meaning-setup') {
    return (
      <div className="p-4 space-y-3 font-arabic" dir="rtl">
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => setSessionMode('setup')} className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1">
            <ArrowRight className="w-4 h-4" /> رجوع
          </button>
          <h2 className="font-bold text-base text-primary flex items-center gap-1.5">
            <Target className="w-4 h-4" />
            المعنى ← الكلمة في المصحف
          </h2>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          اختر النطاق (السورة أو الصفحة أو الحزب أو الجزء) ثم ابدأ التدريب أو احفظه كجلسة.
        </p>

        <div className="bg-card border border-border rounded-lg p-3">
          <SRSScopeSelector
            scope={meaningScope}
            onChange={setMeaningScope}
            currentPage={currentPage}
            showAllDue={false}
          />
        </div>

        <div className="bg-card border border-border rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">عدد الكلمات في النطاق</span>
            <span className="font-bold text-primary">{meaningPoolPreview.length}</span>
          </div>
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">اسم الجلسة (اختياري)</span>
            <Input
              value={meaningSessionName}
              onChange={(e) => setMeaningSessionName(e.target.value)}
              placeholder="جلسة المعنى ← الكلمة..."
              className="h-9 text-sm font-arabic"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            className="font-arabic"
            onClick={() => startMeaningQuiz(meaningPoolPreview, meaningSessionName.trim(), false, '', meaningScopePages)}
          >
            <Target className="w-4 h-4 ml-1" />
            تدريب سريع
          </Button>
          <Button
            className="font-arabic"
            onClick={() => {
              const label = meaningScope.type === 'current-page' ? `صفحة ${currentPage}` :
                meaningScope.type === 'surah' ? `سور ${meaningScope.from}-${meaningScope.to}` :
                meaningScope.type === 'juz' ? `جزء ${meaningScope.from}-${meaningScope.to}` :
                meaningScope.type === 'hizb' ? `حزب ${meaningScope.from}-${meaningScope.to}` :
                meaningScope.type === 'page-range' ? `ص${meaningScope.from}-${meaningScope.to}` : 'الكل';
              startMeaningQuiz(meaningPoolPreview, meaningSessionName.trim(), true, label, meaningScopePages);
            }}
          >
            <Plus className="w-4 h-4 ml-1" />
            حفظ كجلسة وبدء
          </Button>
        </div>

        <Button
          variant="secondary"
          className="w-full font-arabic gap-2"
          onClick={() => setSessionMode('meaning-smart-setup')}
        >
          <Target className="w-4 h-4" />
          تدريب على المعنى بطريقة المراجعة الذكية
        </Button>
      </div>
    );
  }

  if (sessionMode === 'meaning-smart-setup') {
    const handleStartSmartMeaning = (selectedCards: SRSCard[], _sid: string, name: string) => {
      // Convert SRS cards back to GhareebWord pool for the meaning quiz
      const byKey = new Map(allWords.map(w => [w.uniqueKey, w]));
      const pool: GhareebWord[] = [];
      const seen = new Set<string>();
      for (const c of selectedCards) {
        const direct = byKey.get(c.contentKey);
        if (direct && !seen.has(direct.uniqueKey)) {
          pool.push(direct);
          seen.add(direct.uniqueKey);
          continue;
        }
        // Fallback: match by surah/verse/wordText
        const sn = Number(c.meta?.surahNumber || 0);
        const vn = Number(c.meta?.verseNumber || 0);
        const wt = canonicalize(String(c.meta?.wordText || ''));
        const candidate = allWords.find(w =>
          w.pageNumber === c.page &&
          (!sn || w.surahNumber === sn) &&
          (!vn || w.verseNumber === vn) &&
          (canonicalize(w.wordText) === wt || canonicalFormsCompatible(w.wordText, String(c.meta?.wordText || '')))
        );
        if (candidate && !seen.has(candidate.uniqueKey)) {
          pool.push(candidate);
          seen.add(candidate.uniqueKey);
        }
      }
      if (!pool.length) {
        toast.info('تعذر بناء كلمات التدريب من البطاقات المختارة');
        return;
      }
      setMeaningPool(pool);
      // Save general session for resume support
      const firstPage = pool[0].pageNumber;
      const lastPage = pool.reduce((m, w) => Math.max(m, w.pageNumber), firstPage);
      const id = sessionsStore.createSession(
        name || `المعنى — مراجعة ذكية`,
        'ghareeb-meaning-quiz',
        firstPage,
        lastPage,
      );
      sessionsStore.updateSession(id, {
        quizSettings: { scopeLabel: 'مراجعة ذكية', pages: Array.from(new Set(pool.map(w => w.pageNumber))), wordCount: pool.length, smartReview: true },
      });
      sessionsStore.setActiveSession(id);
      setSessionMode('meaning-quiz');
    };

    return (
      <div className="p-2 space-y-2 font-arabic" dir="rtl">
        <div className="flex items-center justify-between gap-2 px-2">
          <button onClick={() => setSessionMode('meaning-setup')} className="text-sm text-muted-foreground hover:text-foreground flex items-center gap-1">
            <ArrowRight className="w-4 h-4" /> رجوع
          </button>
          <h2 className="font-bold text-base text-primary flex items-center gap-1.5">
            <Target className="w-4 h-4" />
            مراجعة ذكية — تدريب على المعنى
          </h2>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed px-2">
          اختر البطاقات بطريقة المراجعة الذكية (مستحقة، جديدة، معلّمة، …) ثم سيُبنى تدريب المعنى ← الكلمة من تلك البطاقات.
        </p>
        <ReviewSessionSetup
          portal="ghareeb"
          currentPage={currentPage}
          onStartSession={handleStartSmartMeaning}
          cardTypeFilter="ghareeb"
          onAutoGenerateCards={handleAutoGenerate}
          allowInlineResume={false}
          selectionOnly
        />
      </div>
    );
  }

  return (
    <ReviewSessionSetup
      portal="ghareeb"
      currentPage={currentPage}
      onStartSession={handleStartSession}
      cardTypeFilter="ghareeb"
      onAutoGenerateCards={handleAutoGenerate}
      resumeSessionId={resumeSessionId}
      allowInlineResume={false}
      headerContent={
        <div className="space-y-2">
          {onClose && <div className="flex justify-end"><Button variant="outline" className="min-h-[44px] font-arabic" onClick={onClose}>إغلاق المراجعة</Button></div>}
          {/* Stats */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-card border border-border rounded-lg p-3 text-center">
              <p className="text-2xl font-bold text-primary">{totalCards}</p>
              <p className="text-xs text-muted-foreground">إجمالي البطاقات</p>
            </div>
            <div className="bg-card border border-border rounded-lg p-3 text-center">
              <p className="text-2xl font-bold text-foreground">{pageWords.length}</p>
              <p className="text-xs text-muted-foreground">كلمات الصفحة</p>
            </div>
          </div>

          <Button onClick={addPageWords} variant="outline" className="w-full gap-2 font-arabic">
            <Plus className="w-4 h-4" />
            إضافة كلمات الصفحة الحالية ({pageWords.length} كلمة)
          </Button>

          {/* Note: "التدريب على المعنى" مكوّن مستقل — يُفتح من زر بارز في شريط أدوات بوابة الغريب. */}

          {/* Import/Export */}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="flex-1 min-h-[44px] gap-1 font-arabic text-xs" onClick={handleExport}>
              <Download className="w-3 h-3" /> تصدير
            </Button>
            <Button variant="outline" size="sm" className="flex-1 gap-1 font-arabic text-xs" onClick={handleImport}>
              <Upload className="w-3 h-3" /> استيراد
            </Button>
            {totalCards > 0 && (
              <Button variant="outline" size="sm" aria-label="حذف بطاقات الغريب" className="min-h-[44px] gap-1 font-arabic text-xs text-destructive" onClick={() => {
                if (confirm('هل تريد حذف جميع بطاقات الغريب وسجلات مراجعتها فقط؟ لن تتأثر بطاقات التحفيظ.')) { clearAll('ghareeb'); toast.success('تم حذف بطاقات الغريب فقط'); }
              }}>
                <Trash2 className="w-3 h-3" />
              </Button>
            )}
          </div>
        </div>
      }
    />
  );
}

// ── Review card content with auto-scroll ─────────────────────────────────────

function GhareebReviewCardContent({
  card,
  answerRevealed,
  answerDisplayMode,
  highlightStyle,
  activeContentKey,
  renderPageWithHighlight,
}: {
  card: SRSCard;
  answerRevealed: boolean;
  answerDisplayMode: string;
  highlightStyle: 'color' | 'bg' | 'border';
  activeContentKey: string | null;
  renderPageWithHighlight: (page: number, wordKey: string | null, style: 'color' | 'bg' | 'border') => React.ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);

  // Unified auto-scroll: only when word/meaning hidden behind bottom bar
  const doScrollCheck = useCallback(() => {
    if (!rootRef.current || !activeContentKey) return;
    const wordEl = rootRef.current.querySelector<HTMLElement>(`[data-ghareeb-key="${CSS.escape(activeContentKey)}"]`);
    const meaningEl = rootRef.current.querySelector<HTMLElement>(
      '[data-ghareeb-tooltip="true"], .ghareeb-inline-answer, .ghareeb-popover'
    );
    ensureGhareebMeaningVisibleAboveBottomBar(wordEl, meaningEl, activeContentKey);
  }, [activeContentKey]);

  // Auto-scroll to highlighted word on card change
  useEffect(() => {
    const timer = setTimeout(() => requestAnimationFrame(doScrollCheck), 250);
    return () => clearTimeout(timer);
  }, [activeContentKey, card.id, doScrollCheck]);

  // Auto-scroll when answer is revealed
  useEffect(() => {
    if (!answerRevealed) return;
    const t1 = setTimeout(() => requestAnimationFrame(doScrollCheck), 200);
    const t2 = setTimeout(() => requestAnimationFrame(doScrollCheck), 600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [answerRevealed, doScrollCheck]);

  // Re-check on resize/orientation change
  useEffect(() => {
    const handler = () => requestAnimationFrame(doScrollCheck);
    window.addEventListener('resize', handler, { passive: true });
    window.addEventListener('orientationchange', handler);
    return () => {
      window.removeEventListener('resize', handler);
      window.removeEventListener('orientationchange', handler);
    };
  }, [doScrollCheck]);

  return (
    <div ref={rootRef} className="p-2 pb-32 relative" data-ghareeb-review-root="true">
      {renderPageWithHighlight(card.page, activeContentKey, highlightStyle)}
      {!activeContentKey && <p className="p-2 font-arabic text-sm text-muted-foreground" role="status">لم يتم التحقق من موضع هذه البطاقة في المصدر الحالي. راجع الكلمة المحفوظة دون تظليل غير مؤكد.</p>}
      {/* Tooltip answer anchored near the word */}
      {answerRevealed && answerDisplayMode === 'tooltip' && activeContentKey && (
        <AnchoredGhareebTooltip
          visible
          contentKey={activeContentKey}
          wordText={String(card.meta.wordText || '')}
          meaning={String(card.meta.meaning || '')}
          surahName={String(card.meta.surahName || '')}
          verseNumber={Number(card.meta.verseNumber || 0)}
          rootRef={rootRef}
        />
      )}
      {/* Inline answer */}
      {answerRevealed && (answerDisplayMode === 'inline' || !activeContentKey) && (
        <InlineGhareebAnswer card={card} />
      )}
    </div>
  );
}

function InlineGhareebAnswer({ card }: { card: SRSCard }) {
  const { settings } = useSettingsStore();
  const popover = settings.popover || { padding: 12, borderRadius: 12, opacity: 100, shadow: 'medium' };
  const colors = settings.colors;
  const mb = settings.meaningBox || { wordFontSize: 1.4, meaningFontSize: 1.1 };
  const wordColor = colors.popoverWordColor || '25 30% 18%';
  const meaningColor = colors.popoverMeaningColor || '25 20% 35%';
  const shadowMap: Record<string, string> = { none: 'none', soft: '0 2px 8px rgba(0,0,0,0.08)', medium: '0 4px 16px rgba(0,0,0,0.12)', strong: '0 8px 30px rgba(0,0,0,0.18)' };

  return (
    <div
      className="mt-2 mx-auto max-w-md text-center animate-fade-in"
      dir="rtl"
      style={{
        padding: popover.padding,
        borderRadius: popover.borderRadius,
        opacity: (popover.opacity ?? 100) / 100,
        background: `hsl(${colors.popoverBackground || '38 50% 97%'})`,
        borderColor: `hsl(${colors.popoverBorder || '35 25% 88%'})`,
        borderWidth: '1px',
        borderStyle: 'solid',
        boxShadow: shadowMap[popover.shadow] || shadowMap.medium,
      }}
    >
      <p className="font-arabic font-bold" style={{ color: `hsl(${wordColor})`, fontSize: `${mb.wordFontSize}rem` }}>{card.meta.wordText as string}</p>
      <p className="font-arabic mt-1" style={{ color: `hsl(${meaningColor})`, fontSize: `${mb.meaningFontSize}rem` }}>{card.meta.meaning as string}</p>
    </div>
  );
}

// ── Tooltip anchored near the word ─────────────

function AnchoredGhareebTooltip({
  visible,
  contentKey,
  wordText,
  meaning,
  surahName,
  verseNumber,
  rootRef,
}: {
  visible: boolean;
  contentKey: string;
  wordText: string;
  meaning: string;
  surahName: string;
  verseNumber: number;
  rootRef: React.RefObject<HTMLDivElement>;
}) {
  const [style, setStyle] = useState<React.CSSProperties | null>(null);
  const { settings } = useSettingsStore();
  const popover = settings.popover || { width: 240, padding: 16, borderRadius: 12, shadow: 'medium', opacity: 100 };
  const colors = settings.colors;
  const mb = settings.meaningBox || { wordFontSize: 1.4, meaningFontSize: 1.1 };
  const wordColor = colors.popoverWordColor || '25 30% 18%';
  const meaningColor = colors.popoverMeaningColor || '25 20% 35%';
  const tooltipWidth = popover.width || 240;

  useLayoutEffect(() => {
    if (!visible) { setStyle(null); return; }

    const updatePosition = () => {
      const root = rootRef.current;
      if (!root) return;
      const wordEl = root.querySelector<HTMLElement>(`[data-ghareeb-key="${contentKey}"]`);
      if (!wordEl) {
        setStyle({ position: 'absolute', top: '30%', left: '50%', transform: 'translateX(-50%)', zIndex: 50 });
        return;
      }

      const rootRect = root.getBoundingClientRect();
      const wordRect = wordEl.getBoundingClientRect();
      let top = wordRect.bottom - rootRect.top + 8;
      let left = wordRect.left - rootRect.left + wordRect.width / 2 - tooltipWidth / 2;
      left = Math.max(8, Math.min(left, rootRect.width - tooltipWidth - 8));
      if (top + 100 > rootRect.height) {
        top = wordRect.top - rootRect.top - 100;
      }

      setStyle({ position: 'absolute', top, left, zIndex: 50 });

      // Auto-scroll tooltip into view, accounting for bottom bar
      const scrollContainer = root.closest<HTMLElement>('[data-review-scroll-container="true"]');
      if (scrollContainer) {
        const scRect = scrollContainer.getBoundingClientRect();
        // Find bottom bar height
        const parent = scrollContainer.parentElement;
        let bottomBarH = 120;
        if (parent) {
          const children = parent.children;
          let h = 0;
          for (let i = children.length - 1; i >= 0; i--) {
            if (children[i] === scrollContainer) break;
            h += (children[i] as HTMLElement).getBoundingClientRect().height;
          }
          bottomBarH = Math.max(h, 80);
        }
        const visibleBottom = scRect.bottom - bottomBarH;
        const tooltipBottom = wordRect.bottom + 120; // estimate tooltip height
        if (tooltipBottom > visibleBottom || wordRect.top < scRect.top + 20) {
          const idealCenter = scRect.height * 0.35;
          const nextTop = scrollContainer.scrollTop + (wordRect.top - scRect.top) - idealCenter;
          scrollContainer.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
        }
      }
    };

    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
  }, [visible, contentKey, rootRef, tooltipWidth]);

  if (!visible || !style) return null;

  const shadowMap: Record<string, string> = {
    none: 'none', soft: '0 2px 8px rgba(0,0,0,0.08)',
    medium: '0 4px 16px rgba(0,0,0,0.12)', strong: '0 8px 30px rgba(0,0,0,0.18)',
  };

  return (
    <div
      style={{
        ...style,
        width: tooltipWidth,
        padding: popover.padding,
        borderRadius: popover.borderRadius,
        opacity: (popover.opacity ?? 100) / 100,
        background: `hsl(${colors.popoverBackground || '38 50% 97%'})`,
        borderColor: `hsl(${colors.popoverBorder || '35 25% 88%'})`,
        borderWidth: '2px',
        borderStyle: 'solid',
        boxShadow: shadowMap[popover.shadow] || shadowMap.medium,
      }}
      className="text-center animate-fade-in"
      dir="rtl"
      data-ghareeb-tooltip="true"
    >
      <p className="font-arabic font-bold" style={{ color: `hsl(${wordColor})`, fontSize: `${mb.wordFontSize}rem` }}>{wordText}</p>
      <p className="font-arabic mt-1" style={{ color: `hsl(${meaningColor})`, fontSize: `${mb.meaningFontSize}rem` }}>{meaning}</p>
      <p className="text-xs text-muted-foreground mt-1 font-arabic">{surahName} — آية {verseNumber}</p>
    </div>
  );
}
