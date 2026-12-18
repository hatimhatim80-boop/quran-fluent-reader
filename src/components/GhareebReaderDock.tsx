import { ChevronLeft, ChevronRight, List, Play, Pause, Square, RotateCcw, Target, SlidersHorizontal, Loader2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {REPEAT_COUNTS,normalizeRepeatCount} from '@/utils/ghareebTimedMeaning';
import type {RepeatProgress} from '@/hooks/useGhareebTimedRecitation';

type Props = {
  wordRepeatCount?:number;ayahRepeatCount?:number;onWordRepeatCount?:(count:number)=>void;onAyahRepeatCount?:(count:number)=>void;repeatProgress?:RepeatProgress|null;
  seenCount?:number;showSeen?:boolean;canReplayWord?:boolean;canReplayAyah?:boolean;onRepeatWord?:()=>void;onRepeatAyah?:()=>void;
  page:number; minPage:number; maxPage:number; totalPages:number;
  playing:boolean; paused:boolean; loading:boolean; canPlay:boolean; canStop:boolean;
  holding?:boolean; holdSeconds?:number; recalling?:boolean;
  timed:boolean; wordsCount:number; wordIndex:number; dueCount:number;
  onPrev:()=>void;onNext:()=>void;onIndex:()=>void;onPlayPause:()=>void;onStop:()=>void;
  onReview:()=>void;onQuiz:()=>void;onTools:()=>void;
};
function DockButton({icon:Icon,label,description,primary,disabled,onClick,count,active}:{
  icon:LucideIcon;label:string;description?:string;primary?:boolean;disabled?:boolean;
  onClick:()=>void;count?:number;active?:boolean;
}){
  return <button type="button" title={description||label} aria-label={description||label} aria-pressed={active===undefined?undefined:active} disabled={disabled} onClick={onClick}
    className={`relative flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-center text-[11px] leading-tight font-semibold font-arabic transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40 disabled:cursor-not-allowed ${primary?'bg-primary text-primary-foreground shadow-sm':'bg-muted/35 text-foreground hover:bg-muted'}`}>
    <Icon className="h-[19px] w-[19px] shrink-0" aria-hidden="true"/>
    <span className="break-words">{label}</span>
    {!!count&&<span className="absolute top-0 left-0 flex min-w-5 h-5 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground text-[10px] px-1" aria-hidden="true">{count>99?'99+':count}</span>}
  </button>;
}
export function GhareebReaderDock(p:Props){
  const label=p.loading?'تحميل…':p.holding?(p.recalling?'إظهار المعنى':'تابع الآن'):p.playing?'توقف مؤقت':p.paused?'متابعة':'تشغيل';
  return <nav aria-label="أدوات قراءة الغريب" data-ghareeb-dock className="w-full max-w-2xl mx-auto font-arabic space-y-1.5" dir="rtl">
    <div className="grid grid-cols-[1fr_minmax(100px,1.3fr)_1fr] gap-1.5">
      <button type="button" title="الصفحة السابقة" aria-label="الصفحة السابقة" disabled={p.page<=p.minPage} onClick={p.onPrev} className="flex items-center justify-center gap-1 min-h-[44px] min-w-0 rounded-lg bg-muted/50 text-sm font-medium disabled:opacity-35">
        <ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true"/>السابقة
      </button>
      <button type="button" title="فهرس المصحف" aria-label="فهرس المصحف" onClick={p.onIndex} className="min-h-[44px] min-w-0 rounded-lg border border-border bg-background flex flex-col items-center justify-center py-1 gap-0.5 hover:border-primary/50">
        <span className="flex items-center justify-center gap-1 text-sm font-bold tabular-nums"><List className="h-3.5 w-3.5" aria-hidden="true"/><span>ص {p.page}</span><span className="font-normal text-xs text-muted-foreground">/ {p.totalPages}</span></span>
        <span className="text-[10px] text-muted-foreground">الفهرس والانتقال</span>
      </button>
      <button type="button" title="الصفحة التالية" aria-label="الصفحة التالية" disabled={p.page>=p.maxPage} onClick={p.onNext} className="flex items-center justify-center gap-1 min-h-[44px] min-w-0 rounded-lg bg-muted/50 text-sm font-medium disabled:opacity-35">
        التالية<ChevronLeft className="h-5 w-5 shrink-0" aria-hidden="true"/>
      </button>
    </div>
    <div className="grid grid-cols-5 gap-1.5">
      <DockButton icon={p.loading?Loader2:p.playing?Pause:Play} label={label} description={p.loading?'جارٍ تجهيز التلاوة':p.holding?(p.recalling?'إظهار المعنى':'متابعة التلاوة الآن'):p.playing?'إيقاف مؤقت':p.paused?'متابعة القراءة':p.timed?'تشغيل التلاوة':'تشغيل ظهور المعاني'} primary disabled={!p.canPlay||p.loading} onClick={p.onPlayPause}/>
      <DockButton icon={Square} label="إيقاف" description={p.timed?'إيقاف التلاوة':'إيقاف القراءة'} disabled={!p.canStop} onClick={p.onStop}/>
      <DockButton icon={RotateCcw} label="مراجعة" description={p.dueCount?`مراجعة الغريب، ${p.dueCount} بطاقات مستحقة`:'مراجعة الغريب'} count={p.dueCount} onClick={p.onReview}/>
      <DockButton icon={Target} label="تدريب المعنى" description="التدريب على المعنى" onClick={p.onQuiz}/>
      <DockButton icon={SlidersHorizontal} label="الأدوات" description="أدوات القراءة" onClick={p.onTools}/>
    </div>
    {p.timed&&<div className="grid grid-cols-2 gap-1.5" aria-label="عدد مرات الإعادة">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1 rounded-lg border border-border bg-background p-1">
        <button type="button" aria-label="إعادة الكلمة" disabled={!p.canReplayWord} onClick={p.onRepeatWord} className="min-h-[44px] min-w-0 rounded-md bg-muted/70 flex items-center justify-center gap-1 text-[11px] font-semibold disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/><span>إعادة الكلمة</span></button>
        <select aria-label="عدد مرات إعادة الكلمة" title="عدد مرات إعادة الكلمة" value={normalizeRepeatCount(p.wordRepeatCount)} onChange={e=>p.onWordRepeatCount?.(normalizeRepeatCount(Number(e.target.value)))} className="min-h-[44px] min-w-[44px] w-[48px] rounded-md border border-border bg-background px-1 text-xs font-bold">{REPEAT_COUNTS.map(n=><option value={n} key={n}>{n}×</option>)}</select>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1 rounded-lg border border-border bg-background p-1">
        <button type="button" aria-label="إعادة الآية" disabled={!p.canReplayAyah} onClick={p.onRepeatAyah} className="min-h-[44px] min-w-0 rounded-md bg-muted/70 flex items-center justify-center gap-1 text-[11px] font-semibold disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true"/><span>إعادة الآية</span></button>
        <select aria-label="عدد مرات إعادة الآية" title="عدد مرات إعادة الآية" value={normalizeRepeatCount(p.ayahRepeatCount)} onChange={e=>p.onAyahRepeatCount?.(normalizeRepeatCount(Number(e.target.value)))} className="min-h-[44px] min-w-[44px] w-[48px] rounded-md border border-border bg-background px-1 text-xs font-bold">{REPEAT_COUNTS.map(n=><option value={n} key={n}>{n}×</option>)}</select>
      </div>
      {p.repeatProgress&&<div className="col-span-2 text-center text-xs font-semibold text-primary" role="status" data-repeat-progress={p.repeatProgress.kind} data-repeat-current={p.repeatProgress.current} data-repeat-total={p.repeatProgress.total}>تكرار {p.repeatProgress.kind==='word'?'الكلمة':'الآية'} · {p.repeatProgress.current} / {p.repeatProgress.total}</div>}
    </div>}
    {p.showSeen&&p.wordsCount>0&&<div className="flex items-center gap-2 text-[10px] text-muted-foreground"><span className="shrink-0">ظهرت {Math.min(p.seenCount??0,p.wordsCount)} / {p.wordsCount}</span><div role="progressbar" aria-label="المعاني التي ظهرت" aria-valuenow={Math.min(p.seenCount??0,p.wordsCount)} aria-valuemin={0} aria-valuemax={p.wordsCount} className="flex-1 h-1.5 rounded-full overflow-hidden bg-muted"><div className="h-full rounded-full bg-emerald-600" style={{width:Math.min(100,(p.seenCount??0)/p.wordsCount*100)+'%'}}/></div></div>}
    <p className="text-[10px] text-center text-muted-foreground leading-none" data-ghareeb-progress>{p.holding?`وقفة المعنى · ${p.holdSeconds??0} ث`:p.timed?'التلاوة مع المعاني':p.wordIndex>=0&&p.wordsCount?`الكلمة ${Math.min(p.wordIndex+1,p.wordsCount)} من ${p.wordsCount}`:`${p.wordsCount} كلمة غريب في الصفحة`}</p>
  </nav>;
}
