import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { toast } from 'sonner';
import {
  TIMED_GHAREEB_RECITERS,
  KFGQPC_RECITERS,
  CDN_RECITERS,
  AyahDownloadJob,
  DownloadProgress,
  countLocal,
  clearReciter,
  missingAyat,
  readPackageState,
  getReciter,
  narrationName,
  providerName,
} from '@/services/quranAudio';
import {
  PackageDownloadJob,
  PackageProgress,
  PackageState,
  buildPackage,
  getPackageUrl,
  setPackageUrl,
  readPackageDownloadState,
} from '@/services/audioPackages';
import { isNativeStorage } from '@/services/audioStorage';
import { getPageAyahRefs, AyahRef } from '@/utils/pageAyahRefs';

interface QuranAudioManagerProps {
  /** Pages covered by the current session — the scope shown as "downloaded". */
  pages: number[];
  timedOnly?:boolean;
  reciterId: string;
  onReciterChange: (id: string) => void;
}

const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} م.ب`;

/** إدارة التلاوة الصوتية — تنزيل التلاوة إلى الجهاز للعمل بدون إنترنت. */
export function QuranAudioManager({ pages, reciterId, onReciterChange, timedOnly=false }: QuranAudioManagerProps) {
  const reciter = getReciter(reciterId);
  const isPackage = reciter.kind === 'package';

  const [cached, setCached] = useState(0);
  const [ayahProgress, setAyahProgress] = useState<DownloadProgress | null>(null);
  const [remaining, setRemaining] = useState(0);
  const refreshTicket = useRef(0);
  const [pkgProgress, setPkgProgress] = useState<PackageProgress | null>(null);
  const [pkgState, setPkgState] = useState<PackageState | null>(null);
  const [pkgUrl, setPkgUrlInput] = useState('');
  const [busy, setBusy] = useState(false);

  const ayahJobRef = useRef<AyahDownloadJob | null>(null);
  const pkgJobRef = useRef<PackageDownloadJob | null>(null);

  const collectRefs = useCallback(async (): Promise<AyahRef[]> => {
    const uniq = Array.from(new Set(pages)).sort((a, b) => a - b);
    const out: AyahRef[] = [];
    for (const pg of uniq) out.push(...(await getPageAyahRefs(pg)));
    return out;
  }, [pages]);

  /** Always checks the real files on the device, never a stale counter. */
  const refresh = useCallback(async () => {
    const ticket = ++refreshTicket.current;
    const refs = await collectRefs();
    const [count,previous,saved,url] = await Promise.all([
      countLocal(reciterId,refs), readPackageState(reciterId),
      readPackageDownloadState(`${reciter.provider}-${reciter.id}-${reciter.narration}`),
      getPackageUrl(reciterId),
    ]);
    if (ticket !== refreshTicket.current) return;
    setCached(count);
    const attempted = new Set(previous?.refs || []);
    const touched = count > 0 || refs.some(r=>attempted.has(r.surah+':'+r.ayah));
    setRemaining(touched ? Math.max(0,refs.length-count) : 0);
    setPkgState(saved);
    setPkgUrlInput(url || saved?.url || '');
  }, [collectRefs, reciterId, reciter]);

  useEffect(() => {
    setRemaining(0); setCached(0); setAyahProgress(null);
    void refresh();
    return () => { ++refreshTicket.current; };
  }, [refresh]);
  useEffect(() => () => {
    ayahJobRef.current?.cancel(); ayahJobRef.current = null;
    pkgJobRef.current?.cancel();
  }, []);

  // ── Official package download ─────────────────────────────────────────────
  const startPackage = useCallback(async () => {
    const url = pkgUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      toast.error('الصق رابط التنزيل الرسمي من صفحة المجمع أولًا');
      return;
    }
    setBusy(true);
    try {
      await setPackageUrl(reciterId, url);
      const pkg = buildPackage(reciter, providerName(reciter), url);
      const previous = await readPackageDownloadState(pkg.id);
      const job = new PackageDownloadJob(pkg, p => setPkgProgress(p), previous);
      pkgJobRef.current = job;
      const final = await job.run();
      pkgJobRef.current = null;
      setPkgState(final);
      await refresh();
      if (final.status === 'ready') toast.success('اكتملت التلاوة وتم التحقق من ملفاتها');
      else if (final.status === 'paused') toast.info('تم إيقاف التنزيل — يمكنك متابعته لاحقًا');
      else if (final.status === 'incomplete') toast.warning(`نقص ${final.missing.length} ملف آية`);
      else if (final.status === 'error') toast.error(`تعذّر التنزيل: ${final.error || ''}`);
    } finally {
      setBusy(false);
    }
  }, [pkgUrl, reciter, reciterId, refresh]);

  // ── Per-ayah download (CDN reciters) ──────────────────────────────────────
  const startAyahs = useCallback(async (onlyMissing: boolean) => {
    if (ayahJobRef.current) return;
    setBusy(true);
    try {
      let refs = await collectRefs();
      if (refs.length === 0) { toast.info('لا توجد آيات في نطاق الجلسة'); return; }
      if (onlyMissing) {
        refs = await missingAyat(reciterId, refs);
        if (refs.length === 0) { toast.success('جميع الملفات مكتملة'); return; }
      }
      const previous = await readPackageState(reciterId);
      const job = new AyahDownloadJob(reciterId, refs, p => setAyahProgress(p), previous);
      ayahJobRef.current = job;
      const result = await job.run();
      if (ayahJobRef.current !== job) return;
      await refresh();
      if (result.done === result.total) toast.success('اكتمل حفظ تلاوة الجلسة على الجهاز');
      else toast.warning(`تعذّر حفظ ${result.total-result.done} آية. تحقق من الاتصال واختر «إصلاح الناقص».`);
    } catch {
      toast.error('تعذّر حفظ التلاوة. تحقق من الاتصال ومساحة التخزين.');
    } finally {
      ayahJobRef.current = null;
      setAyahProgress(null);
      setBusy(false);
    }
  }, [collectRefs, reciterId, refresh]);

  const ayahPct = ayahProgress && ayahProgress.total > 0
    ? (ayahProgress.done + ayahProgress.failed) / ayahProgress.total * 100 : 0;
  const pkgPct = pkgProgress && pkgProgress.totalBytes > 0
    ? (pkgProgress.downloadedBytes / pkgProgress.totalBytes) * 100 : 0;


  const reciterButton = (r: typeof reciter) => (
    <Button
      key={r.id}
      data-testid={'reciter-'+r.id}
      disabled={busy}
      size="sm"
      variant={reciterId === r.id ? 'default' : 'outline'}
      className="text-[11px] h-7 px-2.5 font-arabic"
      onClick={() => onReciterChange(r.id)}
    >
      {r.name} — {narrationName(r)}
    </Button>
  );

  return (
    <div className="space-y-2.5 rounded-lg border border-border p-2.5 font-arabic" dir="rtl">
      <p className="text-xs font-bold text-foreground">إدارة التلاوة الصوتية</p>

      {timedOnly ? <div className="flex flex-wrap gap-1.5">{TIMED_GHAREEB_RECITERS.map(reciterButton)}</div>:<><div className="space-y-1">
        <p className="text-[11px] text-muted-foreground">تلاوات مجمع الملك فهد لطباعة المصحف الشريف</p>
        <div className="flex flex-wrap gap-1.5">{KFGQPC_RECITERS.map(reciterButton)}</div>
      </div>

      <div className="space-y-1">
        <p className="text-[11px] text-muted-foreground">تلاوات آية بآية من مصادر أخرى</p>
        <div className="flex flex-wrap gap-1.5">{CDN_RECITERS.map(reciterButton)}</div>
      </div></>}

      <div className="rounded-md bg-muted/40 p-2 space-y-0.5">
        <p className="text-[11px] text-foreground">القارئ: {reciter.name}</p>
        <p className="text-[11px] text-foreground">الرواية: {narrationName(reciter)}</p>
        <p className="text-[11px] text-foreground">المصدر: {providerName(reciter)}</p>
        {reciter.sizeLabel && <p className="text-[11px] text-foreground">حجم الحزمة: {reciter.sizeLabel}</p>}
        <p className="text-[11px] text-muted-foreground">
          المحفوظ فعليًا على الجهاز لنطاق الجلسة: <span className="text-primary font-bold">{cached}</span> آية
          {isNativeStorage() ? ' (تخزين داخلي دائم)' : ''}
        </p>
        {isPackage && pkgState && (
          <p className="text-[11px] text-muted-foreground">
            حالة الحزمة: {pkgState.status === 'ready' ? 'مكتملة ومُتحقَّق منها'
              : pkgState.status === 'incomplete' ? `ناقصة (${pkgState.missing.length} آية)`
              : pkgState.status === 'paused' ? `متوقفة عند ${mb(pkgState.downloadedBytes)}`
              : pkgState.status}
            {pkgState.supportsRange === false ? ' · الخادم لا يدعم الاستكمال بالبايت' : ''}
          </p>
        )}
      </div>

      {isPackage ? (
        <div className="space-y-1.5">
          <p className="text-[11px] text-muted-foreground">
            نزّل حزمة «المصحف كاملاً آيات» الرسمية من صفحة المجمع، ثم الصق رابط التنزيل هنا.
          </p>
          <div className="flex gap-1.5">
            <Input
              value={pkgUrl}
              onChange={e => setPkgUrlInput(e.target.value)}
              placeholder="رابط حزمة الآيات الرسمية"
              className="h-7 text-[11px] font-arabic"
              dir="ltr"
            />
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-2.5 font-arabic shrink-0"
              onClick={() => window.open(reciter.pageUrl, '_blank', 'noopener')}
            >
              صفحة المجمع
            </Button>
          </div>
          {pkgProgress && (
            <div className="space-y-1">
              <Progress value={pkgPct} className="h-1.5" />
              <p className="text-[11px] text-muted-foreground">
                {pkgProgress.phase === 'extract' ? `فك الحزمة… ${pkgProgress.extracted} آية`
                  : `${mb(pkgProgress.downloadedBytes)}${pkgProgress.totalBytes ? ` / ${mb(pkgProgress.totalBytes)}` : ''}`}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic" onClick={startPackage} disabled={busy}>
              {pkgState && pkgState.downloadedBytes > 0 && pkgState.status !== 'ready' ? 'متابعة التنزيل' : 'تحميل التلاوة'}
            </Button>
            {busy && (
              <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic" onClick={() => pkgJobRef.current?.pause()}>
                إيقاف مؤقت
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy} className="text-[11px] h-7 px-2.5 font-arabic text-destructive"
              onClick={async () => {
                if (!confirm('حذف تلاوة هذا القارئ من الجهاز؟')) return;
                await clearReciter(reciterId, await collectRefs());
                await refresh();
                toast.success('تم الحذف');
              }}
            >
              حذف التلاوة
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {remaining > 0 && !ayahProgress && (
            <p className="text-[11px] text-amber-600">
              متبقٍ {remaining} آية من تلاوة الجلسة. اضغط «إصلاح الناقص» للمتابعة.
            </p>
          )}
          {ayahProgress && (
            <div className="space-y-1">
              <Progress value={ayahPct} className="h-1.5" />
              <p className="text-[11px] text-muted-foreground">
                {ayahProgress.done} / {ayahProgress.total}
                {ayahProgress.failed > 0 ? ` · فشل ${ayahProgress.failed}` : ''}
                {ayahProgress.paused ? ' · متوقف مؤقتًا' : ''}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic" onClick={() => startAyahs(false)} disabled={busy}>
              تحميل تلاوة الجلسة
            </Button>
            {ayahJobRef.current && (
              ayahProgress?.paused ? (
                <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic" onClick={() => ayahJobRef.current?.resume()}>
                  متابعة
                </Button>
              ) : (
                <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic" onClick={() => ayahJobRef.current?.pause()}>
                  إيقاف مؤقت
                </Button>
              )
            )}
            <Button size="sm" variant="outline" className="text-[11px] h-7 px-2.5 font-arabic" onClick={() => startAyahs(true)} disabled={busy}>
              إصلاح الناقص
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy} className="text-[11px] h-7 px-2.5 font-arabic text-destructive"
              onClick={async () => {
                if (!confirm('حذف تلاوة هذا القارئ من الجهاز؟')) return;
                await clearReciter(reciterId, await collectRefs());
                await refresh();
                toast.success('تم الحذف');
              }}
            >
              حذف التلاوة
            </Button>
          </div>
        </div>
      )}

      <p className="text-[10px] text-muted-foreground/70">
        تُحفظ ملفات التلاوة داخل تخزين التطبيق عند الطلب فقط، ولا تُضمَّن في التطبيق، وتبقى بعد إغلاقه وتحديثه.
      </p>
    </div>
  );
}
