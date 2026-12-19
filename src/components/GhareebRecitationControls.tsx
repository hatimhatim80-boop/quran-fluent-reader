import { Headphones, Pause, Play, Square, Timer, Repeat2 } from 'lucide-react';
import { TIMED_GHAREEB_RECITERS } from '@/services/quranAudio';
import type { TimedStatus } from '@/hooks/useGhareebTimedRecitation';
import { MEANING_PAUSE_SECONDS, normalizeMeaningPauseSeconds, normalizeStudyMode, normalizeMeaningOffset, normalizeRepeatCount, normalizeAutoRepeatCount, normalizeWordRepeatGap, WORD_REPEAT_GAP_SECONDS, REPEAT_COUNTS, type GhareebStudyMode } from '@/utils/ghareebTimedMeaning';
import type { AyahRef } from '@/utils/pageAyahRefs';

export type TimedPreferences = { enabled: boolean; reciterId: string; rate: number; meaningPauseSeconds: number; focusOnPlay:boolean; smartPause:boolean; studyMode:GhareebStudyMode; meaningOffsetMs:number; masteryColors:boolean; seenColors:boolean; keepAwake:boolean; continuePages:boolean; wordRepeatCount:number; ayahRepeatCount:number; autoWordRepeatCount?:number; wordRepeatGapSeconds?:number };
const RATES = [0.75, 1, 1.25];
export function readTimedPreferences(raw: unknown, session=false): TimedPreferences {
  const obj = raw && typeof raw === 'object' ? raw as Partial<TimedPreferences> : {};
  return {enabled: obj.enabled !== false,
    reciterId: TIMED_GHAREEB_RECITERS.some(r => r.id === obj.reciterId) ? obj.reciterId! : 'timed-husary',
    rate: RATES.includes(obj.rate ?? 1) ? obj.rate ?? 1 : 1,
    meaningPauseSeconds:obj.meaningPauseSeconds===undefined?3:normalizeMeaningPauseSeconds(obj.meaningPauseSeconds),focusOnPlay:obj.focusOnPlay!==false,smartPause:obj.smartPause===undefined?obj.meaningPauseSeconds!==0:obj.smartPause===true,studyMode:normalizeStudyMode(obj.studyMode),meaningOffsetMs:normalizeMeaningOffset(obj.meaningOffsetMs),masteryColors:obj.masteryColors===true,seenColors:obj.seenColors!==false,keepAwake:obj.keepAwake!==false,continuePages:typeof obj.continuePages==='boolean'?obj.continuePages:session,wordRepeatCount:normalizeRepeatCount(obj.wordRepeatCount),ayahRepeatCount:normalizeRepeatCount(obj.ayahRepeatCount),autoWordRepeatCount:normalizeAutoRepeatCount(obj.autoWordRepeatCount),wordRepeatGapSeconds:normalizeWordRepeatGap(obj.wordRepeatGapSeconds)};
}
type Props = {
  prefs: TimedPreferences; onChange: (patch: Partial<TimedPreferences>) => void;
  holdSeconds?: number;
  repeatGapActive?:boolean;
  recalling?:boolean;
  status: TimedStatus; error: string; unmatched: number; activeRef: AyahRef | null;
  externalPlayback?: boolean; ready: boolean; onPlayPause: () => void; onStop: () => void;
};
export function GhareebRecitationControls({prefs, onChange, status, holdSeconds=0, repeatGapActive=false, recalling=false, error, unmatched, activeRef, ready, onPlayPause, onStop, externalPlayback=false}: Props) {
  const running = status === 'playing';
  const loading = status === 'loading';
  return (
    <section className="mx-auto w-full max-w-2xl px-3 pt-2 font-arabic text-sm" aria-label="التلاوة المتزامنة مع معاني الغريب">
      <div className="rounded-xl border border-border bg-card p-2.5">
        <button type="button" aria-pressed={prefs.enabled} onClick={() => onChange({enabled: !prefs.enabled})}
          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2 font-semibold ${prefs.enabled ? 'bg-primary/10 text-primary' : 'text-foreground hover:bg-muted'}`}>
          <span className="flex items-center gap-2"><Headphones className="h-4 w-4" />التلاوة مع إظهار الغريب</span>
          <span aria-hidden="true" className={`rounded-full px-2 py-0.5 text-xs ${prefs.enabled ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{prefs.enabled ? 'مفعّل' : 'متوقف'}</span>
        </button>
        {prefs.enabled && <div className="mt-2 space-y-2">
          <div className={externalPlayback?"grid grid-cols-[minmax(0,1fr)_minmax(72px,0.35fr)] items-end gap-2":"flex flex-wrap items-end gap-2"}>
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">القارئ
              <select aria-label="القارئ المتزامن" value={prefs.reciterId} onChange={e => onChange({reciterId:e.target.value})} className="min-h-[44px] w-full rounded-lg border border-border bg-background px-2 text-sm text-foreground">
                {TIMED_GHAREEB_RECITERS.map(r => <option key={r.id} value={r.id}>{r.name.replace(' (توقيت الكلمات)', '')}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">السرعة
              <select aria-label="سرعة التلاوة" value={prefs.rate} onChange={e => onChange({rate:Number(e.target.value)})} className="min-h-[44px] rounded-lg border border-border bg-background px-2 text-sm text-foreground">
                {RATES.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              </select>
            </label>
            {!externalPlayback && <><button type="button" disabled={!ready || loading} onClick={onPlayPause} className="flex min-h-[44px] items-center gap-1 rounded-lg bg-primary px-3 text-primary-foreground disabled:opacity-50">
              {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{running ? 'إيقاف مؤقت' : status === 'holding' ? 'متابعة الآن' : status === 'paused' ? 'متابعة' : 'تشغيل'}
            </button>
            <button type="button" disabled={status === 'idle'} onClick={onStop} aria-label="إيقاف التلاوة" title="إيقاف التلاوة" className="flex min-h-[44px] items-center rounded-lg border border-border px-2.5 disabled:opacity-40"><Square className="h-4 w-4"/></button></>}
          </div>
          <details className="rounded-lg border border-border px-2">
            <summary className="min-h-[44px] flex items-center text-xs font-semibold cursor-pointer">طريقة القراءة والتوقيت</summary>
            <div className="space-y-2 pb-2">
              <label className="flex items-center justify-between gap-2 text-xs">طريقة القراءة
                <select aria-label="طريقة قراءة الغريب" value={prefs.studyMode} onChange={e=>onChange({studyMode:normalizeStudyMode(e.target.value)})} className="min-h-[44px] min-w-0 rounded-lg bg-background border border-border text-sm px-2">
                  <option value="listen">استماع وفهم</option><option value="memorize">حفظ المعاني</option><option value="recall">اختبار النفس</option><option value="review">مراجعة غير المتقن</option>
                </select>
              </label>
              <label className="flex items-center justify-between gap-2 text-xs min-h-[44px]">وقفة ذكية بحسب طول المعنى<input type="checkbox" aria-label="وقفة ذكية بحسب طول المعنى" checked={prefs.smartPause} onChange={e=>onChange({smartPause:e.target.checked})} className="w-5 h-5 accent-primary"/></label>
              <label className="flex flex-wrap items-center justify-between gap-2 text-xs">ضبط توقيت ظهور المعنى
                <select aria-label="ضبط توقيت ظهور المعنى" value={prefs.meaningOffsetMs} onChange={e=>onChange({meaningOffsetMs:Number(e.target.value)})} className="min-h-[44px] rounded-lg border border-border bg-background px-2">
                  {[-1000,-500,-200,-100,0,100,200,500,1000].map(ms=><option key={ms} value={ms}>{ms===0?'مطابق للتلاوة':`${ms<0?'تقديم':'تأخير'} ${Math.abs(ms)} مللي ثانية`}</option>)}
                </select>
              </label>
              <p className="text-[10px] text-muted-foreground">ضبط العرض فقط، والوقفة عند نهاية النطق الموثقة. اختر مدة 0 لإلغاء الوقفة الذكية أيضًا عند الرغبة.</p>
            </div>
          </details>
          <label className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1">
            <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground"><Timer className="h-4 w-4 shrink-0 text-primary"/> التوقف عند المعنى</span>
            <select aria-label="مدة التوقف عند المعنى" value={prefs.meaningPauseSeconds} onChange={e=>{const seconds=Number(e.target.value);onChange(seconds===0?{meaningPauseSeconds:0,smartPause:false}:{meaningPauseSeconds:seconds});}} className="min-h-[44px] max-w-[48%] rounded-lg border border-border bg-background px-2 text-sm text-foreground">
              {MEANING_PAUSE_SECONDS.map(seconds=><option key={seconds} value={seconds}>{seconds===0?'بدون توقف':seconds===1?'ثانية واحدة':seconds===2?'ثانيتان':seconds<=10?`${seconds} ثوانٍ`:`${seconds} ثانية`}</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1">
            <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground"><Repeat2 className="h-4 w-4 shrink-0 text-primary"/> تكرار الكلمة تلقائيًا</span>
            <select aria-label="عدد مرات التكرار التلقائي للكلمة" value={normalizeAutoRepeatCount(prefs.autoWordRepeatCount)} onChange={e=>onChange({autoWordRepeatCount:normalizeAutoRepeatCount(Number(e.target.value))})} className="min-h-[44px] max-w-[55%] rounded-lg border border-border bg-background px-2 text-sm text-foreground">
              <option value={0}>حسب طريقة القراءة</option>
              {REPEAT_COUNTS.map(n=><option key={n} value={n}>{n===1?'بدون تكرار':n===2?'مرتان':n<=10?`${n} مرات`:`${n} مرة`}</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1">
            <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground"><Timer className="h-4 w-4 shrink-0 text-primary"/> الفاصل بين تكرارات الكلمة</span>
            <select aria-label="الفاصل بين تكرارات الكلمة" value={normalizeWordRepeatGap(prefs.wordRepeatGapSeconds)} onChange={e=>onChange({wordRepeatGapSeconds:normalizeWordRepeatGap(Number(e.target.value))})} className="min-h-[44px] max-w-[55%] rounded-lg border border-border bg-background px-2 text-sm text-foreground">
              {WORD_REPEAT_GAP_SECONDS.map(n=><option key={n} value={n}>{n===0?'بدون فاصل':n===0.5?'نصف ثانية':n===1?'ثانية واحدة':n===1.5?'ثانية ونصف':n===2?'ثانيتان':`${n} ثوانٍ`}</option>)}
            </select>
          </label>
          <p className="text-[10px] text-muted-foreground">الفاصل بين النطق والإعادة، في التكرار التلقائي واليدوي للكلمة. وقفة المعنى مستقلة.</p>
          <p className={`text-xs ${status==='holding'?'text-primary font-bold':'text-muted-foreground'}`} role="status" data-ghareeb-timed-status={status} data-repeat-gap={repeatGapActive?"true":undefined}>
            {status==='holding'&&(recalling?`تذكّر المعنى (${holdSeconds} ث) · سيظهر تلقائيًا.`:`وقفة لقراءة المعنى (${holdSeconds} ث) · متابعة تلقائية.`)}

            {status==='holding'?'':loading ? (repeatGapActive?'وقفة بين تكرارات الكلمة…':'جارٍ تجهيز التلاوة...') : running ? 'تظهر المعاني مع نطق الكلمات' : status === 'paused' ? 'التلاوة متوقفة مؤقتًا' : status === 'complete' ? 'انتهت تلاوة الصفحة' : 'اضغط تشغيل لتظهر المعاني مع التلاوة.'}
            {activeRef && ` · الآية ${activeRef.ayah}`}
          </p>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {unmatched > 0 && <p className="text-xs text-muted-foreground">لم يظهر معنى {unmatched} من الكلمات لأن توقيتها غير مؤكد.</p>}
          <p className="text-[10px] text-muted-foreground">التلاوة من التسجيل المطابق، وقد تحتاج إلى الإنترنت. <a className="underline" href="https://github.com/cpfair/quran-align" target="_blank" rel="noreferrer">توقيت الكلمات: Collin Fair · CC BY 4.0</a></p>
        </div>}
      </div>
    </section>
  );
}
