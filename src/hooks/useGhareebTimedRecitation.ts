import { useCallback, useEffect, useRef, useState } from 'react';
import type { GhareebWord, QuranPage } from '@/types/quran';
import { getPageAyahRefs, type AyahRef } from '@/utils/pageAyahRefs';
import { tokenizeReviewPage, pageReferencesMatch } from '@/utils/reviewPageTokens';
import { ayahKey, buildMeaningWindows, meaningIndexAt, parseTanzilAyahWords, buildMeaningPausePoints, advanceMeaningPause, normalizeMeaningPauseSeconds, type TimingMap } from '@/utils/ghareebTimedMeaning';
import { getData } from '@/services/dataSource';
import { resolvePlayableUrl, stopAudio, TIMED_GHAREEB_RECITERS } from '@/services/quranAudio';

export type TimedStatus = 'idle' | 'loading' | 'playing' | 'holding' | 'paused' | 'complete' | 'error';
let tanzilPromise: Promise<Map<string,string[]>> | null = null;
const timingPromises = new Map<string, Promise<TimingMap>>();
function loadVerseWords() {
  if (!tanzilPromise) tanzilPromise = getData('quran-tanzil').then(parseTanzilAyahWords).catch(err => { tanzilPromise=null; throw err; });
  return tanzilPromise;
}
function loadTimings(reciterId: string) {
  const rec = TIMED_GHAREEB_RECITERS.find(r => r.id===reciterId);
  if (!rec?.path) return Promise.reject(new Error('لا توجد توقيتات لهذا التسجيل'));
  if (!timingPromises.has(reciterId)) {
    timingPromises.set(reciterId, fetch(`/data/ghareeb-word-timings/${rec.path}.json`).then(r => {
      if (!r.ok) throw new Error('لم تُحمَّل بيانات توقيت الكلمات');
      return r.json() as Promise<TimingMap>;
    }).catch(e => { timingPromises.delete(reciterId); throw e; }));
  }
  return timingPromises.get(reciterId)!;
}
interface Props {
  enabled: boolean;
  page: QuranPage | undefined;
  words: GhareebWord[];
  reciterId: string;
  rate: number;
  meaningPauseSeconds: number;
  onMeaning: (index: number) => void;
  onPageComplete: () => void;
}

/** Separate, cancellable playback driven by HTMLAudioElement.currentTime.
 * No timers extrapolate word positions while the recording buffers/pauses.
 * An individual session owns the audio element and its object URL. */
export function useGhareebTimedRecitation(props: Props) {
  const [status,setStatus] = useState<TimedStatus>('idle');
  const [error,setError] = useState('');
  const [activeRef,setActiveRef] = useState<AyahRef|null>(null);
  const [activeIndex,setActiveIndex] = useState(-1);
  const [unmatched,setUnmatched] = useState(0);
  const [holdSeconds,setHoldSeconds]=useState(0);
  const holdRef=useRef<{resume:()=>void;cancel:()=>void}|null>(null);
  const audioRef=useRef<HTMLAudioElement|null>(null);
  const runRef=useRef<AbortController|null>(null);
  const latest=useRef(props);
  latest.current=props;
  const currentIndexRef=useRef(-1);
  const setMeaning=useCallback((index:number)=>{
    if(currentIndexRef.current===index) return;
    currentIndexRef.current=index; setActiveIndex(index);
    latest.current.onMeaning(index);
  },[]);
  const cancel=useCallback(()=>{
    runRef.current?.abort();
    runRef.current=null;
    holdRef.current?.cancel();holdRef.current=null;setHoldSeconds(0);
    const audio=audioRef.current;
    if(audio){audio.pause();audio.removeAttribute('src');audio.load();}
    setMeaning(-1); setActiveRef(null);
  },[setMeaning]);
  const stop=useCallback(()=>{cancel();setStatus('idle');setError('');setUnmatched(0);},[cancel]);
  const wordSignature = props.words.map(w => [w.uniqueKey, w.wordText, w.surahNumber, w.verseNumber].join(':')).join('|');
  // Cancel on page/reciter change and whenever an overlay disables the mode.
  useEffect(()=>{stop(); return ()=>cancel();},[props.page?.pageNumber,props.reciterId,props.enabled,wordSignature,stop,cancel]);
  // Load local timing data on mode selection, without starting audio or requesting permission.
  useEffect(()=>{
    if(props.enabled) void Promise.all([loadTimings(props.reciterId),loadVerseWords()]).catch(()=>{});
  },[props.enabled,props.reciterId]);
  useEffect(()=>{if(audioRef.current) audioRef.current.playbackRate=props.rate;},[props.rate]);
  const start=useCallback(async()=>{
    const snapshot=latest.current;
    if(!snapshot.enabled || !snapshot.page) return;
    cancel(); stopAudio();
    const controller=new AbortController(); runRef.current=controller;
    const signal=controller.signal;
    const isCurrent=()=>!signal.aborted&&runRef.current===controller;
    setStatus('loading');setError('');setUnmatched(0);
    const audio=audioRef.current ?? new Audio(); audioRef.current=audio;
    audio.preload='auto';
    let objectUrl:string|null=null;
    try{
      const [refs, timingMap, verseText]=await Promise.all([getPageAyahRefs(snapshot.page.pageNumber),loadTimings(snapshot.reciterId),loadVerseWords()]);
      if(!isCurrent()) return;
      const parsed=tokenizeReviewPage(snapshot.page.text,snapshot.page.pageNumber);
      if(!pageReferencesMatch(parsed.verseNumbers,refs)) throw new Error('تعذّر التحقق من حدود آيات هذه الصفحة؛ اختر صفحة أخرى أو أعد تحميل بيانات المصحف.');
      if(!refs.length) throw new Error('لا توجد آيات قابلة للتلاوة في هذه الصفحة.');
      // Snapshot exactly the indices PageView is using, not dictionary order.
      const displayed=snapshot.words.map((w,index)=>({w,index})).filter(({w})=>w.pageNumber===snapshot.page!.pageNumber);
      const words=snapshot.words.map(w=>w.pageNumber===snapshot.page!.pageNumber?w:{...w,surahNumber:-1});
      for(const ref of refs){
        if(!isCurrent())return;
        setMeaning(-1);setActiveRef(ref);setStatus('loading');
        const key=ayahKey(ref);
        const windows=buildMeaningWindows(ref,verseText.get(key)??[],timingMap[key]??[],words);
        const candidates=displayed.filter(({w})=>w.surahNumber===ref.surah&&w.verseNumber===ref.ayah);
        const mapped=new Set(windows.map(w=>w.index));
        const missing=candidates.filter(({index})=>!mapped.has(index)).length;
        if(missing) setUnmatched(n=>n+missing);
        const resolved=await resolvePlayableUrl(snapshot.reciterId,ref);
        if(!resolved) throw new Error('ملف التلاوة غير متاح لهذا التسجيل.');
        objectUrl=resolved.url.startsWith('blob:')?resolved.url:null;
        if(!isCurrent()){if(objectUrl)URL.revokeObjectURL(objectUrl);return;}
        audio.src=resolved.url;audio.playbackRate=latest.current.rate;
        // Listeners are attached before play to catch very short files and errors.
        await new Promise<void>((resolve,reject)=>{
          let frame=0,done=false,cursor=0;
          const points=buildMeaningPausePoints(windows);
          let ownedHold: typeof holdRef.current=null;
          const finish=(err?:Error)=>{
            if(done)return;done=true;cancelAnimationFrame(frame);
            ownedHold?.cancel();
            audio.removeEventListener('ended',onEnd);audio.removeEventListener('error',onError);
            signal.removeEventListener('abort',onAbort);
            if(err)reject(err);else resolve();
          };
          const sample=()=>{
            if(!isCurrent()||done||ownedHold)return;
            if(!audio.paused && !audio.ended){
              if(tryHold())return;
              setMeaning(meaningIndexAt(windows,audio.currentTime*1000));
            }
            frame=requestAnimationFrame(sample);
          };
          const beginHold=(index:number,seconds:number)=>{
            if(done||!isCurrent()||ownedHold)return;
            cancelAnimationFrame(frame);
            // Hold the exact visible meaning after the word/phrase has finished.
            audio.pause();setMeaning(index);setHoldSeconds(seconds);setStatus('holding');
            let timer:ReturnType<typeof setTimeout>|undefined;
            const hold={
              cancel:()=>{
                if(timer!==undefined)clearTimeout(timer);
                if(ownedHold===hold)ownedHold=null;
                if(holdRef.current===hold){holdRef.current=null;setHoldSeconds(0);}
              },
              resume:()=>{
                if(ownedHold!==hold||holdRef.current!==hold)return;
                hold.cancel();
                if(!isCurrent()||done)return;
                // The last timed word may end at the end of its ayah.
                // Do not replay that ayah just to continue to the following one.
                if(audio.ended){finish();return;}
                audio.play().then(()=>{
                  if(!isCurrent()||done)return;
                  setStatus('playing');sample();
                }).catch(()=>finish(new Error('تعذر متابعة التلاوة بعد الوقفة. أعد تشغيلها.')));
              },
            };
            ownedHold=hold;holdRef.current=hold;
            timer=setTimeout(hold.resume,seconds*1000);
          };
          const tryHold=()=>{
            const seconds=normalizeMeaningPauseSeconds(latest.current.meaningPauseSeconds);
            const result=advanceMeaningPause(points,cursor,audio.currentTime*1000,seconds);
            cursor=result.cursor;
            if(!result.point)return false;
            // A render frame can cross a word boundary by a few milliseconds.
            // Resume from the verified boundary rather than skip the next syllable.
            if(!audio.ended && audio.currentTime*1000>result.point.endMs+25){
              try{audio.currentTime=result.point.endMs/1000;}catch{/* non-seekable stream */}
            }
            beginHold(result.point.index,seconds);return true;
          };
          const onEnd=()=>{
            if(!isCurrent()||done||ownedHold)return;
            if(!tryHold())finish();
          };
          const onError=()=>finish(new Error('تعذر تشغيل التلاوة. تحقق من اتصال الإنترنت أو نزّل التسجيل المطابق من إدارة الصوت.'));
          const onAbort=()=>finish();
          signal.addEventListener('abort',onAbort,{once:true});
          audio.addEventListener('ended',onEnd,{once:true}); audio.addEventListener('error',onError,{once:true});
          audio.play().then(()=>{if(!isCurrent()||done)return;setStatus('playing');sample();}).catch(()=>finish(new Error('تعذر بدء التلاوة. اضغط تشغيل مرة أخرى وتحقق من الاتصال.')));
        });
        if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}
      }
      if(isCurrent()){
        setMeaning(-1);setActiveRef(null);setStatus('complete'); runRef.current=null;
        latest.current.onPageComplete();
      }
    }catch(e){
      if(isCurrent()){setMeaning(-1);setActiveRef(null);setStatus('error');setError(e instanceof Error?e.message:'تعذر تشغيل التلاوة');runRef.current=null;audio.pause();}
    }finally{if(objectUrl)URL.revokeObjectURL(objectUrl);}
  },[cancel,setMeaning]);
  const pause=useCallback(()=>{
    const audio=audioRef.current;if(!audio||!runRef.current||audio.paused)return;
    audio.pause();setStatus('paused');
  },[]);
  const resume=useCallback(async()=>{
    if(holdRef.current){holdRef.current.resume();return;}
    const audio=audioRef.current,run=runRef.current;
    if(!audio||!run)return;
    try{await audio.play();if(runRef.current===run&&!run.signal.aborted)setStatus('playing');}
    catch{if(runRef.current===run){setError('تعذر متابعة التلاوة');setStatus('paused');}}
  },[]);
  return {status,error,activeRef,activeIndex,unmatched,holdSeconds,start,pause,resume,stop};
}
