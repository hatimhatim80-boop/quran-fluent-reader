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
import { getHiddenWordCountForAyah, getHiddenWordTokensForAyah } from '@/utils/tahfeezSrsWordBlanking';

import { tokenizeReviewPage, legacyFatihaGroupMatches, pageReferencesMatch } from '@/utils/reviewPageTokens';
import { reviewBounds, reviewTitle } from '@/utils/reviewSessionNaming';
import { getTahfeezReviewRecitationWords } from '@/utils/tahfeezReviewRecitation';
function formatArabicNumber(value: number): string { return new Intl.NumberFormat('ar-SA').format(value); }
function buildAyahStableId(page: number, index: number): string { return `ayah_${page}_${index}`; }
export function extractPageWords(text: string, page: number) { return tokenizeReviewPage(text, page).allWordTokens; }
export function extractPageAyahGroups(text: string, page: number) { return tokenizeReviewPage(text, page).ayahGroups; }

interface TahfeezSRSPanelProps {
  currentPage: number; totalPages: number; pageData: QuranPage | undefined;
  allPages: QuranPage[]; onNavigateToPage: (page: number) => void;
  renderPageWithBlanks: (page: number, blankedKeys: string[], card: SRSCard, revealState?: CardRevealState) => React.ReactNode;
  /** The existing general session being opened from the sessions page. */
  resumeSessionId?: string | null;
}

export function TahfeezSRSPanel({ currentPage, totalPages, pageData, allPages, onNavigateToPage, renderPageWithBlanks, resumeSessionId }: TahfeezSRSPanelProps) {
  const showHiddenWordsPreview = useTahfeezStore((s) => s.showHiddenWordsPreview);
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

  /** Word count of the hidden ayah — drives word-by-word reveal. */
  const getCardWordCount = useCallback((card: SRSCard): number => {
    const pd = allPages.find(p => p.pageNumber === card.page);
    if (!pd) return 0;
    if (card.type === 'tahfeez-word') {
      const words = extractPageWords(pd.text, card.page);
      const index = words.findIndex(word => word.key === card.contentKey);
      return index < 0 ? 0 : Math.min(Math.max(1, hiddenWordsCount), words.length - index);
    }

    const idx = typeof card.meta?.ayahIndex === 'number' ? Number(card.meta.ayahIndex) : -1;
    if (idx < 0) return 0;
    const groups = extractPageAyahGroups(pd.text, card.page);
    const ayahGroup = groups[idx];
    if (!ayahGroup) return 0;

    // Ayah cards use the selected word count whenever the review mode is
    // word-based (word or mixed); only ayah mode reveals the whole ayah.
    if (reviewMode === 'ayah') return ayahGroup.length;
    return getHiddenWordCountForAyah(ayahGroup, {
      hiddenWordsCount,
      hiddenWordsMode,
      hiddenWordsPercentage,
      wordBlankPosition,
      distributionSeed: distributionSeed + card.page + idx,
    });
  }, [
    allPages,
    hiddenWordsCount,
    reviewMode,
    hiddenWordsMode,
    hiddenWordsPercentage,
    wordBlankPosition,
    distributionSeed,
  ]);

  /** Exact hidden words required by the answer-by-recitation mode. */
  const getCardRecitationWords = useCallback((card: SRSCard): string[] => {
    return getTahfeezReviewRecitationWords(pageMap.get(card.page), card, {
      reviewMode,
      hiddenWordsCount,
      hiddenWordsMode,
      hiddenWordsPercentage,
      wordBlankPosition,
      distributionSeed,
    });
  }, [
    pageMap,
    hiddenWordsCount,
    reviewMode,
    hiddenWordsMode,
    hiddenWordsPercentage,
    wordBlankPosition,
    distributionSeed,
  ]);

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
      <div className="fixed inset-0 z-40 overflow-hidden bg-background" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <SRSReviewSession
          cards={sessionCards}
          sessionId={sessionId}
          sessionName={sessionName}
          onFinish={() => { setResumeSuppressed(true); setSessionMode('setup'); }}
          onNavigateToPage={onNavigateToPage}
          portalName="التحفيظ"
          focusMode
          settingsPanel={<TahfeezSessionReviewSettings />}
          enableRevealModes
          getCardWordCount={getCardWordCount}
          getCardAyahRef={getCardAyahRef}
          getCardRecitationWords={getCardRecitationWords}
          defaultAnswerMode={showHiddenWordsPreview ? 'bottom' : 'inline'}
          answerModeOptions={showHiddenWordsPreview ? ['inline', 'bottom'] : ['inline']}
          renderAnswer={showHiddenWordsPreview ? ((card) => card.type === 'tahfeez-word' ? (
            <div className="text-center font-arabic text-lg text-foreground">{String(card.meta.wordText || '')}</div>
          ) : null) : undefined}
          renderCard={(card, answerRevealed, _mode, revealState) => (
            <TahfeezReviewCardContent card={card} answerRevealed={answerRevealed} revealState={revealState} renderPageWithBlanks={renderPageWithBlanks} />
          )}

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
      extraSettings={<TahfeezSessionReviewSettings />}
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

function TahfeezReviewCardContent({ card, answerRevealed, revealState, renderPageWithBlanks }: {
  card: SRSCard; answerRevealed: boolean; revealState?: CardRevealState;
  renderPageWithBlanks: (page: number, blankedKeys: string[], card: SRSCard, revealState?: CardRevealState) => React.ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!rootRef.current) return;
    scrollContainerRef.current = rootRef.current.closest<HTMLElement>('[data-review-scroll-container="true"]');
  }, []);

  const scrollToCenter = useCallback((target: HTMLElement) => {
    const scrollParent = scrollContainerRef.current;
    if (!scrollParent) { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const parentRect = scrollParent.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    // Account for bottom bar
    const parent = scrollParent.parentElement;
    let bottomBarH = 120;
    if (parent) {
      let h = 0;
      for (let i = parent.children.length - 1; i >= 0; i--) {
        if (parent.children[i] === scrollParent) break;
        h += (parent.children[i] as HTMLElement).getBoundingClientRect().height;
      }
      bottomBarH = Math.max(h, 80);
    }
    const usableHeight = parentRect.height - bottomBarH;
    const idealCenter = usableHeight * 0.4;
    const nextTop = scrollParent.scrollTop + (targetRect.top - parentRect.top) - idealCenter + (targetRect.height / 2);
    scrollParent.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const doScroll = () => {
      if (!rootRef.current) return;
      const target = answerRevealed
        ? rootRef.current.querySelector<HTMLElement>('[data-revealed-ayah], [data-revealed-word], [data-blanked="true"]')
        : rootRef.current.querySelector<HTMLElement>('[data-blanked="true"], .tahfeez-blank, [style*="visibility: hidden"]');
      if (!target) return;
      scrollToCenter(target);
    };
    const t1 = setTimeout(doScroll, 150);
    const t2 = setTimeout(doScroll, 500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [card.contentKey, card.id, answerRevealed, scrollToCenter]);

  // While a word-by-word reveal is in progress the ayah stays "blanked" so the
  // page renderer can uncover only the words revealed so far.
  const partialReveal = answerRevealed && !!revealState && revealState.mode !== 'smart' && !revealState.full;
  const blanked = answerRevealed && !partialReveal ? [] : [card.contentKey];

  return (
    <div ref={rootRef} className="h-full min-h-full p-2 pb-4">
      {renderPageWithBlanks(card.page, blanked, card, answerRevealed ? revealState : undefined)}
    </div>
  );
}
