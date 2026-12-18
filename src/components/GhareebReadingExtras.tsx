import { useMemo,useState } from 'react';
import { toast } from 'sonner';
import { BookmarkPlus, BarChart3, Download, Upload } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { useSessionsStore } from '@/stores/sessionsStore';
import { useSRSStore } from '@/stores/srsStore';
import { useReviewSessionStore } from '@/stores/reviewSessionStore';
import { getPageMetadata } from '@/utils/juzHizbInfo';
import { backupStorageKeys,mergeMissing,readGhareebBackup,type GhareebBackup } from '@/utils/ghareebBackup';
import { QuranAudioManager } from './QuranAudioManager';
import type { GhareebWord } from '@/types/quran';

type Props={page:number;bounds:{start:number;end:number};sessionId?:string|null;word?:GhareebWord;allWords:GhareebWord[];reciterId:string;onReciterChange:(id:string)=>void};
const button='min-h-[44px] rounded-lg bg-muted flex items-center justify-center gap-1 text-xs px-2 disabled:opacity-40';
export function GhareebReadingExtras({page,bounds,sessionId,word,allWords,reciterId,onReciterChange}:Props){
  const [audioOpen,setAudioOpen]=useState(false);
  const [scopeAll,setScopeAll]=useState(false);
  const [statOpen,setStatOpen]=useState(false);
  const [statScope,setStatScope]=useState<'page'|'surah'|'juz'>('page');
  const [backupBusy,setBackupBusy]=useState(false);
  const cards=useSRSStore(s=>s.cards);
  const scopePages=useMemo(()=>scopeAll&&sessionId?Array.from({length:bounds.end-bounds.start+1},(_,i)=>bounds.start+i):[page],[scopeAll,sessionId,bounds.start,bounds.end,page]);
  const stats=useMemo(()=>{
    if(!statOpen)return {total:0,mastered:0,learning:0,due:0};
    const meta=getPageMetadata(page);
    const surah=word?.surahName||allWords.find(w=>w.pageNumber===page)?.surahName||meta.surahName;
    const keys=new Set(allWords.filter(w=>statScope==='page'?w.pageNumber===page:statScope==='surah'?w.surahName===surah:getPageMetadata(w.pageNumber).juzNumber===meta.juzNumber).map(w=>w.uniqueKey));
    const active=cards.filter(c=>c.type==='ghareeb'&&!c.archived&&keys.has(c.contentKey));
    return {total:keys.size,mastered:active.filter(c=>c.repetitions>=3&&c.interval>=7).length,learning:active.length,due:active.filter(c=>!c.flagged&&c.nextReview<=Date.now()).length};
  },[statOpen,statScope,page,word?.surahName,allWords,cards]);
  const ready=()=>useSessionsStore.persist.hasHydrated()&&useSRSStore.persist.hasHydrated()&&useReviewSessionStore.persist.hasHydrated();
  const addWord=()=>{
    if(!word||!ready()){toast.info('اختر كلمة وانتظر اكتمال تحميل البيانات');return;}
    const store=useSRSStore.getState();
    const existing=store.cards.find(c=>c.type==='ghareeb'&&c.contentKey===word.uniqueKey);
    if(existing){if(existing.archived)store.unarchiveCard(existing.id);toast.info('الكلمة موجودة في المراجعة الذكية');return;}
    store.addCard({id:'ghareeb_'+word.uniqueKey,type:'ghareeb',page:word.pageNumber,contentKey:word.uniqueKey,label:word.wordText+' — '+word.meaning,meta:{wordText:word.wordText,meaning:word.meaning,surahName:word.surahName,surahNumber:word.surahNumber,verseNumber:word.verseNumber}});
    toast.success('أضيفت الكلمة للمراجعة الذكية');
  };
  const exportBackup=async()=>{
    if(!ready()){toast.info('انتظر اكتمال تحميل الجلسات');return;}
    setBackupBusy(true);
    try{
      const all=useSessionsStore.getState();
      const sessions=all.sessions.filter(s=>['ghareeb','ghareeb-read','ghareeb-review','ghareeb-meaning-quiz'].includes(s.type));
      const groupIds=new Set(sessions.map(s=>s.groupId));
      const state=useSRSStore.getState(),selected=state.cards.filter(c=>c.type==='ghareeb'),ids=new Set(selected.map(c=>c.id));
      const progress:Record<string,string>={};
      for(const key of backupStorageKeys(sessions.map(s=>s.id))){const value=localStorage.getItem(key);if(value!==null)progress[key]=value;}
      const data:GhareebBackup={format:'qfr-ghareeb-v1',createdAt:new Date().toISOString(),sessions,groups:all.groups.filter(g=>groupIds.has(g.id)),reviews:useReviewSessionStore.getState().sessions.filter(s=>s.portal==='ghareeb'),cards:selected,reviewLogs:state.reviewLogs.filter(l=>ids.has(l.cardId)),progress};
      const json=JSON.stringify(data);
      const filename='ghareeb-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
      if(Capacitor.isNativePlatform()){
        const result=await Filesystem.writeFile({path:filename,data:json,directory:Directory.Documents,encoding:Encoding.UTF8});
        toast.success('حُفظت النسخة في المستندات: '+filename,{duration:10000});
      }else{
        const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);toast.success('تم تجهيز النسخة للتحميل');
      }
    }catch{toast.error('تعذر حفظ النسخة الاحتياطية');}finally{setBackupBusy(false);}
  };
  const importBackup=()=>{
    if(!ready()){toast.info('انتظر اكتمال تحميل الجلسات');return;}
    const input=document.createElement('input');input.type='file';input.accept='.json,application/json';
    input.onchange=async()=>{
      const file=input.files?.[0];if(!file)return;setBackupBusy(true);
      try{
        if(file.size>40_000_000)throw Error('حجم النسخة كبير جدًا');
        const data=readGhareebBackup(await file.text());
        if(!window.confirm('استيراد جلسات وبطاقات الغريب دون استبدال الموجود؟'))return;
        const s=useSessionsStore.getState(),r=useReviewSessionStore.getState();
        const incomingNew=new Set(data.sessions.filter(x=>!s.sessions.some(y=>y.id===x.id)).map(x=>x.id));
        if(!useSRSStore.getState().importData(JSON.stringify({cards:data.cards,reviewLogs:data.reviewLogs})))throw Error('تعذر استيراد البطاقات');
        useSessionsStore.setState({sessions:mergeMissing(s.sessions,data.sessions),groups:mergeMissing(s.groups,data.groups)});
        useReviewSessionStore.setState({sessions:mergeMissing(r.sessions,data.reviews)});
        const keys=new Set(backupStorageKeys([...incomingNew]));
        for(const [key,value] of Object.entries(data.progress))if(keys.has(key)&&localStorage.getItem(key)===null)localStorage.setItem(key,value);
        toast.success('تم دمج بيانات الغريب دون حذف الموجود. أعد فتح الجلسة لرؤية التقدم المستورد.',{duration:6500});
      }catch(e){toast.error(e instanceof Error?e.message:'تعذر الاستيراد');}finally{setBackupBusy(false);}
    };input.click();
  };
  return <div className="space-y-2 font-arabic">
    <button className={button+' w-full'} disabled={!word} onClick={addWord}><BookmarkPlus className="h-4 w-4"/>إضافة الكلمة الحالية للمراجعة الذكية</button>
    <details className="rounded-lg border border-border px-2" onToggle={e=>setStatOpen(e.currentTarget.open)}>
      <summary className="min-h-[44px] flex items-center gap-2 cursor-pointer text-sm"><BarChart3 className="h-4 w-4"/>إحصاءات الإتقان</summary>
      {statOpen&&<div className="pb-2 space-y-2">
        <select aria-label="نطاق إحصاءات الإتقان" value={statScope} onChange={e=>setStatScope(e.target.value as typeof statScope)} className="min-h-[44px] w-full rounded-lg border border-border bg-background px-2 text-sm"><option value="page">الصفحة الحالية</option><option value="surah">السورة الحالية</option><option value="juz">الجزء الحالي</option></select>
        <div className="grid grid-cols-2 gap-2 text-center text-xs">
          {[[stats.total,'كلمات الغريب'],[stats.mastered,'متقنة'],[Math.max(0,stats.learning-stats.mastered),'قيد التعلم'],[stats.due,'مستحقة للمراجعة']].map(([v,label])=><div key={label} className="rounded-lg bg-muted p-2"><b className="block text-lg">{v}</b>{label}</div>)}
        </div><p className="text-[10px] text-muted-foreground">الإتقان التقديري: ثلاث مراجعات متتالية ناجحة ومدة مراجعة سبعة أيام فأكثر.</p>
      </div>}
    </details>
    <details className="rounded-lg border border-border px-2" onToggle={e=>setAudioOpen(e.currentTarget.open)}>
      <summary className="min-h-[44px] flex items-center gap-2 cursor-pointer text-sm"><Download className="h-4 w-4"/>تنزيل التلاوة دون إنترنت</summary>
      {audioOpen&&<div className="pb-2 space-y-2">{sessionId&&<label className="flex items-center justify-between gap-2 min-h-[44px] text-xs">تنزيل نطاق الجلسة ({bounds.end-bounds.start+1} صفحة)<input type="checkbox" checked={scopeAll} onChange={e=>setScopeAll(e.target.checked)}/></label>}
        <QuranAudioManager timedOnly pages={scopePages} reciterId={reciterId} onReciterChange={onReciterChange}/>
      </div>}
    </details>
    <details className="rounded-lg border border-border px-2">
      <summary className="min-h-[44px] flex items-center gap-2 cursor-pointer text-sm">نسخة احتياطية للغريب</summary>
      <p className="text-xs text-muted-foreground mb-2">الجلسات وإعداداتها، البطاقات والسجلات ومواضع القراءة. لا تشمل ملفات التلاوة.</p>
      <div className="grid grid-cols-2 gap-2 pb-2"><button disabled={backupBusy} onClick={exportBackup} className={button}><Download className="h-4 w-4"/>تصدير</button><button disabled={backupBusy} onClick={importBackup} className={button}><Upload className="h-4 w-4"/>استيراد ودمج</button></div>
    </details>
  </div>;
}
