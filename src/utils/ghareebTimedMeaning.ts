import type { GhareebWord } from '@/types/quran';
import { canonicalize } from './canonicalMatch';
import type { AyahRef } from './pageAyahRefs';

/** quran-align uses zero-based [startWord, exclusiveEndWord, startMs, endMs]. */
export type WordTiming = [number, number, number, number];
export type TimingMap = Record<string, WordTiming[]>;
export type MeaningWindow = { index: number; startMs: number; endMs: number };
export const ayahKey = (ref: AyahRef) => `${ref.surah}:${ref.ayah}`;
const wordsOf = (text: string) => text.split(/\s+/).map(canonicalize).filter(Boolean);
const BASMALA = wordsOf('بسم الله الرحمن الرحيم');

/** Tanzil includes the unnumbered basmala in the first verse of most surahs.
 * It is not word 0 of those verses; retain the numbered Fatiha verse and
 * the actual basmala occurring within an ayah. */
export function parseTanzilAyahWords(text: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^(\d+)\|(\d+)\|(.*)$/);
    if (!match) continue;
    const surah = Number(match[1]), ayah = Number(match[2]);
    let words = wordsOf(match[3]);
    if (surah !== 1 && surah !== 9 && ayah === 1 && words.length > 4 &&
        BASMALA.every((word, i) => words[i] === word)) words = words.slice(4);
    if (words.length) result.set(`${surah}:${ayah}`, words);
  }
  return result;
}

/** Exact, unique match within the referenced ayah, not the ordinal in the
 * ghareeb dictionary. Never infer which occurrence a repeated text means. */
export function findUniquePhrase(verseWords: string[], phrase: string): [number, number] | null {
  const parts = wordsOf(phrase);
  if (!parts.length) return null;
  const found: number[] = [];
  for (let p = 0; p + parts.length <= verseWords.length; p++) {
    if (parts.every((word, i) => word === verseWords[p+i])) found.push(p);
  }
  return found.length === 1 ? [found[0], found[0] + parts.length] : null;
}

/** Map verified source segments to visible dictionary entries. Missing,
 * ambiguous or grouped timing boundaries are not interpolated. */
export function buildMeaningWindows(ref: AyahRef, verseWords: string[], timings: WordTiming[], displayedWords: GhareebWord[]): MeaningWindow[] {
  const valid = timings.filter(row => Array.isArray(row) && row.length === 4 &&
    row.every(Number.isFinite) && Number.isInteger(row[0]) && Number.isInteger(row[1]) &&
    row[0] >= 0 && row[1] > row[0] && row[2] >= 0 && row[3] > row[2]);
  // A different tokenization/source must never shift a word's meaning.
  if (!verseWords.length || !valid.length || Math.max(...valid.map(row => row[1])) !== verseWords.length) return [];
  const windows: MeaningWindow[] = [];
  const matches = displayedWords.flatMap((word, index) => {
    if (word.surahNumber !== ref.surah || word.verseNumber !== ref.ayah) return [];
    const span = findUniquePhrase(verseWords, word.wordText);
    return span ? [{ index, span }] : [];
  });
  for (const [startWord, endWord, startMs, endMs] of valid) {
    const matching = matches.filter(({span}) => startWord >= span[0] && endWord <= span[1]);
    if (!matching.length) continue;
    // Overlapping entries can share the very same spoken word. Prefer the most
    // specific (shortest) phrase; stable rendering order breaks exact ties.
    matching.sort((a,b) => (a.span[1]-a.span[0]) - (b.span[1]-b.span[0]) || a.index-b.index);
    windows.push({ index: matching[0].index, startMs, endMs });
  }
  return windows.sort((a,b) => a.startMs-b.startMs || a.endMs-b.endMs);
}

/** Uses the actual media clock; 700 ms reading grace, never shows ahead of
 * the recorded word and never masks the next timed meaning. */
export function meaningIndexAt(windows: MeaningWindow[], timeMs: number, graceMs = 700): number {
  if (!Number.isFinite(timeMs) || timeMs < 0) return -1;
  let lo=0, hi=windows.length-1, found=-1;
  while (lo<=hi) {
    const mid=(lo+hi)>>1;
    if(windows[mid].startMs <= timeMs) { found=mid; lo=mid+1; } else hi=mid-1;
  }
  return found >= 0 && timeMs < windows[found].endMs + graceMs ? windows[found].index : -1;
}

export const MEANING_PAUSE_SECONDS = [0,1,2,3,4,5,6,7,8,9,10,15,20,30] as const;
export function normalizeMeaningPauseSeconds(value: unknown): number {
  return typeof value==='number' && MEANING_PAUSE_SECONDS.some(n=>n===value) ? value : 0;
}
export type MeaningPausePoint = {index:number; endMs:number};

/** A multi-word expression should be heard in full before its single pause.
 * Only exact verified meaning windows are eligible. */
export function buildMeaningPausePoints(windows: readonly MeaningWindow[]): MeaningPausePoint[] {
  const points: MeaningPausePoint[]=[];
  for(const window of windows){
    const last=points[points.length-1];
    if(last?.index===window.index) last.endMs=Math.max(last.endMs,window.endMs);
    else points.push({index:window.index,endMs:window.endMs});
  }
  return points.sort((a,b)=>a.endMs-b.endMs);
}

/** Consume each boundary once, including while the feature is disabled.
 * If frames were suspended, don't re-show a meaning from long ago.
 * Allow a small render latency, but only the most recent boundary. */
export function advanceMeaningPause(points:readonly MeaningPausePoint[], cursor:number, timeMs:number, seconds:number) {
  let next=cursor;
  let point:MeaningPausePoint|null=null;
  if(!Number.isFinite(timeMs)||timeMs<0) return {cursor:next,point};
  while(next<points.length&&points[next].endMs<=timeMs){
    const candidate=points[next++];
    if(seconds>0 && timeMs-candidate.endMs<=350) point=candidate;
  }
  return {cursor:next,point};
}

export type GhareebStudyMode='listen'|'memorize'|'recall'|'review';
export function normalizeStudyMode(value:unknown):GhareebStudyMode {
  return value==='memorize'||value==='recall'||value==='review'?value:'listen';
}
export function normalizeMeaningOffset(value:unknown):number {
  return typeof value==='number'&&Number.isFinite(value)?Math.max(-1000,Math.min(1000,Math.round(value/100)*100)):0;
}
/** Estimate a comfortable reading interval from the definition, not the Quranic text. */
export function smartMeaningSeconds(meaning:string,minimum=2):number {
  const n=meaning.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(30,Math.max(minimum,2,Math.ceil(n/2.5)+1));
}
export type TimedReadingCheckpoint={page:number;reciterId:string;surah:number;ayah:number;startMs:number};
export function readTimedCheckpoint(value:unknown,page:number,reciterId:string):TimedReadingCheckpoint|null {
  if(!value||typeof value!=='object')return null;
  const p=value as Partial<TimedReadingCheckpoint>;
  return p.page===page&&p.reciterId===reciterId&&Number.isInteger(p.surah)&&p.surah!>=1&&p.surah!<=114&&Number.isInteger(p.ayah)&&p.ayah!>=1&&Number.isFinite(p.startMs)&&p.startMs!>=0&&p.startMs!<=600000?p as TimedReadingCheckpoint:null;
}

/** A manual repeat is a finite count of audible renditions, not count+1. */
export const REPEAT_COUNTS=Array.from({length:20},(_,i)=>i+1);
export function normalizeRepeatCount(value:unknown):number {
  return typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=20?value:1;
}
/** A dictionary phrase may have several consecutive timed segments. Do not
 * jump across a different visible word, or invent an unverified end boundary. */
export function findReplayWordSpan(windows:readonly MeaningWindow[],startMs:number):MeaningWindow|null{
  const pos=windows.findIndex(w=>w.startMs===startMs);
  if(pos<0)return null;
  const first=windows[pos];
  if(!Number.isFinite(first.startMs)||!Number.isFinite(first.endMs)||first.endMs<=first.startMs)return null;
  let endMs=first.endMs;
  for(let i=pos+1;i<windows.length&&windows[i].index===first.index;i++)endMs=Math.max(endMs,windows[i].endMs);
  return {index:first.index,startMs:first.startMs,endMs};
}

/** Preserve the last spoken word until the recording itself ends, even if
 * a suspended WebView skipped one or more earlier meaning boundaries. */
export function advanceTimedMeaningPause(points:readonly MeaningPausePoint[],cursor:number,timeMs:number,enabled:boolean,finalWordEnd:number,ended:boolean) {
  if (ended && finalWordEnd >= 0) {
    const finalIndex=points.findIndex((p,i)=>i>=cursor&&p.endMs===finalWordEnd);
    if(finalIndex>=0)return {cursor:finalIndex+1,point:enabled?points[finalIndex]:null};
  }
  if (!ended && finalWordEnd >= 0) {
    // Consume earlier boundaries normally, but never consume the final one.
    const finalIndex=points.findIndex((p,i)=>i>=cursor&&p.endMs===finalWordEnd);
    if(finalIndex>=0)return advanceMeaningPause(points.slice(0,finalIndex),cursor,timeMs,enabled?1:0);
  }
  return advanceMeaningPause(points,cursor,timeMs,enabled?1:0);
}

/** Zero retains the selected study mode's existing behavior; one disables
 * repetition, and 2–20 specifies the total number of audible renditions. */
export function normalizeAutoRepeatCount(value:unknown):number {
  return typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=20?value:0;
}
export function automaticWordRenditions(value:unknown,mode:GhareebStudyMode,manualTarget=false):number {
  if(manualTarget)return 1;
  const n=normalizeAutoRepeatCount(value);
  return n===0?(mode==='memorize'?2:1):n;
}
/** Match the exact pause point rather than the first occurrence of an index. */
export function findReplaySpanAtPoint(windows:readonly MeaningWindow[],point:MeaningPausePoint):MeaningWindow|null {
  let end=windows.length-1;
  while(end>=0&&(windows[end].index!==point.index||windows[end].endMs!==point.endMs))end--;
  if(end<0)return null;
  let start=end;
  while(start>0&&windows[start-1].index===point.index)start--;
  return {index:point.index,startMs:windows[start].startMs,endMs:point.endMs};
}

export const WORD_REPEAT_GAP_SECONDS=[0,0.5,1,1.5,2,3,4,5,6,7,8,9,10] as const;
export function normalizeWordRepeatGap(value:unknown):number {
  return typeof value==='number'&&WORD_REPEAT_GAP_SECONDS.some(n=>n===value)?value:1;
}
/** Silence between audible word renditions; abort immediately when reading stops. */
export function waitWordRepeatGap(seconds:unknown,signal:AbortSignal):Promise<void> {
  if(signal.aborted)return Promise.reject(new Error('تم إلغاء التكرار'));
  const ms=normalizeWordRepeatGap(seconds)*1000;
  if(!ms)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);};
    const abort=()=>{cleanup();reject(new Error('تم إلغاء التكرار'));};
    const timer=setTimeout(()=>{cleanup();resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
