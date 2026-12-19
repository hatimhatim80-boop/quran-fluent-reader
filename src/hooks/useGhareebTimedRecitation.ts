import { useCallback, useEffect, useRef, useState } from 'react';
import type { GhareebWord, QuranPage } from '@/types/quran';
import { getPageAyahRefs, type AyahRef } from '@/utils/pageAyahRefs';
import { tokenizeReviewPage, pageReferencesMatch } from '@/utils/reviewPageTokens';
import { ayahKey, buildMeaningWindows, meaningIndexAt, parseTanzilAyahWords, buildMeaningPausePoints, advanceTimedMeaningPause, automaticWordRenditions, findReplaySpanAtPoint, normalizeWordRepeatGap, waitWordRepeatGap, normalizeMeaningPauseSeconds, smartMeaningSeconds, normalizeMeaningOffset, readTimedCheckpoint, normalizeRepeatCount, findReplayWordSpan, type TimedReadingCheckpoint, type GhareebStudyMode, type TimingMap } from '@/utils/ghareebTimedMeaning';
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
  autoWordRepeatCount?:number;
  wordRepeatGapSeconds?:number;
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
// Android WebView may ignore a seek set before the recording metadata arrives.
// Never play an unverified offset: wait for metadata/seek completion, with abort and timeout.
function waitForMedia(audio:HTMLAudioElement,event:'loadedmetadata'|'seeked',signal:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new Error('تم إلغاء التلاوة'));return;}
    let timer:ReturnType<typeof setTimeout>;
    const clean=()=>{clearTimeout(timer);audio.removeEventListener(event,ok);audio.removeEventListener('error',fail);signal.removeEventListener('abort',abort);};
    const ok=()=>{clean();resolve();};
    const fail=()=>{clean();reject(new Error('تعذر الوصول إلى موضع التلاوة. حاول مجددًا أو نزّل التسجيل.'));};
    const abort=()=>{clean();reject(new Error('تم إلغاء التلاوة'));};
    audio.addEventListener(event,ok,{once:true});audio.addEventListener('error',fail,{once:true});
    signal.addEventListener('abort',abort,{once:true});timer=setTimeout(fail,12000);
  });
}
async function seekToVerifiedTime(audio:HTMLAudioElement,ms:number,signal:AbortSignal){
  if(signal.aborted)throw new Error('تم إلغاء التلاوة');
  if(ms===0&&audio.currentTime===0)return;
  if(audio.readyState<1)await waitForMedia(audio,'loadedmetadata',signal);
  if(signal.aborted)throw new Error('تم إلغاء التلاوة');
  audio.currentTime=ms/1000;
  if(audio.seeking)await waitForMedia(audio,'seeked',signal);
  if(signal.aborted||Math.abs(audio.currentTime-ms/1000)>0.18)throw new Error('تعذر تحديد موضع الكلمة بدقة، لم تبدأ إعادة التلاوة.');
}
type ReplaySelection={kind:'word'|'ayah';wordKey:string};
type ReplayRequest={kind:'word'|'ayah';count:number};
export type RepeatProgress={kind:'word'|'ayah';current:number;total:number};
export function useGhareebTimedRecitation(props: Props) {
  const [status,setStatus] = useState<TimedStatus>('idle');
  const [error,setError] = useState('');
  const [activeRef,setActiveRef] = useState<AyahRef|null>(null);
  const [activeIndex,setActiveIndex] = useState(-1);
  const [unmatched,setUnmatched] = useState(0);
  const [holdSeconds,setHoldSeconds]=useState(0);
  const [recalling,setRecalling]=useState(false);
  const [repeatGapActive,setRepeatGapActive]=useState(false);
  const [repeatProgress,setRepeatProgress]=useState<RepeatProgress|null>(null);
  const lastWordRef=useRef<TimedReadingCheckpoint|null>(null);
  const lastAyahRef=useRef<TimedReadingCheckpoint|null>(null);
  const [canReplayWord,setCanReplayWord]=useState(false);
  const [canReplayAyah,setCanReplayAyah]=useState(false);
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
    holdRef.current?.cancel();holdRef.current=null;setHoldSeconds(0);setRecalling(false);setRepeatGapActive(false);setRepeatProgress(null);
    const audio=audioRef.current;
    if(audio){audio.pause();audio.removeAttribute('src');audio.load();}
    setMeaning(-1); setActiveRef(null);
  },[setMeaning]);
  const stop=useCallback(()=>{cancel();setStatus('idle');setError('');setUnmatched(0);},[cancel]);
  const wordSignature = props.words.map(w => [w.uniqueKey, w.wordText, w.surahNumber, w.verseNumber].join(':')).join('|');
  // Cancel on page/reciter change and whenever an overlay disables the mode.
  useEffect(()=>{
    lastWordRef.current=null;lastAyahRef.current=null;setCanReplayWord(false);setCanReplayAyah(false);
    stop();return ()=>cancel();
  },[props.page?.pageNumber,props.reciterId,props.checkpointScope,wordSignature,stop,cancel]);
  useEffect(()=>{if(!props.enabled)stop();},[props.enabled,stop]);
  // Load local timing data on mode selection, without starting audio or requesting permission.
  useEffect(()=>{
    if(props.enabled) void Promise.all([loadTimings(props.reciterId),loadVerseWords()]).catch(()=>{});
  },[props.enabled,props.reciterId]);
  useEffect(()=>{if(audioRef.current) audioRef.current.playbackRate=props.rate;},[props.rate]);
  const start=useCallback(async(checkpoint?:TimedReadingCheckpoint|null,selection?:ReplaySelection,request?:ReplayRequest)=>{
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
      let saved=readTimedCheckpoint(checkpoint,snapshot.page.pageNumber,snapshot.reciterId);
      if(selection){
        const idx=snapshot.words.findIndex(w=>w.uniqueKey===selection.wordKey&&w.pageNumber===snapshot.page!.pageNumber);
        const chosen=snapshot.words[idx];
        if(!chosen)throw new Error('اختر كلمة من الصفحة الحالية.');
        const ref=refs.find(r=>r.surah===chosen.surahNumber&&r.ayah===chosen.verseNumber);
        if(!ref)throw new Error('تعذر التحقق من آية الكلمة المختارة.');
        const windows=buildMeaningWindows(ref,verseText.get(ayahKey(ref))??[],timingMap[ayahKey(ref)]??[],snapshot.words);
        const first=windows.find(w=>w.index===idx);
        if(selection.kind==='word'&&!first)throw new Error('لا يوجد توقيت موثوق للكلمة المختارة. يمكنك إعادة الآية كاملة.');
        saved={page:snapshot.page.pageNumber,reciterId:snapshot.reciterId,surah:ref.surah,ayah:ref.ayah,startMs:selection.kind==='word'?first!.startMs:0};
      }
      const savedIndex=saved?refs.findIndex(ref=>ref.surah===saved.surah&&ref.ayah===saved.ayah):-1;
      if(request&&savedIndex<0)throw new Error('موضع الإعادة لم يعد متاحًا في الصفحة الحالية.');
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
        // Apply the repeat only to the explicitly selected verse/word, never to subsequent verses.
        const manual=request&&saved?.surah===ref.surah&&saved?.ayah===ref.ayah?request:null;
        const wordSpan=manual?.kind==='word'?findReplayWordSpan(windows,saved!.startMs):null;
        if(manual?.kind==='word'&&!wordSpan)throw new Error('لا تتوفر حدود زمنية موثوقة لإعادة هذه الكلمة.');
        if(resumeMs>0)await seekToVerifiedTime(audio,resumeMs,signal);
        if(!isCurrent())return;
        const targetBase={page:snapshot.page!.pageNumber,reciterId:snapshot.reciterId,surah:ref.surah,ayah:ref.ayah};
        const rememberWord=(index:number)=>{
          const start=windows.find(w=>w.index===index)?.startMs;
          if(start===undefined)return;
          lastWordRef.current={...targetBase,startMs:start};setCanReplayWord(true);saveCheckpoint(start);
        };
        const rememberAyah=()=>{lastAyahRef.current={...targetBase,startMs:0};setCanReplayAyah(true);};
        saveCheckpoint(resumeMs);
        // Listeners are attached before play to catch very short files and errors.
        await new Promise<void>((resolve,reject)=>{
          let frame=0,done=false,cursor=0,lastMeaning=-1;
          const points=buildMeaningPausePoints(windows);
          const verseLength=verseText.get(key)?.length ?? 0;
          const finalWordEnd=Math.max(-1,...(timingMap[key]??[]).filter(row=>row[1]===verseLength).map(row=>row[3]));
          const isFinalBoundary=(ms:number)=>finalWordEnd>=0&&ms===finalWordEnd;
          const autoRenditions=new Map<number,number>();
          let autoProgressPoint:number|null=null;
          const total=manual?normalizeRepeatCount(manual.count):1;
          let rendition=1,loopRestarting=false,loopComplete=!manual;
          if(manual)setRepeatProgress({kind:manual.kind,current:1,total});
          while(cursor<points.length&&points[cursor].endMs<=resumeMs)cursor++;
          const interim=()=>!!manual&&!loopComplete&&rendition<total;
          const finishRepeat=()=>{
            if(!manual||loopComplete)return;
            loopComplete=true;setRepeatProgress(null);
          };
          let ownedHold: typeof holdRef.current=null;
          const finish=(err?:Error)=>{
            if(done)return;done=true;cancelAnimationFrame(frame);
            ownedHold?.cancel();
            if(isCurrent()){finishRepeat();setRepeatGapActive(false);setRepeatProgress(null);}
            audio.removeEventListener('ended',onEnd);audio.removeEventListener('error',onError);
            signal.removeEventListener('abort',onAbort);
            if(err)reject(err);else resolve();
          };
          const restartRendition=()=>{
            if(!isCurrent()||done||loopRestarting||!manual)return;
            loopRestarting=true;cancelAnimationFrame(frame);audio.pause();setStatus('loading');
            const from=manual.kind==='word'?wordSpan!.startMs:0;
            const gap=manual.kind==='word'?normalizeWordRepeatGap(latest.current.wordRepeatGapSeconds):0;
            setRepeatGapActive(gap>0);
            void waitWordRepeatGap(gap,signal).then(()=>{
              if(!isCurrent()||done)return;
              setRepeatGapActive(false);
              return seekToVerifiedTime(audio,from,signal);
            }).then(async()=>{
              if(!isCurrent()||done)return;
              cursor=points.findIndex(p=>p.endMs>from);if(cursor<0)cursor=points.length;
              lastMeaning=-1;autoRenditions.clear();autoProgressPoint=null;setRecalling(false);
              if(manual.kind==='ayah')setMeaning(-1);
              saveCheckpoint(from);
              await audio.play();
              if(!isCurrent()||done)return;
              rendition++;setRepeatProgress({kind:manual.kind,current:rendition,total});
              loopRestarting=false;setStatus('playing');sample();
            }).catch(()=>{if(isCurrent()&&!done)finish(new Error('تعذر تكرار المقطع من موضعه الموثق.'));});
          };
          const tryReplayBoundary=(ended=false)=>{
            if(!manual||loopComplete)return false;
            if(loopRestarting)return true;
            const reached=manual.kind==='ayah'?ended:ended||(!isFinalBoundary(wordSpan!.endMs)&&audio.currentTime*1000>=wordSpan!.endMs);
            if(!reached)return false;
            if(interim()){restartRendition();return true;}
            finishRepeat();return false;
          };
          const sample=()=>{
            if(!isCurrent()||done||ownedHold||loopRestarting)return;
            if(!audio.paused && !audio.ended){
              if(tryReplayBoundary()||tryHold())return;
              const actual=meaningIndexAt(windows,audio.currentTime*1000,0);
              if(actual>=0&&actual!==lastMeaning){
                lastMeaning=actual;rememberWord(actual);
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
            audio.pause();setMeaning(index);setStatus('holding');lastMeaning=index;rememberWord(index);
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
                if(audio.ended){if(!tryReplayBoundary(true))finish();return;}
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
            // During the intermediate explicit renditions, keep the recitation flowing.
            // The final rendition uses the configured reading/recall pause.
            const holdEnabled=!interim()&&(base>0||config.smartPause||config.studyMode!=='listen');
            const autoEnabled=!interim()&&automaticWordRenditions(config.autoWordRepeatCount,config.studyMode)>1;
            const result=advanceTimedMeaningPause(points,cursor,audio.currentTime*1000,holdEnabled||autoEnabled||autoProgressPoint!==null,finalWordEnd,audio.ended);
            cursor=result.cursor;
            if(!result.point)return false;
            if(config.studyMode==='review'&&!config.needsReview(result.point.index))return false;
            const explicitTarget=manual&&(manual.kind==='ayah'||wordSpan?.index===result.point.index);
            const pointId=result.cursor-1;
            const repeatTotal=automaticWordRenditions(config.autoWordRepeatCount,config.studyMode,!!explicitTarget);
            const heard=autoRenditions.get(pointId)??1;
            if(!interim()&&heard<repeatTotal){
              const span=findReplaySpanAtPoint(windows,result.point);
              if(span&&span.startMs<span.endMs){
                autoRenditions.set(pointId,heard+1);
                autoProgressPoint=pointId;
                loopRestarting=true;cancelAnimationFrame(frame);audio.pause();setStatus('loading');
                cursor=pointId;lastMeaning=-1;saveCheckpoint(span.startMs);
                setMeaning(result.point.index);
                const gap=normalizeWordRepeatGap(config.wordRepeatGapSeconds);
                setRepeatGapActive(gap>0);
                void waitWordRepeatGap(gap,signal).then(()=>{
                  if(!isCurrent()||done)return;
                  setRepeatGapActive(false);
                  return seekToVerifiedTime(audio,span.startMs,signal);
                }).then(async()=>{
                  if(!isCurrent()||done)return;
                  await audio.play();
                  if(!isCurrent()||done)return;
                  loopRestarting=false;setRepeatProgress({kind:'word',current:heard+1,total:repeatTotal});
                  setStatus('playing');sample();
                }).catch(()=>{if(isCurrent()&&!done)finish(new Error('تعذر تكرار الكلمة تلقائيًا من موضعها الموثق.'));});
                return true;
              }
            }
            if(autoProgressPoint!==null){autoProgressPoint=null;setRepeatProgress(null);}
            if(!holdEnabled)return false;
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
            if(!isCurrent()||done||ownedHold||loopRestarting)return;
            if(tryReplayBoundary(true))return;
            if(!tryHold())finish();
          };
          const onError=()=>finish(new Error('تعذر تشغيل التلاوة. تحقق من اتصال الإنترنت أو نزّل التسجيل المطابق من إدارة الصوت.'));
          const onAbort=()=>finish();
          signal.addEventListener('abort',onAbort,{once:true});
          audio.addEventListener('ended',onEnd); audio.addEventListener('error',onError,{once:true});
          audio.play().then(()=>{if(!isCurrent()||done)return;rememberAyah();setStatus('playing');sample();}).catch(()=>finish(new Error('تعذر بدء التلاوة. اضغط تشغيل مرة أخرى وتحقق من الاتصال.')));
        });
        if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}
      }
      if(isCurrent()){
        setMeaning(-1);setActiveRef(null);setStatus('complete'); runRef.current=null;snapshot.onCheckpoint(null);
        latest.current.onPageComplete();
      }
    }catch(e){
      if(isCurrent()){setMeaning(-1);setActiveRef(null);setStatus('error');setRepeatGapActive(false);setRepeatProgress(null);setError(e instanceof Error?e.message:'تعذر تشغيل التلاوة');runRef.current=null;audio.pause();}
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
  const repeat=useCallback((kind:'word'|'ayah',wordKey?:string,count=1)=>{
    const p=latest.current;
    if(!p.enabled||!p.page)return false;
    const request={kind,count:normalizeRepeatCount(count)};
    if(wordKey){void start(null,{kind,wordKey},request);return true;}
    const target=readTimedCheckpoint(kind==='word'?lastWordRef.current:lastAyahRef.current,p.page.pageNumber,p.reciterId);
    if(!target)return false;
    void start(target,undefined,request);return true;
  },[start]);
  return {status,error,activeRef,activeIndex,unmatched,holdSeconds,recalling,canReplayWord,canReplayAyah,repeatProgress,repeatGapActive,repeat,start,pause,resume,stop};
}
