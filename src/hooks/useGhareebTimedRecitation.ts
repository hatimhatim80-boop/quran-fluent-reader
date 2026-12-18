import { useCallback, useEffect, useRef, useState } from 'react';
import type { GhareebWord, QuranPage } from '@/types/quran';
import { getPageAyahRefs, type AyahRef } from '@/utils/pageAyahRefs';
import { tokenizeReviewPage, pageReferencesMatch } from '@/utils/reviewPageTokens';
import { ayahKey, buildMeaningWindows, meaningIndexAt, parseTanzilAyahWords, buildMeaningPausePoints, advanceMeaningPause, normalizeMeaningPauseSeconds, smartMeaningSeconds, normalizeMeaningOffset, readTimedCheckpoint, type TimedReadingCheckpoint, type GhareebStudyMode, type TimingMap } from '@/utils/ghareebTimedMeaning';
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
  smartPause:boolean;
  studyMode:GhareebStudyMode;
  meaningOffsetMs:number;
  needsReview:(index:number)=>boolean;
  onCheckpoint:(checkpoint:TimedReadingCheckpoint|null)=>void;
  checkpointScope:string;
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
  const [recalling,setRecalling]=useState(false);
  const replayRef=useRef<((kind:'word'|'ayah')=>boolean)|null>(null);
  const [canReplayWord,setCanReplayWord]=useState(false);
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
    holdRef.current?.cancel();holdRef.current=null;setHoldSeconds(0);setRecalling(false);replayRef.current=null;setCanReplayWord(false);
    const audio=audioRef.current;
    if(audio){audio.pause();audio.removeAttribute('src');audio.load();}
    setMeaning(-1); setActiveRef(null);
  },[setMeaning]);
  const stop=useCallback(()=>{cancel();setStatus('idle');setError('');setUnmatched(0);},[cancel]);
  const wordSignature = props.words.map(w => [w.uniqueKey, w.wordText, w.surahNumber, w.verseNumber].join(':')).join('|');
  // Cancel on page/reciter change and whenever an overlay disables the mode.
  useEffect(()=>{stop(); return ()=>cancel();},[props.page?.pageNumber,props.reciterId,props.enabled,props.checkpointScope,wordSignature,stop,cancel]);
  // Load local timing data on mode selection, without starting audio or requesting permission.
  useEffect(()=>{
    if(props.enabled) void Promise.all([loadTimings(props.reciterId),loadVerseWords()]).catch(()=>{});
  },[props.enabled,props.reciterId]);
  useEffect(()=>{if(audioRef.current) audioRef.current.playbackRate=props.rate;},[props.rate]);
  const start=useCallback(async(checkpoint?:TimedReadingCheckpoint|null)=>{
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
      const saved=readTimedCheckpoint(checkpoint,snapshot.page.pageNumber,snapshot.reciterId);
      const savedIndex=saved?refs.findIndex(ref=>ref.surah===saved.surah&&ref.ayah===saved.ayah):-1;
      const displayed=snapshot.words.map((w,index)=>({w,index})).filter(({w})=>w.pageNumber===snapshot.page!.pageNumber);
      const words=snapshot.words.map(w=>w.pageNumber===snapshot.page!.pageNumber?w:{...w,surahNumber:-1});
      for(const ref of refs.slice(Math.max(0,savedIndex))){
        if(!isCurrent())return;
        setMeaning(-1);setActiveRef(ref);setStatus('loading');
        const key=ayahKey(ref);
        let lastCheckpointMs=-1;
        const saveCheckpoint=(startMs:number)=>{if(lastCheckpointMs===startMs||!isCurrent())return;lastCheckpointMs=startMs;snapshot.onCheckpoint({page:snapshot.page!.pageNumber,reciterId:snapshot.reciterId,surah:ref.surah,ayah:ref.ayah,startMs});};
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
        const resumeMs=savedIndex>=0&&saved?.surah===ref.surah&&saved?.ayah===ref.ayah&&windows.some(w=>w.startMs===saved.startMs)?saved.startMs:0;
        if(resumeMs>0){try{audio.currentTime=resumeMs/1000;}catch{/* start at ayah boundary */}}
        saveCheckpoint(resumeMs);
        // Listeners are attached before play to catch very short files and errors.
        await new Promise<void>((resolve,reject)=>{
          let frame=0,done=false,cursor=0,lastMeaning=-1;
          let replay: ((kind:'word'|'ayah')=>boolean)|null=null;
          const points=buildMeaningPausePoints(windows);
          const repeated=new Set<number>();
          while(cursor<points.length&&points[cursor].endMs<=resumeMs)cursor++;
          let ownedHold: typeof holdRef.current=null;
          const finish=(err?:Error)=>{
            if(done)return;done=true;cancelAnimationFrame(frame);
            ownedHold?.cancel();
            if(replayRef.current===replay){replayRef.current=null;setCanReplayWord(false);}
            audio.removeEventListener('ended',onEnd);audio.removeEventListener('error',onError);
            signal.removeEventListener('abort',onAbort);
            if(err)reject(err);else resolve();
          };
          const sample=()=>{
            if(!isCurrent()||done||ownedHold)return;
            if(!audio.paused && !audio.ended){
              if(tryHold())return;
              const actual=meaningIndexAt(windows,audio.currentTime*1000,0);
              if(actual>=0&&actual!==lastMeaning){
                lastMeaning=actual;setCanReplayWord(true);
                const start=windows.find(w=>w.index===actual)?.startMs;
                if(start!==undefined)saveCheckpoint(start);
              }
              const shifted=meaningIndexAt(windows,audio.currentTime*1000-normalizeMeaningOffset(latest.current.meaningOffsetMs));
              setRecalling(latest.current.studyMode==='recall');
              setMeaning(shifted);
            }
            frame=requestAnimationFrame(sample);
          };
          const beginHold=(index:number,seconds:number,quiz=false)=>{
            if(done||!isCurrent()||ownedHold)return;
            cancelAnimationFrame(frame);
            // Hold the exact visible meaning after the word/phrase has finished.
            audio.pause();setMeaning(index);setStatus('holding');setCanReplayWord(true);lastMeaning=index;
            const first=windows.find(w=>w.index===index);
            if(first)saveCheckpoint(first.startMs);
            let timer:ReturnType<typeof setTimeout>|undefined;
            let ticker:ReturnType<typeof setInterval>|undefined;
            let recallPhase=quiz;
            setRecalling(recallPhase);
            const hold={
              cancel:()=>{
                if(timer!==undefined)clearTimeout(timer);
                if(ticker!==undefined)clearInterval(ticker);
                if(ownedHold===hold)ownedHold=null;
                if(holdRef.current===hold){holdRef.current=null;setHoldSeconds(0);}
              },
              resume:()=>{
                if(ownedHold!==hold||holdRef.current!==hold)return;
                if(recallPhase && isCurrent() && !done){
                  recallPhase=false;setRecalling(false);schedule(seconds);return;
                }
                hold.cancel();setRecalling(false);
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
            const schedule=(duration:number)=>{
              if(timer!==undefined)clearTimeout(timer);
              if(ticker!==undefined)clearInterval(ticker);
              const end=Date.now()+duration*1000;
              setHoldSeconds(duration);
              ticker=setInterval(()=>setHoldSeconds(Math.max(0,Math.ceil((end-Date.now())/1000))),200);
              timer=setTimeout(hold.resume,duration*1000);
            };
            ownedHold=hold;holdRef.current=hold;
            schedule(quiz?Math.max(3,Math.min(10,seconds)):seconds);
          };
          const tryHold=()=>{
            const config=latest.current;
            const base=normalizeMeaningPauseSeconds(config.meaningPauseSeconds);
            const enabled=base>0||config.smartPause||config.studyMode!=='listen';
            const result=advanceMeaningPause(points,cursor,audio.currentTime*1000,enabled?1:0);
            cursor=result.cursor;
            if(!result.point)return false;
            if(config.studyMode==='review'&&!config.needsReview(result.point.index))return false;
            if(config.studyMode==='memorize'&&!repeated.has(result.point.index)){
              const beginning=windows.find(w=>w.index===result.point!.index)?.startMs;
              if(beginning!==undefined&&beginning<result.point.endMs){
                repeated.add(result.point.index);
                cancelAnimationFrame(frame);
                try{
                  audio.pause();audio.currentTime=beginning/1000;
                  cursor=Math.max(0,result.cursor-1);lastMeaning=-1;saveCheckpoint(beginning);
                  audio.play().then(()=>{if(isCurrent()&&!done){setStatus('playing');sample();}}).catch(()=>finish(new Error('تعذر تكرار الكلمة')));
                  return true;
                }catch{/* keep the regular meaning pause if seeking is unavailable */}
              }
            }
            const minimum=base||3;
            const seconds=config.smartPause?smartMeaningSeconds(snapshot.words[result.point.index]?.meaning||'',minimum):minimum;
            // A render frame can cross a word boundary by a few milliseconds.
            // Resume from the verified boundary rather than skip the next syllable.
            if(!audio.ended && audio.currentTime*1000>result.point.endMs+25){
              try{audio.currentTime=result.point.endMs/1000;}catch{/* non-seekable stream */}
            }
            beginHold(result.point.index,seconds,config.studyMode==='recall');return true;
          };
          const onEnd=()=>{
            if(!isCurrent()||done||ownedHold)return;
            if(!tryHold())finish();
          };
          replay=(kind)=>{
            if(!isCurrent()||done)return false;
            const wordStart=kind==='word'?windows.find(w=>w.index===lastMeaning)?.startMs:0;
            if(wordStart===undefined)return false;
            cancelAnimationFrame(frame);ownedHold?.cancel();setRecalling(false);
            try{audio.pause();audio.currentTime=wordStart/1000;}catch{return false;}
            cursor=points.findIndex(p=>p.endMs>wordStart);if(cursor<0)cursor=points.length;
            lastMeaning=-1;saveCheckpoint(wordStart);
            audio.play().then(()=>{if(isCurrent()&&!done){setStatus('playing');sample();}}).catch(()=>finish(new Error('تعذر إعادة التلاوة')));
            return true;
          };
          replayRef.current=replay;
          const onError=()=>finish(new Error('تعذر تشغيل التلاوة. تحقق من اتصال الإنترنت أو نزّل التسجيل المطابق من إدارة الصوت.'));
          const onAbort=()=>finish();
          signal.addEventListener('abort',onAbort,{once:true});
          audio.addEventListener('ended',onEnd); audio.addEventListener('error',onError,{once:true});
          audio.play().then(()=>{if(!isCurrent()||done)return;setStatus('playing');sample();}).catch(()=>finish(new Error('تعذر بدء التلاوة. اضغط تشغيل مرة أخرى وتحقق من الاتصال.')));
        });
        if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}
      }
      if(isCurrent()){
        setMeaning(-1);setActiveRef(null);setStatus('complete'); runRef.current=null;snapshot.onCheckpoint(null);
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
  const repeat=useCallback((kind:'word'|'ayah')=>replayRef.current?.(kind)??false,[]);
  return {status,error,activeRef,activeIndex,unmatched,holdSeconds,recalling,canReplayWord,repeat,start,pause,resume,stop};
}
