import React, { useState, useMemo, useCallback } from 'react';
import { automaticReviewName, reviewBounds, reviewTitle, savedScope } from '@/utils/reviewSessionNaming';
import { captureTahfeezSettings, applyTahfeezSettings } from '@/utils/tahfeezSessionSettings';
import { useSRSStore, SRSCard } from '@/stores/srsStore';
import { useReviewSessionStore, SessionType, SessionOrder, ArchiveFilter, ReviewSessionMeta } from '@/stores/reviewSessionStore';
import { useSessionsStore } from '@/stores/sessionsStore';
import { wordInScope } from '@/utils/ghareebSessionSafety';
import { SRSScopeSelector, SRSScope, scopeToPages } from './SRSScopeSelector';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RotateCcw, Play, Clock, Trash2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { selectReviewCards, orderReviewCards, requestedReviewCount } from '@/utils/reviewSessionPlanning';
import { getBuiltinBundleVersion } from '@/services/otaUpdateService';

interface ReviewSessionSetupProps {
  portal: 'ghareeb' | 'tahfeez';
  currentPage: number;
  /** Called with selected cards when session starts or resumes */
  onStartSession: (cards: SRSCard[], sessionId: string, sessionName: string) => void;
  /** Extra UI to show (e.g., add words buttons) */
  headerContent?: React.ReactNode;
  /** Extra UI for portal-specific settings */
  extraSettings?: React.ReactNode;
  onSelectPage?: (page: number) => void;
  /** Custom card pool filter */
  cardTypeFilter?: SRSCard['type'] | SRSCard['type'][];
  /** Called to auto-generate cards for scope if pool is empty */
  onAutoGenerateCards?: (pages: number[], scope?: SRSScope) => number;
  resumeSessionId?: string | null;
  allowInlineResume?: boolean;
  autoResume?: boolean;
  /** Select cards for a meaning quiz without creating a second review-session record. */
  selectionOnly?: boolean;
  /** Builds a scope-aware default name for a new session; never renames a saved one. */
  getDefaultSessionName?: (scope: SRSScope) => Promise<string | null | undefined> | string | null | undefined;
  sourceReady?: boolean;
  isCardUsable?: (card: SRSCard, scope?: SRSScope) => boolean;
  getMissingCardCount?: (pages: number[], scope?: SRSScope) => number;
}

const SESSION_TYPE_OPTIONS: { value: SessionType; label: string; desc: string }[] = [
  { value: 'due', label: 'المستحقة', desc: 'البطاقات المستحقة الآن فقط' },
  { value: 'new', label: 'جديدة', desc: 'بطاقات لم تُراجع بعد' },
  { value: 'mixed', label: 'مختلطة', desc: 'مستحقة + جديدة معاً' },
  { value: 'flagged', label: 'المعلّمة', desc: 'البطاقات المحددة بعلامة' },
  { value: 'archived-only', label: 'المؤرشفة', desc: 'مراجعة البطاقات المؤرشفة سابقاً' },
  { value: 'scope', label: 'نطاق محدد', desc: 'كل بطاقات النطاق المختار' },
];

const ORDER_OPTIONS: { value: SessionOrder; label: string }[] = [
  { value: 'smart', label: 'ذكي (الأقدم أولاً)' },
  { value: 'mushaf', label: 'ترتيب المصحف' },
  { value: 'random', label: 'عشوائي' },
];

const ARCHIVE_FILTER_OPTIONS: { value: ArchiveFilter; label: string }[] = [
  { value: 'exclude', label: 'استبعاد المؤرشفة' },
  { value: 'include', label: 'تضمين المؤرشفة' },
  { value: 'only', label: 'المؤرشفة فقط' },
];

function formatArabicNumber(n: number): string {
  return new Intl.NumberFormat('ar-SA').format(n);
}

export function ReviewSessionSetup({
  portal,
  currentPage,
  onStartSession,
  headerContent,
  extraSettings,
  onSelectPage,
  cardTypeFilter,
  onAutoGenerateCards,
  resumeSessionId,
  allowInlineResume = true,
  autoResume = true,
  selectionOnly = false,
  getDefaultSessionName,
  sourceReady = true,
  isCardUsable,
  getMissingCardCount,
}: ReviewSessionSetupProps) {
  const cards = useSRSStore(s => s.cards);
  const { sessions: reviewSessions, createSession, deleteSession, completeSession } = useReviewSessionStore();
  const sessionsStore = useSessionsStore();
  const storesReady = () => useSRSStore.persist.hasHydrated() && useReviewSessionStore.persist.hasHydrated() && useSessionsStore.persist.hasHydrated();
  const [hydrated, setHydrated] = useState(storesReady);
  const [loadSlow, setLoadSlow] = useState(false);
  React.useEffect(() => { if (hydrated && sourceReady) { setLoadSlow(false); return; } const timer = setTimeout(() => setLoadSlow(true), 10000); return () => clearTimeout(timer); }, [hydrated, sourceReady]);
  React.useEffect(() => {
    const check = () => setHydrated(storesReady());
    const unsubs = [useSRSStore.persist.onFinishHydration(check), useReviewSessionStore.persist.onFinishHydration(check), useSessionsStore.persist.onFinishHydration(check)];
    check();
    return () => unsubs.forEach(unsub => unsub());
  }, []);
  const ready = hydrated && sourceReady;
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const restoredId = React.useRef<string | null>(null);
  const resumedId = React.useRef<string | null>(null);

  // Last-used setup preferences for THIS portal (restored on reopen)
  const prefsKey = `review-setup-prefs.${portal}`;
  const savedPrefs = useMemo<Partial<{ sessionType: SessionType; order: SessionOrder; archiveFilter: ArchiveFilter; sessionSize: string }>>(() => {
    try { return JSON.parse(localStorage.getItem(prefsKey) || '{}'); } catch { return {}; }
  }, [prefsKey]);

  const [sessionType, setSessionType] = useState<SessionType>(savedPrefs.sessionType || 'due');
  const [scope, setScope] = useState<SRSScope>({ type: 'all-due', from: currentPage, to: currentPage });
  const [sessionSize, setSessionSize] = useState<string>(savedPrefs.sessionSize || 'all');
  const [order, setOrder] = useState<SessionOrder>(savedPrefs.order || 'smart');
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>(savedPrefs.archiveFilter || 'exclude');
  const [sessionName, setSessionName] = useState('');
  const startingRef = React.useRef(false);

  // Persist setup preferences immediately on every change.
  React.useEffect(() => {
    if (resumeSessionId) return;
    try {
      localStorage.setItem(prefsKey, JSON.stringify({ sessionType, order, archiveFilter, sessionSize }));
    } catch { /* ignore */ }
  }, [prefsKey, sessionType, order, archiveFilter, sessionSize, resumeSessionId]);

  const typeFilters = useMemo(() => {
    if (!cardTypeFilter) return undefined;
    return Array.isArray(cardTypeFilter) ? cardTypeFilter : [cardTypeFilter];
  }, [cardTypeFilter]);

  const getRequestedCount = useCallback((available: number) => {
    return requestedReviewCount(sessionSize, available);
  }, [sessionSize]);

  const scopePages = useMemo(
    () => {
      const range = portal === 'tahfeez' ? reviewBounds(scope) : undefined;
      return range ? Array.from({ length: range.end - range.start + 1 }, (_, i) => range.start + i) : scopeToPages(scope);
    },
    [scope, portal],
  );

  // When opened from the sessions page, this exact general/review pair is the
  // editing target. Never replace it with a newly-created session.
  const hostGeneralSession = useMemo(() => {
    if (!resumeSessionId) return undefined;
    const candidate = sessionsStore.getSession(resumeSessionId);
    const expectedType = portal === 'ghareeb' ? 'ghareeb-review' : 'tahfeez-review';
    return candidate?.type === expectedType ? candidate : undefined;
  }, [resumeSessionId, portal, sessionsStore]);
  const linkedReviewSession = useMemo(() => {
    const reviewId = String(hostGeneralSession?.quizSettings?.reviewSessionId || '');
    if (!reviewId) return undefined;
    const candidate = useReviewSessionStore.getState().getSession(reviewId);
    return candidate?.portal === portal && (!candidate.settings?.generalSessionId || candidate.settings.generalSessionId === hostGeneralSession?.id) ? candidate : undefined;
  }, [hostGeneralSession, portal, reviewSessions]);
  const hostAutoNamed = portal === 'tahfeez' && !!hostGeneralSession &&
    automaticReviewName(hostGeneralSession.name, hostGeneralSession.quizSettings?.autoNamed);

  // Live preview of the title this scope will be saved under.
  const [suggestedName, setSuggestedName] = useState('');
  React.useEffect(() => {
    let cancelled = false;
    setSuggestedName('');
    if (!getDefaultSessionName || (linkedReviewSession && portal !== 'tahfeez')) return;
    Promise.resolve()
      .then(() => getDefaultSessionName(scope))
      .then(value => { if (!cancelled) setSuggestedName(value?.trim() || ''); })
      .catch(() => { /* a title is optional; the dated fallback stays */ });
    return () => { cancelled = true; };
  }, [scope, getDefaultSessionName, linkedReviewSession, portal]);
  const fallbackName = `${portal === 'ghareeb' ? 'غريب' : 'تحفيظ'} — ${new Date().toLocaleDateString('ar-SA')}`;
  const previewName = sessionName.trim() || suggestedName || linkedReviewSession?.name ||
    (hostAutoNamed ? hostGeneralSession?.name : '') || fallbackName;

  const recentSessions = useMemo(() => reviewSessions.filter(s => s.portal === portal).sort((a, b) => b.updatedAt - a.updatedAt), [portal, reviewSessions]);
  const activeSession = linkedReviewSession ?? (!hostGeneralSession ? recentSessions.find(s => !s.completed) : undefined);

  // Show the selected session's own values when its settings screen is opened.
  React.useEffect(() => {
    if (!ready || !hostGeneralSession || restoredId.current === hostGeneralSession.id) return;
    restoredId.current = hostGeneralSession.id;
    setSessionName(hostAutoNamed ? '' : portal === 'tahfeez' ? hostGeneralSession.name : linkedReviewSession?.name ?? hostGeneralSession.name);
    const saved = linkedReviewSession?.settings;
    if (!saved) {
      const from = hostGeneralSession.startPage ?? currentPage;
      const to = hostGeneralSession.endPage ?? from;
      const selectedScope = portal === 'tahfeez' && savedScope(hostGeneralSession.quizSettings?.reviewScope);
      setScope(selectedScope || { type: 'page-range', from, to });
      if (portal === 'tahfeez') { setSessionType('scope'); setOrder('mushaf'); }
      return;
    }
    if (saved.sessionType) setSessionType(saved.sessionType);
    if (saved.order) setOrder(saved.order);
    if (saved.archiveFilter) setArchiveFilter(saved.archiveFilter);
    if (saved.sessionSize) setSessionSize(saved.sessionSize);
    if (saved.scopeType) {
      setScope({
        type: saved.scopeType as SRSScope['type'],
        from: saved.scopeFrom ?? currentPage,
        to: saved.scopeTo ?? saved.scopeFrom ?? currentPage,
      });
    }
    if(portal==='tahfeez')applyTahfeezSettings((saved.extra?.tahfeezSettings as never) || null);
  }, [ready, hostGeneralSession, linkedReviewSession, currentPage, hostAutoNamed, portal]);

  const filterConfig = useMemo(() => ({
    sessionType, pageNumbers: scopePages, cardTypes: typeFilters, archiveFilter,
    flaggedOnly: scope.type === 'flagged', isUsable: (card:SRSCard) => (!isCardUsable||isCardUsable(card,scope)) && (portal!=='ghareeb'||wordInScope(scope,Number(card.meta?.surahNumber),Number(card.meta?.verseNumber))),
  }), [sessionType, scopePages, typeFilters, archiveFilter, scope, isCardUsable,portal]);
  const cardPool = useMemo(() => ready ? selectReviewCards(cards, filterConfig) : [], [cards, filterConfig, ready]);
  const availableCount = cardPool.length;
  const canGenerate = ready && !!onAutoGenerateCards && !!scopePages?.length &&
    ['due', 'new', 'mixed', 'scope'].includes(sessionType) && archiveFilter !== 'only';
  const missingCount = canGenerate && getMissingCardCount && scopePages ? getMissingCardCount(scopePages, scope) : 0;
  const shouldGenerate = canGenerate && (availableCount === 0 ||
    (portal === 'tahfeez' && sessionType !== 'due' && missingCount > 0));
  const expectedCount = availableCount + (shouldGenerate ? missingCount : 0);
  const maxCount = getRequestedCount(expectedCount);
  const validSize = sessionSize === 'all' || (/^\d+$/.test(sessionSize) && Number.isSafeInteger(Number(sessionSize)) && Number(sessionSize) > 0);
  const quickSizes = Array.from(new Set([10, 20, 50, 100, 200, expectedCount].filter(n => n > 0 && (expectedCount === 0 || n <= expectedCount)))).sort((a, b) => a - b);
  const canStart = ready && validSize && (expectedCount > 0 || (shouldGenerate && !getMissingCardCount)) &&
    (!resumeSessionId || !!hostGeneralSession);

  const handleStart = useCallback(async () => {
    if (!canStart || startingRef.current) return;
    if (linkedReviewSession &&
        !confirm('إعادة إعداد هذه الجلسة ستبدأ مراجعتها من جديد. هل تريد المتابعة؟ اختر استئناف للحفاظ على التقدم.')) return;
    if (shouldGenerate && missingCount > 5000 && !confirm(`سيتم إنشاء ${formatArabicNumber(missingCount)} بطاقة. قد يستغرق ذلك بعض الوقت. هل تريد المتابعة؟`)) return;
    startingRef.current = true;
    setStarting(true);
    setStartError('');
    await new Promise(resolve => setTimeout(resolve, 0));
    try {
      let pool = selectReviewCards(useSRSStore.getState().cards, filterConfig);
      if (shouldGenerate && onAutoGenerateCards && scopePages?.length) {
        onAutoGenerateCards(scopePages, scope);
        pool = selectReviewCards(useSRSStore.getState().cards, filterConfig);
      }
      if (!pool.length) {
        setStartError('لا توجد بطاقات مطابقة لهذا النطاق والفلاتر. اختر نطاقاً أو نوعاً آخر.');
        return;
      }
      pool = orderReviewCards(pool, order);
      const effectiveMaxCount = getRequestedCount(pool.length);
      if (effectiveMaxCount <= 0) { setStartError('أدخل عدداً صحيحاً أكبر من صفر.'); return; }

    const selected = pool.slice(0, effectiveMaxCount);
    const firstPage = selected[0]?.page ?? currentPage;
    const autoName = portal === 'tahfeez' ? reviewTitle(scope) ?? reviewTitle({type: 'current-page', from: firstPage, to: firstPage}) : undefined;
    let generatedName = autoName || suggestedName;
    if (!generatedName && !sessionName.trim() && !linkedReviewSession && getDefaultSessionName) {
      try {
        generatedName = (await getDefaultSessionName(scope))?.trim() || '';
      } catch {
        // A title is helpful but must never block creation of the review session.
      }
    }
    const name = sessionName.trim() || generatedName || linkedReviewSession?.name ||
      (hostAutoNamed ? hostGeneralSession?.name : '') || fallbackName;

    if(selectionOnly){onStartSession(selected,'',name);return;}
    const range = portal === 'tahfeez' ? reviewBounds(scope) : undefined;
    const startPage = range?.start ?? selected.reduce((min, c) => Math.min(min, c.page), firstPage);
    const lastPage = range?.end ?? selected.reduce((max, c) => Math.max(max, c.page), firstPage);
    const reviewFields = portal === 'tahfeez'
      ? { autoNamed: !sessionName.trim(), reviewScope: scope } : {};

    // Identity of this configuration: same portal + type + scope + exact card set.
    const signature = [
      portal,
      sessionType,
      scope.type,
      (scope as any).from ?? '',
      (scope as any).to ?? '',
      [...selected.map(c => c.id)].sort().join(','),
    ].join('|');

    // If the setup belongs to an existing session, update that exact session.
    // The selected general session id is the identity; names/card order are not.
    const existing = linkedReviewSession;
    if (existing) {
      useReviewSessionStore.getState().updateSession(existing.id, {
        name,
        sessionType,
        scopeLabel: scope.type,
        cardIds: selected.map(c => c.id),
        reviewedIds: [],
        archivedInSession: [],
        suspendedIds: [],
        currentIdx: 0,
        elapsedMs: 0,
        currentCardId: undefined,
        queueOrderIds: undefined,
        scheduledOutIds: undefined,
        pendingDueById: undefined,
        ratingsMap: {},
        completed: false,
      });
      useReviewSessionStore.getState().updateSessionSettings(existing.id, {
        order,
        archiveFilter,
        sessionType,
        scopeType: scope.type,
        scopeFrom: (scope as any).from,
        scopeTo: (scope as any).to,
        sessionSize,
        reviewLevel: portal === 'tahfeez' ? (typeFilters?.includes('tahfeez-word') ? 'word' : 'ayah') : undefined,
        extra: { tahfeezSettings: portal==='tahfeez'?captureTahfeezSettings():undefined, signature },
      });
      const genId = hostGeneralSession?.id ?? existing.settings?.generalSessionId;
      if (genId && sessionsStore.getSession(genId)) {
        sessionsStore.updateSession(genId, {
          name,
          currentPage: firstPage,
          startPage,
          endPage: lastPage,
          progress: 0,
          status: 'active',
          resumeState: null,
          quizSettings: { ...reviewFields, reviewSessionId: existing.id, scopeLabel: scope.type, cardCount: selected.length },
        });
        sessionsStore.markSessionResumed(genId);
        sessionsStore.setActiveSession(genId);
      }
      onStartSession(selected, existing.id, name);
      return;
    }

    // A general session created from the sessions page is reused and linked;
    // only a truly new setup creates a new general session.
    const generalSessionId = hostGeneralSession?.id ?? sessionsStore.createSession(
      name,
      portal === 'ghareeb' ? 'ghareeb-review' : 'tahfeez-review',
      startPage,
      lastPage,
    );
    // A brand-new session stores its OWN full settings snapshot; it never
    // inherits state from any previously opened session.
    const sessionId = createSession({
      portal,
      name,
      sessionType,
      scopeLabel: scope.type,
      cardIds: selected.map(c => c.id),
      settings: {
        order,
        archiveFilter,
        generalSessionId,
        sessionType,
        scopeType: scope.type,
        scopeFrom: (scope as any).from,
        scopeTo: (scope as any).to,
        sessionSize,
        reviewLevel: portal === 'tahfeez' ? (typeFilters?.includes('tahfeez-word') ? 'word' : 'ayah') : undefined,
        extra: { tahfeezSettings: portal==='tahfeez'?captureTahfeezSettings():undefined, signature },
      },
    });
    if (generalSessionId) {
      sessionsStore.updateSession(generalSessionId, {
        name,
        currentPage: firstPage,
        startPage,
        endPage: lastPage,
        status: 'active',
        progress: 0,
        quizSettings: { ...reviewFields, reviewSessionId: sessionId, scopeLabel: scope.type, cardCount: selected.length },
      });
      sessionsStore.setActiveSession(generalSessionId);
    }

    onStartSession(selected, sessionId, name);
    } catch (error) {
      console.error('[review-setup] Failed to start session', error);
      setStartError('تعذّر إنشاء الجلسة. لم يتم حذف بطاقاتك؛ حاول مجدداً.');
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }, [selectionOnly, canStart, filterConfig, shouldGenerate, missingCount, sessionName, portal, sessionType, scope, order, archiveFilter, sessionSize, createSession, onStartSession, onAutoGenerateCards, scopePages, typeFilters, getRequestedCount, currentPage, sessionsStore, linkedReviewSession, hostGeneralSession, getDefaultSessionName, suggestedName, hostAutoNamed, fallbackName]);


  const handleResume = useCallback((session: ReviewSessionMeta) => {
    if (!ready || startingRef.current) return;
    // Restore this session's own setup settings before entering it.
    const st = session.settings || {};
    if (st.sessionType) setSessionType(st.sessionType);
    if (st.order) setOrder(st.order);
    if (st.archiveFilter) setArchiveFilter(st.archiveFilter);
    if (st.sessionSize) setSessionSize(st.sessionSize);
    if(portal==='tahfeez')applyTahfeezSettings((st.extra?.tahfeezSettings as never) || null);

    const state = useSRSStore.getState();
    const byId = new Map(state.cards.map(card => [card.id, card]));
    const restoredScope = savedScope({ type: st.scopeType, from: st.scopeFrom, to: st.scopeTo ?? st.scopeFrom });
    const sessionCards = [...new Set(session.cardIds)]
      .map(id => byId.get(id))
      .filter((c): c is SRSCard => !!c && (!isCardUsable || isCardUsable(c, restoredScope)));

    if (sessionCards.length === 0) {
      setStartError('تعذّر استئناف الجلسة لأن بطاقاتها غير متاحة. بيانات الجلسة محفوظة.');
      return;
    }
    if (sessionCards.length < session.cardIds.length) {
      toast.warning(`بعض البطاقات غير متاحة؛ ستستأنف الجلسة بالبطاقات الصالحة (${sessionCards.length}).`);
    }
    const generalId = session.settings?.generalSessionId;
    if (generalId && sessionsStore.getSession(generalId)) {
      sessionsStore.setActiveSession(generalId);
      sessionsStore.markSessionResumed(generalId);
    }
    onStartSession(sessionCards, session.id, session.name);
  }, [ready, isCardUsable, onStartSession, sessionsStore]);

  React.useEffect(() => {
    if (!ready || !autoResume || !resumeSessionId || resumedId.current === resumeSessionId) return;
    const reviewSession = linkedReviewSession;
    if (reviewSession && reviewSession.portal === portal && !reviewSession.completed) {
      resumedId.current = resumeSessionId;
      handleResume(reviewSession);
    }
  }, [ready, autoResume, resumeSessionId, portal, handleResume, linkedReviewSession]);

  if (!ready) return <div className="p-8 text-center font-arabic text-sm text-muted-foreground space-y-3" role="status"><Loader2 className="w-5 h-5 animate-spin mx-auto" /> <p>جاري تحميل بيانات المراجعة المحفوظة…</p>{loadSlow && <><p>تأخر تحميل البيانات. لن يتم إنشاء جلسة قبل اكتمال التحميل.</p><Button variant="outline" onClick={() => { setLoadSlow(false); window.location.reload(); }}>إعادة التحميل</Button></>}</div>;

  return (
    <div className="p-4 space-y-4 font-arabic" dir="rtl">
      <h2 className="font-bold text-lg">{linkedReviewSession ? 'إعدادات جلسة المراجعة' : 'إنشاء جلسة مراجعة'}</h2>
      {hostGeneralSession?.quizSettings?.reviewSessionId && !linkedReviewSession && <p role="alert" className="text-sm text-muted-foreground">تعذر ربط سجل المراجعة القديم بهذه الجلسة. يمكنك إعدادها من جديد دون تعديل جلسة أخرى.</p>}
      {resumeSessionId && !hostGeneralSession && <p role="alert" className="text-sm text-destructive">لم يتم العثور على الجلسة المطلوبة. ارجع إلى قائمة الجلسات واختر جلسة صالحة.</p>}
      {startError && <p role="alert" className="p-3 rounded-lg bg-destructive/10 text-destructive text-sm">{startError}</p>}
      {/* Resume active session */}
      {(allowInlineResume || linkedReviewSession) && activeSession && !activeSession.completed && (
        <div className="bg-primary/5 border-2 border-primary/30 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-primary">جلسة نشطة</h3>
            <span className="text-[10px] text-muted-foreground">
              {new Date(activeSession.updatedAt).toLocaleString('ar-SA', { timeStyle: 'short' })}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{activeSession.name}</p>
          <div className="flex items-center gap-2 text-[11px]">
            <span>{formatArabicNumber(activeSession.reviewedIds.length)} / {formatArabicNumber(activeSession.cardIds.length)}</span>
            <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full"
                style={{ width: `${Math.min(100, activeSession.reviewedIds.length / Math.max(1, activeSession.cardIds.length) * 100)}%` }}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => handleResume(activeSession)} className="flex-1 gap-1 font-arabic" size="sm">
              <Play className="w-3 h-3" /> استئناف
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="font-arabic text-xs"
              onClick={() => { if (confirm('إنهاء هذه الجلسة؟ ستبقى نتائج المراجعة محفوظة.')) { completeSession(activeSession.id); const id = activeSession.settings?.generalSessionId; if (id) sessionsStore.markSessionCompleted(id); } }}
            >
              إنهاء
            </Button>
          </div>
        </div>
      )}

      {headerContent}

      {/* Session type */}
      <div className="bg-card border border-border rounded-lg p-3 space-y-2">
        <h3 className="font-bold text-sm">نوع الجلسة</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {SESSION_TYPE_OPTIONS.map(opt => (
            <button
              key={opt.value}
              onClick={() => setSessionType(opt.value)}
              className={`px-2 py-2 rounded-lg text-[11px] transition-colors border ${
                sessionType === opt.value
                  ? 'bg-primary/10 border-primary/40 text-primary font-bold'
                  : 'border-border hover:bg-muted/60'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-muted-foreground">
          {SESSION_TYPE_OPTIONS.find(o => o.value === sessionType)?.desc}
        </p>
      </div>

      {/* Scope */}
      <div className="bg-card border border-border rounded-lg p-3">
        <SRSScopeSelector scope={scope} onChange={next => {
          setScope(next);
          const range = reviewBounds(next);
          if (range) onSelectPage?.(range.start);
          if (next.type === 'flagged') setSessionType('flagged');
          else if (portal === 'tahfeez' && next.type !== 'all-due') {
            setSessionType('scope');
            setOrder('mushaf');
          } else if (next.type === 'all-due') setSessionType('due');
        }} currentPage={currentPage} showFlagged />
          {scopePages && ['surah', 'hizb', 'juz'].includes(scope.type) && <p className="text-xs text-muted-foreground mt-2">نطاق الصفحات: {scopePages[0]}–{scopePages[scopePages.length - 1]}{portal === 'tahfeez' ? '، تقتصر المراجعة على آيات النطاق المحدد.' : '، مع احتساب الصفحات المشتركة عند حدود النطاق.'}</p>}
      </div>

      {/* Title preview — what this session will be saved as */}
      {!selectionOnly && (
        <div className="bg-primary/5 border border-primary/30 rounded-lg p-3 space-y-1" data-testid="session-title-preview">
          <span className="text-[11px] text-muted-foreground">{linkedReviewSession ? 'عنوان الجلسة' : 'ستُحفظ الجلسة بعنوان'}</span>
          <p className="text-base font-bold text-primary leading-8 break-words" data-testid="session-title-preview-name">{previewName}</p>
          {!sessionName.trim() && suggestedName && <p className="text-[10px] text-muted-foreground">عنوان مقترح من النطاق المختار — يمكنك تغييره من حقل «اسم الجلسة» أدناه.</p>}
          {sessionName.trim() && suggestedName && sessionName.trim() !== suggestedName && (
            <Button variant="outline" size="sm" className="h-auto min-h-8 whitespace-normal text-xs font-arabic" onClick={() => setSessionName('')}>
              استخدام العنوان المقترح: {suggestedName}
            </Button>
          )}
        </div>
      )}

      {/* Archive filter */}
      {sessionType !== 'archived-only' && sessionType !== 'flagged' && (
        <div className="bg-card border border-border rounded-lg p-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-sm">فلتر الأرشفة</span>
            <Select value={archiveFilter} onValueChange={(v) => setArchiveFilter(v as ArchiveFilter)}>
              <SelectTrigger className="w-full sm:w-40 h-8 text-xs font-arabic"><SelectValue /></SelectTrigger>
              <SelectContent>
                {ARCHIVE_FILTER_OPTIONS.map(o => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {/* Order */}
      <div className="bg-card border border-border rounded-lg p-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-sm">ترتيب الجلسة</span>
          <Select value={order} onValueChange={(v) => setOrder(v as SessionOrder)}>
            <SelectTrigger className="w-full sm:w-44 h-8 text-xs font-arabic"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ORDER_OPTIONS.map(o => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {extraSettings}

      {/* Session name & count */}
      <div className="bg-card border border-border rounded-lg p-4 space-y-3">
        <h3 className="font-bold text-sm">إعدادات الجلسة</h3>

        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">اسم الجلسة (اختياري)</span>
          <Input
            value={sessionName}
            onChange={(e) => setSessionName(e.target.value)}
            placeholder={suggestedName || 'جلسة مراجعة...'}
            className="h-9 text-sm font-arabic"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted/40 border border-border rounded-lg p-3 text-center">
            <p className="text-3xl font-bold text-primary leading-none">{formatArabicNumber(maxCount)}</p>
            <p className="text-[10px] text-muted-foreground mt-1">سيبدأ بها</p>
          </div>
          <div className="bg-muted/40 border border-border rounded-lg p-3 text-center">
            <p className="text-3xl font-bold text-foreground leading-none">{formatArabicNumber(availableCount)}</p>
            <p className="text-xs text-muted-foreground mt-1">المتاح حالياً</p>
          </div>
        </div>

        {shouldGenerate && missingCount > 0 && <p className="text-xs text-primary bg-primary/5 rounded-lg p-2">ستُضاف {formatArabicNumber(missingCount)} بطاقة جديدة من النطاق المحدد ثم يُطبّق العدد والترتيب والفلاتر.</p>}
        {expectedCount === 0 && !shouldGenerate && <div className="space-y-2"><p className="text-xs text-muted-foreground">لا توجد بطاقات تطابق هذا الاختيار. غيّر النطاق أو نوع الجلسة.</p>{portal === 'tahfeez' && scope.type === 'all-due' && <Button variant="outline" size="sm" className="w-full" onClick={() => { setScope({ type: 'current-page', from: currentPage, to: currentPage }); setSessionType('scope'); setArchiveFilter('exclude'); }}>مراجعة الصفحة الحالية</Button>}</div>}
        {!validSize && <p className="text-xs text-destructive">أدخل عدداً صحيحاً أكبر من صفر.</p>}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm">عدد البطاقات</span>
            <Button
              variant={sessionSize === 'all' ? 'default' : 'outline'}
              size="sm"
              className="font-arabic"
              onClick={() => setSessionSize('all')}
            >
              الكل
            </Button>
          </div>
          <Input
            type="number"
            min={1}
            inputMode="numeric"
            value={sessionSize === 'all' ? '' : sessionSize}
            onChange={(e) => setSessionSize(e.target.value === '' ? 'all' : e.target.value)}
            placeholder={expectedCount > 0 ? `حتى ${formatArabicNumber(expectedCount)}` : '0'}
            className="h-12 text-center text-2xl font-bold font-arabic"
          />
          <div className="flex flex-wrap gap-2">
            {quickSizes.map(count => (
              <Button
                key={count}
                variant={sessionSize !== 'all' && parseInt(sessionSize) === count ? 'default' : 'outline'}
                size="sm"
                className="font-arabic min-w-[4rem]"
                onClick={() => setSessionSize(String(count))}
              >
                {formatArabicNumber(count)}
              </Button>
            ))}
          </div>
        </div>

        <Button
          data-testid="start-review"
          onClick={handleStart}
          disabled={!canStart || starting}
          className="w-full gap-2 font-arabic"
          size="lg"
        >
          {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
          {starting ? 'جاري تجهيز الجلسة…' : linkedReviewSession ? `إعادة إعداد الجلسة (${formatArabicNumber(maxCount)})` : shouldGenerate
            ? `إنشاء البطاقات وبدء المراجعة (${formatArabicNumber(maxCount)})`
            : `بدء المراجعة (${formatArabicNumber(maxCount)})`}
        </Button>
      </div>

      {getBuiltinBundleVersion() !== '0' && (
        <p className="text-center text-[10px] text-muted-foreground" data-testid="bundle-version">نسخة الواجهة: {getBuiltinBundleVersion()}</p>
      )}

      {/* Recent sessions */}
      {recentSessions.length > 0 && (
        <div className="bg-card border border-border rounded-lg p-3 space-y-2">
          <h3 className="font-bold text-xs text-muted-foreground">جلسات سابقة</h3>
          {recentSessions.filter(s => s.completed).slice(0, 3).map(s => (
            <div key={s.id} className="flex items-center justify-between text-xs px-2 py-1.5 rounded-lg hover:bg-muted/40">
              <div className="flex-1 truncate">
                <span>{s.name}</span>
                <span className="text-[10px] text-muted-foreground mr-2">
                  {formatArabicNumber(s.reviewedIds.length)}/{formatArabicNumber(s.cardIds.length)}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <span className="text-[10px] text-muted-foreground">
                  <Clock className="w-3 h-3 inline" /> {new Date(s.updatedAt).toLocaleDateString('ar-SA')}
                </span>
                <button onClick={() => { if (confirm('حذف سجل هذه الجلسة؟')) deleteSession(s.id); }} className="p-1 hover:bg-accent rounded">
                  <Trash2 className="w-3 h-3 text-muted-foreground" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
