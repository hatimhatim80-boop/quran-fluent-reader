import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useSRSStore, SRSCard } from '@/stores/srsStore';
import { SRSReviewSession, CardRevealState } from './SRSReviewSession';
import { getPageAyahRefs, AyahRef } from '@/utils/pageAyahRefs';
import { ReviewSessionSetup } from './ReviewSessionSetup';
import type { SRSScope } from './SRSScopeSelector';
import { TahfeezSessionReviewSettings } from './TahfeezSessionReviewSettings';
import { useTahfeezStore } from '@/stores/tahfeezStore';
import { Button } from '@/components/ui/button';
import { Plus, Download, Upload, Trash2, BookOpen, Type } from 'lucide-react';
import { toast } from 'sonner';
import { QuranPage } from '@/types/quran';
import { normalizeArabic } from '@/utils/quranParser';
import { TahfeezQuizView } from './TahfeezQuizView';

import { tokenizeReviewPage, legacyFatihaGroupMatches, pageReferencesMatch } from '@/utils/reviewPageTokens';
import { reviewBounds, reviewTitle } from '@/utils/reviewSessionNaming';
import { buildHifzPrompt, visibleHifzKeys } from '@/utils/tahfeezReviewRecitation';
function formatArabicNumber(value: number): string { return new Intl.NumberFormat('ar-SA').format(value); }
function buildAyahStableId(page: number, index: number): string { return `ayah_${page}_${index}`; }
export function extractPageWords(text: string, page: number) { return tokenizeReviewPage(text, page).allWordTokens; }
export function extractPageAyahGroups(text: string, page: number) { return tokenizeReviewPage(text, page).ayahGroups; }

interface TahfeezSRSPanelProps {
  currentPage: number; totalPages: number; pageData: QuranPage | undefined;
  allPages: QuranPage[]; onNavigateToPage: (page: number) => void;
  /** The existing general session being opened from the sessions page. */
  resumeSessionId?: string | null;
}

export function TahfeezSRSPanel({ currentPage, totalPages, pageData, allPages, onNavigateToPage, resumeSessionId }: TahfeezSRSPanelProps) {
  const showHiddenWordsPreview = useTahfeezStore((s) => s.showHiddenWordsPreview);
  const hiddenAyatCount = useTahfeezStore(s => s.hiddenAyatCount);
  const hiddenWordsCount = useTahfeezStore(s => s.hiddenWordsCount);
  const reviewMode = useTahfeezStore(s => s.reviewMode);
  const hiddenWordsMode = useTahfeezStore(s => s.hiddenWordsMode);
  const hiddenWordsPercentage = useTahfeezStore(s => s.hiddenWordsPercentage);
  const wordBlankPosition = useTahfeezStore(s => s.wordBlankPosition);
  const distributionSeed = useTahfeezStore(s => s.distributionSeed);
  const { addCards, cards, exportData, importData } = useSRSStore();
  const [cardsReady, setCardsReady] = useState(useSRSStore.persist.hasHydrated());
  useEffect(() => {
    const unsub = useSRSStore.persist.onFinishHydration(() => setCardsReady(true));
    setCardsReady(useSRSStore.persist.hasHydrated());
    return unsub;
  }, []);
  const [resumeSuppressed, setResumeSuppressed] = useState(false);
  useEffect(() => { setResumeSuppressed(false); }, [resumeSessionId]);

  const [sessionMode, setSessionMode] = useState<'setup' | 'review'>('setup');
  const [sessionCards, setSessionCards] = useState<SRSCard[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [sessionName, setSessionName] = useState<string>('');
  const [reviewLevel, setReviewLevel] = useState<'ayah' | 'word'>('ayah');

  useEffect(() => {
    if (sessionMode !== 'review' || typeof document === 'undefined') return;
    const { body, documentElement } = document;
    const prev1 = body.style.overflow, prev2 = documentElement.style.overflow;
    body.style.overflow = 'hidden'; documentElement.style.overflow = 'hidden';
    return () => { body.style.overflow = prev1; documentElement.style.overflow = prev2; };
  }, [sessionMode]);

  const srsType = reviewLevel === 'ayah' ? 'tahfeez-ayah' as const : 'tahfeez-word' as const;

  const pageMap = useMemo(() => new Map(allPages.map(p => [p.pageNumber, p])), [allPages]);
  const parsedPages = useMemo(() => {
    const cache = new Map<number, ReturnType<typeof tokenizeReviewPage>>();
    return (page: number) => {
      const cached = cache.get(page);
      if (cached) return cached;
      const pd = pageMap.get(page);
      if (!pd) return undefined;
      const entry = tokenizeReviewPage(pd.text, page);
      cache.set(page, entry);
      return entry;
    };
  }, [pageMap]);

  // Repair only cards whose exact verse can be identified. Preserve IDs and all
  // existing review history; do not expand an ambiguous legacy card into a page.
  useEffect(() => {
    if (!cardsReady || pageMap.size === 0) return;
    useSRSStore.setState(state => {
      let changed = false;
      const next = state.cards.map(card => {
        if (card.type !== 'tahfeez-ayah') return card;
        const stable = String(card.meta?.ayahStableId ?? card.contentKey ?? '');
        const match = stable.match(/^ayah_(\d+)_(\d+)$/);
        const index = typeof card.meta?.ayahIndex === 'number' && Number.isInteger(card.meta.ayahIndex)
          ? Number(card.meta.ayahIndex)
          : match && Number(match[1]) === card.page ? Number(match[2]) : -1;
        const parsed = parsedPages(card.page);
        const group = parsed?.ayahGroups[index];
        if (card.page === 1 && card.meta?.tokenizationVersion !== 2 && !legacyFatihaGroupMatches(pageMap.get(1)?.text ?? '', index)) return card;
        if (parsed?.verseNumbers[index] == null) return card;
        if (!group?.length || (match && (Number(match[1]) !== card.page || Number(match[2]) !== index))) return card;
        const stableId = buildAyahStableId(card.page, index);
        if (card.meta?.ayahIndex === index && card.meta?.ayahStableId === stableId && card.contentKey === stableId && card.meta?.tokenizationVersion === 2) return card;
        changed = true;
        return { ...card, contentKey: stableId, meta: { ...card.meta, ayahIndex: index, wordCount: group.length, ayahStableId: stableId, tokenizationVersion: 2 } };
      });
      return changed ? { cards: next } : state;
    });
  }, [cardsReady, cards, pageMap, parsedPages]);

  const isCardUsable = useCallback((card: SRSCard, scope?: SRSScope) => {
    const data = parsedPages(card.page);
    if (!data) return false;
    const range = scope && reviewBounds(scope);
    if (card.type === 'tahfeez-ayah') {
      const index = card.meta?.ayahIndex;
      return typeof index === 'number' && Number.isInteger(index) && !!data.ayahGroups[index]?.length && (!range || range.contains(card.page, index))
        && card.meta?.ayahStableId === buildAyahStableId(card.page, index)
        && data.verseNumbers[index] != null && (card.page !== 1 || card.meta?.tokenizationVersion === 2 || legacyFatihaGroupMatches(pageMap.get(1)?.text ?? '', index));
    }
    if (card.type === 'tahfeez-word') {
      return data.ayahGroups.some((group, index) => (!range || range.contains(card.page, index)) &&
        group.some(word => word.key === card.contentKey &&
        (!card.meta?.wordText || normalizeArabic(word.text, 'aggressive') === normalizeArabic(String(card.meta.wordText), 'aggressive'))));
    }
    return false;
  }, [parsedPages, pageMap]);

  const totalCards = cards.filter(c => c.type === srsType && isCardUsable(c)).length;

  const handleAutoGenerate = useCallback((pages: number[], scope?: SRSScope) => {
    const range = scope && reviewBounds(scope);
    if (!cardsReady) return 0;
    const known = new Set(useSRSStore.getState().cards.filter(c => isCardUsable(c)).map(c => `${c.type}:${c.page}:${c.contentKey}`));
    const candidates: Parameters<typeof addCards>[0] = [];
    for (const pg of new Set(pages)) {
      const parsed = parsedPages(pg);
      if (!parsed) continue;
      if (reviewLevel === 'ayah') {
        parsed.ayahGroups.forEach((group, idx) => {
          const contentKey = buildAyahStableId(pg, idx);
          if ((range && !range.contains(pg, idx)) || parsed.verseNumbers[idx] == null || known.has(`tahfeez-ayah:${pg}:${contentKey}`)) return;
          candidates.push({ id: pg === 1 ? `tahfeez_ayah_1_v2_${idx}` : `tahfeez_ayah_${pg}_${idx}`, type: 'tahfeez-ayah', page: pg, contentKey,
            label: `ص${pg} — آية ${idx + 1}`, meta: { ayahIndex: idx, wordCount: group.length, ayahStableId: contentKey, tokenizationVersion: 2 } });
        });
      } else {
        parsed.ayahGroups.forEach((group, index) => {
          if (range && !range.contains(pg, index)) return;
          group.forEach(tok => {
            if (known.has(`tahfeez-word:${pg}:${tok.key}`)) return;
            candidates.push({ id: `tahfeez_word_${pg}_${tok.key}`, type: 'tahfeez-word', page: pg, contentKey: tok.key,
              label: `ص${pg} — كلمة مراجعة`, meta: { wordText: tok.text, lineIdx: tok.lineIdx, tokenIdx: tok.tokenIdx, reviewItemId: `word_${pg}_${tok.key}` } });
          });
        });
      }
    }
    return addCards(candidates);
  }, [cardsReady, parsedPages, reviewLevel, addCards, isCardUsable]);

  const getMissingCardCount = useCallback((pages: number[], scope?: SRSScope) => {
    const range = scope && reviewBounds(scope);
    const known = new Set(cards.filter(c => c.type === srsType && isCardUsable(c)).map(c => `${c.page}:${c.contentKey}`));
    let missing = 0;
    for (const pg of new Set(pages)) {
      const parsed = parsedPages(pg);
      if (!parsed) continue;
      parsed.ayahGroups.forEach((group, index) => {
        if (range && !range.contains(pg, index)) return;
        const keys = reviewLevel === 'ayah'
          ? (parsed.verseNumbers[index] == null ? [] : [buildAyahStableId(pg, index)])
          : group.map(word => word.key);
        for (const key of keys) if (!known.has(`${pg}:${key}`)) missing++;
      });
    }
    return missing;
  }, [cards, srsType, parsedPages, reviewLevel, isCardUsable]);

  const addCurrentPage = useCallback(() => {
    if (!pageData || !cardsReady) return;
    const added = handleAutoGenerate([currentPage]);
    if (added > 0) toast.success(`تمت إضافة ${formatArabicNumber(added)} ${reviewLevel === 'ayah' ? 'آية' : 'كلمة'}`);
    else toast.info('لا توجد بطاقات جديدة لإضافتها');
  }, [pageData, cardsReady, currentPage, reviewLevel, handleAutoGenerate]);

  const handleStartSession = useCallback((cards: SRSCard[], sid: string, name: string) => {
    setReviewLevel(cards[0]?.type === 'tahfeez-word' ? 'word' : 'ayah');
    setSessionCards(cards); setSessionId(sid); setSessionName(name); setSessionMode('review');
  }, []);

  const handleExport = useCallback(() => {
    const json = exportData(); const blob = new Blob([json], { type: 'application/json' }); const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `tahfeez-srs-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
    toast.success('تم التصدير');
  }, [exportData]);

  const handleImport = useCallback(() => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json';
    input.onchange = async (e) => { const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return; const text = await file.text(); if (importData(text)) toast.success('تم الاستيراد'); else toast.error('فشل الاستيراد'); };
    input.click();
  }, [importData]);

  const getHifzPrompt = useCallback((card: SRSCard, active: SRSCard[]) =>
    buildHifzPrompt(card, active, parsedPages, {
      reviewMode, hiddenAyatCount, hiddenWordsCount, hiddenWordsMode, hiddenWordsPercentage,
      wordBlankPosition, distributionSeed,
    }), [parsedPages, reviewMode, hiddenAyatCount, hiddenWordsCount, hiddenWordsMode,
      hiddenWordsPercentage, wordBlankPosition, distributionSeed]);

  const getDefaultSessionName = reviewTitle;

  /** Exact surah/ayah of the card — keeps recitation matched to the text. */
  const getCardAyahRef = useCallback(async (card: SRSCard): Promise<AyahRef | null> => {
    const idx = typeof card.meta?.ayahIndex === 'number' ? Number(card.meta.ayahIndex) : -1;
    if (card.type !== 'tahfeez-ayah' || idx < 0) return null;
    const parsed = parsedPages(card.page);
    if (!parsed) return null;
    const refs = await getPageAyahRefs(card.page);
    return pageReferencesMatch(parsed.verseNumbers, refs) ? refs[idx] ?? null : null;
  }, [parsedPages]);


  if (sessionMode === 'review') {
    const reviewOverlay = (
      <div className="fixed inset-0 z-40 overflow-hidden bg-background" style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <SRSReviewSession
          cards={sessionCards}
          sessionId={sessionId}
          sessionName={sessionName}
          onFinish={() => { setResumeSuppressed(true); setSessionMode('setup'); }}
          onNavigateToPage={onNavigateToPage}
          portalName="التحفيظ"
          focusMode
          settingsPanel={<TahfeezSessionReviewSettings section="hiding" wordCards={reviewLevel === 'word'} />}
          colorsPanel={<TahfeezSessionReviewSettings section="colors" wordCards={reviewLevel === 'word'} />}
          enableRevealModes
          getHifzPrompt={getHifzPrompt}
          getCardAyahRef={getCardAyahRef}
          defaultAnswerMode={showHiddenWordsPreview ? 'bottom' : 'inline'}
          answerModeOptions={showHiddenWordsPreview ? ['inline', 'bottom'] : ['inline']}
          renderAnswer={showHiddenWordsPreview ? ((card) => card.type === 'tahfeez-word' ? (
            <div className="text-center font-arabic text-lg text-foreground">{String(card.meta.wordText || '')}</div>
          ) : null) : undefined}
          renderCard={(_card, _revealed, _mode, state) =>
            state?.prompt?.pages.length
              ? <TahfeezReviewCardContent state={state} pageMap={pageMap} />
              : <p role="alert" className="p-4">تعذّر تحميل كلمات المراجعة لهذه البطاقة.</p>}

        />
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(reviewOverlay, document.body) : reviewOverlay;
  }

  return (
    <ReviewSessionSetup
      portal="tahfeez"
      currentPage={currentPage}
      onStartSession={handleStartSession}
      onSelectPage={onNavigateToPage}
      extraSettings={<TahfeezSessionReviewSettings wordCards={reviewLevel === 'word'} />}
      cardTypeFilter={srsType}
      onAutoGenerateCards={handleAutoGenerate}
      getMissingCardCount={getMissingCardCount}
      getDefaultSessionName={getDefaultSessionName}
      resumeSessionId={resumeSessionId}
      allowInlineResume={!resumeSessionId}
      autoResume={!resumeSuppressed && new URLSearchParams(window.location.search).get('editReview') !== '1'}
      sourceReady={cardsReady && allPages.length > 0}
      isCardUsable={isCardUsable}
      headerContent={
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button variant={reviewLevel === 'ayah' ? 'default' : 'outline'} size="sm" className="flex-1 gap-1 font-arabic text-xs" onClick={() => setReviewLevel('ayah')}>
              <BookOpen className="w-3 h-3" /> آيات
            </Button>
            <Button variant={reviewLevel === 'word' ? 'default' : 'outline'} size="sm" className="flex-1 gap-1 font-arabic text-xs" onClick={() => setReviewLevel('word')}>
              <Type className="w-3 h-3" /> كلمات
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-card border border-border rounded-lg p-3 text-center">
              <p className="text-2xl font-bold text-primary">{totalCards}</p>
              <p className="text-xs text-muted-foreground">إجمالي</p>
            </div>
            <div className="bg-card border border-border rounded-lg p-3 text-center">
              <p className="text-2xl font-bold text-foreground">{currentPage}</p>
              <p className="text-xs text-muted-foreground">الصفحة</p>
            </div>
          </div>
          <Button onClick={addCurrentPage} disabled={!cardsReady || !pageData} variant="outline" className="w-full gap-2 font-arabic">
            <Plus className="w-4 h-4" /> إضافة {reviewLevel === 'ayah' ? 'صفحة' : 'كلمات'} الحالية
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="flex-1 gap-1 font-arabic text-xs" onClick={handleExport}><Download className="w-3 h-3" /> تصدير</Button>
            <Button variant="outline" size="sm" className="flex-1 gap-1 font-arabic text-xs" onClick={handleImport}><Upload className="w-3 h-3" /> استيراد</Button>
            {totalCards > 0 && (
              <Button variant="outline" size="sm" className="gap-1 font-arabic text-xs text-destructive" onClick={() => { if (confirm('حذف بطاقات هذا النوع فقط؟ قد تتأثر الجلسات التي تستخدمها.')) { useSRSStore.setState(state => { const removed = new Set(state.cards.filter(c => c.type === srsType).map(c => c.id)); return { cards: state.cards.filter(c => !removed.has(c.id)), reviewLogs: state.reviewLogs.filter(log => !removed.has(log.cardId)) }; }); toast.success('تم حذف بطاقات هذا النوع'); } }}>
                <Trash2 className="w-3 h-3" />
              </Button>
            )}
          </div>
        </div>
      }
    />
  );
}

function TahfeezReviewCardContent({ state, pageMap }: {
  state: CardRevealState;
  pageMap: Map<number, QuranPage>;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { prompt, full, revealedWords } = state;

  // Follow the next hidden word only when necessary. In particular don't jump
  // back to the first verse while the student is reading on a second page.
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>('[data-review-scroll-container="true"]');
    if (!root || !scroller) return;
    const follow = () => {
      if (scroller.scrollHeight <= scroller.clientHeight + 1) return;
      const shown = root.querySelectorAll<HTMLElement>('[data-revealed-word], [data-revealed-ayah]');
      const target = root.querySelector<HTMLElement>('[data-blanked="true"]:not([data-unconfirmed="true"])') ??
        root.querySelector<HTMLElement>('[data-unconfirmed="true"]') ??
        shown[full && revealedWords > 0 ? shown.length - 1 : 0];
      if (!target) return;
      const frame = scroller.getBoundingClientRect();
      const bounds = target.getBoundingClientRect();
      if (bounds.top >= frame.top + 6 && bounds.bottom <= frame.bottom - 10) return;
      const top = scroller.scrollTop + bounds.top - frame.top - frame.height * 0.35;
      const paper = target.closest<HTMLElement>('[data-fit-page="true"]');
      const pageTop = paper && paper.offsetHeight <= scroller.clientHeight + 1
        ? scroller.scrollTop + paper.getBoundingClientRect().top - frame.top : top;
      scroller.scrollTo({ top: Math.max(0, pageTop), behavior: revealedWords ? 'smooth' : 'auto' });
    };
    const animation = requestAnimationFrame(follow);
    const settled = setTimeout(follow, 350);
    const observer = new ResizeObserver(follow);
    observer.observe(scroller);
    return () => { observer.disconnect(); cancelAnimationFrame(animation); clearTimeout(settled); };
  }, [prompt?.key, full, revealedWords, state.unconfirmed]);

  return (
    <div ref={rootRef} className="min-h-full">
      {prompt?.pages.map(part => {
        const page = pageMap.get(part.page);
        if (!page) return null;
        const whole = part.wholeAyahIds.length > 0;
        const visible = visibleHifzKeys(part, full ? prompt.words.length : revealedWords);
        const pending = state.unconfirmed == null ? undefined : part.keys[state.unconfirmed - part.offset];
        if (!full && state.keepUnconfirmedHidden && pending) visible.delete(pending);
        return (
          <section key={part.page} data-review-page={part.page} data-visible-words={visible.size}>
            <TahfeezQuizView
              reviewPage
              unconfirmedKey={pending}
              page={page}
              quizSource="auto"
              storedItems={[]}
              autoBlankMode="ayah-count"
              waqfCombinedModes={[]}
              blankCount={0}
              ayahCount={part.wholeAyahIds.length || 1}
              activeBlankKey={null}
              revealedKeys={visible}
              showAll={false}
              forceBlankedKeys={whole ? undefined : part.keys}
              forceAyahIds={whole ? part.wholeAyahIds : undefined}
              revealedAyahIds={whole && full ? part.wholeAyahIds : undefined}
            />
          </section>
        );
      })}
    </div>
  );
}
