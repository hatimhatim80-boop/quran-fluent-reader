import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTanzilAyahWords, findUniquePhrase, buildMeaningWindows, meaningIndexAt, buildMeaningPausePoints, advanceMeaningPause,normalizeMeaningPauseSeconds, smartMeaningSeconds,normalizeMeaningOffset,normalizeStudyMode,readTimedCheckpoint,normalizeRepeatCount,findReplayWordSpan, type TimingMap } from './ghareebTimedMeaning';
import type { GhareebWord } from '@/types/quran';
const word = (text: string, ayah = 2, surah = 2): GhareebWord => ({
  wordText: text, meaning: 'معنى', surahName: 'البقرة', surahNumber: surah, verseNumber: ayah,
  pageNumber: 2, wordIndex: 99, order: 0, uniqueKey: text,
});
describe('timed ghareeb mapping', () => {
  it('keeps numbered basmala and removes the unnumbered preface', () => {
    const parsed = parseTanzilAyahWords('1|1|بسم الله الرحمن الرحيم\n2|1|بسم الله الرحمن الرحيم الم\n9|1|براءة من الله\n2|2|ذلك الكتاب لا ريب فيه هدى للمتقين');
    expect(parsed.get('1:1')).toHaveLength(4);
    expect(parsed.get('2:1')).toEqual(['الم']);
    expect(parsed.get('9:1')).toHaveLength(3);
    expect(parsed.get('2:2')).toHaveLength(7);
  });
  it('uses unique phrase positions and never dictionary order', () => {
    const verse = ['ذلك','الكتاب','لا','ريب','فيه'];
    expect(findUniquePhrase(verse,'رَيْب')).toEqual([3,4]);
    expect(findUniquePhrase(['رب','رب'],'رب')).toBeNull();
    const result = buildMeaningWindows({surah:2,ayah:2},verse,[[0,1,0,200],[1,2,200,400],[2,3,400,600],[3,4,600,1000],[4,5,1000,1200]], [word('ريب',3),word('رَيْب'),word('الكتاب')]);
    expect(result).toEqual([{index:2,startMs:200,endMs:400},{index:1,startMs:600,endMs:1000}]);
    expect(meaningIndexAt(result,199)).toBe(-1);
    expect(meaningIndexAt(result,200)).toBe(2);
    expect(meaningIndexAt(result,600)).toBe(1);
    expect(meaningIndexAt(result,1700)).toBe(-1);
  });
  it('skips token count mismatches, ambiguous repetitions, and merged segments', () => {
    const r={surah:2,ayah:2};
    expect(buildMeaningWindows(r,['لا','ريب'],[[0,1,0,300]],[word('لا')])).toEqual([]);
    expect(buildMeaningWindows(r,['رب','رب'],[[0,1,0,300],[1,2,300,600]],[word('رب')])).toEqual([]);
    expect(buildMeaningWindows(r,['لا','ريب'],[[0,2,0,900]],[word('ريب')])).toEqual([]);
    expect(buildMeaningWindows(r,['لا','ريب'],[[0,2,0,900]],[word('لا ريب')])).toEqual([{index:0,startMs:0,endMs:900}]);
  });
  it('includes the complete three exact-edition timing datasets and maps real verses', () => {
    const words = parseTanzilAyahWords(readFileSync('public/data/quran-tanzil.txt','utf8'));
    expect(words.size).toBe(6236);
    for(const edition of ['Husary_64kbps','Alafasy_128kbps','Minshawy_Murattal_128kbps']) {
      const data: TimingMap = JSON.parse(readFileSync('public/data/ghareeb-word-timings/'+edition+'.json','utf8'));
      expect(Object.keys(data)).toHaveLength(6236);
      expect(Math.max(...data['1:1'].map(r=>r[1]))).toBe(4);
      expect(Math.max(...data['2:2'].map(r=>r[1]))).toBe(7);
      const windows = buildMeaningWindows({surah:2,ayah:2},words.get('2:2')!,data['2:2'],[word('رَيْب')]);
      expect(windows.length).toBeGreaterThan(0);
      expect(meaningIndexAt(windows,windows[0].startMs)).toBe(0);
      const verified = [...words].filter(([key, ws])=>data[key]?.length && Math.max(...data[key].map(r=>r[1]))===ws.length).length;
      expect(verified).toBeGreaterThan(5300);
    }
  });
});

describe('optional timed meaning pauses',()=>{
  const points=buildMeaningPausePoints([
    {index:4,startMs:50,endMs:200},{index:4,startMs:200,endMs:700},
    {index:8,startMs:720,endMs:1400},{index:2,startMs:1410,endMs:1750},
  ]);
  it('waits until the complete expression is spoken and pauses only once',()=>{
    expect(points).toEqual([{index:4,endMs:700},{index:8,endMs:1400},{index:2,endMs:1750}]);
    expect(advanceMeaningPause(points,0,699,3)).toEqual({cursor:0,point:null});
    const hit=advanceMeaningPause(points,0,710,3);
    expect(hit).toEqual({cursor:1,point:points[0]});
    expect(advanceMeaningPause(points,hit.cursor,700,3)).toEqual({cursor:1,point:null});
    expect(advanceMeaningPause(points,hit.cursor,1401,3)).toEqual({cursor:2,point:points[1]});
  });
  it('does not replay old meanings after disabling, lag, or a backwards clock adjustment',()=>{
    expect(advanceMeaningPause(points,0,710,0)).toEqual({cursor:1,point:null});
    expect(advanceMeaningPause(points,1,710,3)).toEqual({cursor:1,point:null});
    expect(advanceMeaningPause(points,0,1800,3)).toEqual({cursor:3,point:points[2]});
    expect(advanceMeaningPause(points,0,5000,3)).toEqual({cursor:3,point:null});
    expect(advanceMeaningPause(points,2,50,3)).toEqual({cursor:2,point:null});
    expect(advanceMeaningPause([],0,500,3)).toEqual({cursor:0,point:null});
  });
  it('defaults to uninterrupted playback and rejects invalid saved durations',()=>{
    for(const bad of [undefined,null,-1,31,1.5,'3',NaN,Infinity]) expect(normalizeMeaningPauseSeconds(bad)).toBe(0);
    expect(normalizeMeaningPauseSeconds(3)).toBe(3);
    expect(normalizeMeaningPauseSeconds(30)).toBe(30);
  });
});

describe('reading enhancement safety',()=>{
  it('adapts meaning pause to text length with bounds',()=>{
    expect(smartMeaningSeconds('معنى قصير')).toBe(2);
    expect(smartMeaningSeconds('هذه العبارة لها شرح أطول يحتاج وقتا كافيا لقراءته وفهمه')).toBeGreaterThan(3);
    expect(smartMeaningSeconds('كلمة '.repeat(500))).toBe(30);
    expect(smartMeaningSeconds('كلمة',5)).toBe(5);
  });
  it('validates mode, synchronization offset, and restores checkpoints only for the same page and recording',()=>{
    expect(normalizeStudyMode('invalid')).toBe('listen');
    expect(normalizeStudyMode('recall')).toBe('recall');
    expect(normalizeMeaningOffset(1199)).toBe(1000);
    expect(normalizeMeaningOffset(-200)).toBe(-200);
    const c={page:2,reciterId:'timed-husary',surah:2,ayah:2,startMs:1000};
    expect(readTimedCheckpoint(c,2,'timed-husary')).toEqual(c);
    expect(readTimedCheckpoint(c,3,'timed-husary')).toBeNull();
    expect(readTimedCheckpoint(c,2,'timed-afasy')).toBeNull();
    expect(readTimedCheckpoint({...c,startMs:-1},2,'timed-husary')).toBeNull();
  });
});

import { readGhareebBackup, mergeMissing } from './ghareebBackup';
describe('Ghareeb backup safety',()=>{
  const empty={format:'qfr-ghareeb-v1',createdAt:'2026-12-18',sessions:[],groups:[],reviews:[],cards:[],reviewLogs:[],progress:{}};
  it('validates a scoped backup and prevents import into unrelated storage',()=>{
    expect(readGhareebBackup(JSON.stringify(empty))).toEqual(empty);
    expect(()=>readGhareebBackup(JSON.stringify({...empty,progress:{'quran-app-settings':'{}'}}))).toThrow();
    expect(()=>readGhareebBackup(JSON.stringify({...empty,sessions:[{id:'x',type:'tahfeez'}]}))).toThrow();
    expect(()=>readGhareebBackup(JSON.stringify({...empty,progress:{'quran-app-ghareeb-progress':'{"currentPage":999,"currentWordIndex":0}'}}))).toThrow();
  });
  it('keeps existing records and never duplicates ids',()=>{
    expect(mergeMissing([{id:'a',name:'existing'}],[{id:'a',name:'backup'},{id:'b',name:'new'},{id:'b',name:'duplicate'}])).toEqual([{id:'a',name:'existing'},{id:'b',name:'new'}]);
  });
});

describe('manual Ghareeb repetition',()=>{
  it('accepts finite whole counts from 1 through 20 only',()=>{
    expect(normalizeRepeatCount(1)).toBe(1);expect(normalizeRepeatCount(3)).toBe(3);expect(normalizeRepeatCount(20)).toBe(20);
    for(const invalid of [0,-1,21,1.2,'5',NaN,Infinity,null,undefined])expect(normalizeRepeatCount(invalid)).toBe(1);
  });
  it('uses exact consecutive timing segments and does not include the next word',()=>{
    const windows=[{index:2,startMs:100,endMs:250},{index:2,startMs:250,endMs:480},{index:3,startMs:480,endMs:600},{index:2,startMs:600,endMs:810}];
    expect(findReplayWordSpan(windows,100)).toEqual({index:2,startMs:100,endMs:480});
    expect(findReplayWordSpan(windows,480)).toEqual({index:3,startMs:480,endMs:600});
    expect(findReplayWordSpan(windows,0)).toBeNull();
  });
});

import { advanceTimedMeaningPause } from './ghareebTimedMeaning';
import { buildFlatTokens, matchGhareebToTokens } from './canonicalMatch';
describe('final recording boundary and cross-line Quranic phrases',()=>{
  const points=[{index:1,endMs:1000},{index:2,endMs:2000}];
  it('never cuts the final word before audio ended, even after a delayed frame',()=>{
    expect(advanceTimedMeaningPause(points,0,2200,true,2000,false)).toEqual({cursor:1,point:null});
    expect(advanceTimedMeaningPause(points,1,2400,true,2000,false)).toEqual({cursor:1,point:null});
    expect(advanceTimedMeaningPause(points,1,2800,true,2000,true)).toEqual({cursor:2,point:points[1]});
  });
  it('keeps the final meaning after skipped frames and does not repeat it',()=>{
    expect(advanceTimedMeaningPause(points,0,2800,true,2000,true)).toEqual({cursor:2,point:points[1]});
    expect(advanceTimedMeaningPause(points,2,2800,true,2000,true)).toEqual({cursor:2,point:null});
    expect(advanceTimedMeaningPause(points,0,2800,false,2000,true)).toEqual({cursor:2,point:null});
  });
  it('retains both exact Mushaf tokens across a line but never across an ayah',()=>{
    const entry={...word('بأيام الله',5,14),surahName:'إبراهيم'};
    const match=(lines:string[])=>matchGhareebToTokens(buildFlatTokens(lines,()=>false,()=>false),[entry],lines.map(()=> 'إبراهيم'));
    expect(match(['بِأَيَّامِ ','ٱللَّهِ ٥'])[0].matchedTokens.map(t=>t.token)).toEqual(['بِأَيَّامِ','ٱللَّهِ']);
    expect(match(['بِأَيَّامِ ٤','ٱللَّهِ ٥'])).toEqual([]);
  });
});

import { automaticWordRenditions, findReplaySpanAtPoint, normalizeAutoRepeatCount } from './ghareebTimedMeaning';
describe('automatic word repetition',()=>{
  it('counts the first audible rendition and preserves automatic memorize mode when unspecified',()=>{
    expect(automaticWordRenditions(undefined,'listen')).toBe(1);
    expect(automaticWordRenditions(0,'memorize')).toBe(2);
    expect(automaticWordRenditions(1,'memorize')).toBe(1);
    expect(automaticWordRenditions(3,'listen')).toBe(3);
    expect(automaticWordRenditions(20,'listen')).toBe(20);
    expect(automaticWordRenditions(5,'listen',true)).toBe(1);
    for(const invalid of [-1,21,1.5,'3',NaN,null])expect(normalizeAutoRepeatCount(invalid)).toBe(0);
  });
  it('repeats only the consecutive phrase belonging to the current boundary',()=>{
    const windows=[{index:0,startMs:0,endMs:200},{index:0,startMs:200,endMs:400},{index:1,startMs:400,endMs:600},{index:0,startMs:600,endMs:800}];
    expect(findReplaySpanAtPoint(windows,{index:0,endMs:400})).toEqual({index:0,startMs:0,endMs:400});
    expect(findReplaySpanAtPoint(windows,{index:0,endMs:800})).toEqual({index:0,startMs:600,endMs:800});
    expect(findReplaySpanAtPoint(windows,{index:1,endMs:400})).toBeNull();
  });
});

import {normalizeWordRepeatGap,waitWordRepeatGap} from './ghareebTimedMeaning';
import {vi} from 'vitest';
describe('word repetition silence',()=>{
  it('uses one second by default, permits zero and half-second steps, rejects invalid values',()=>{
    expect(normalizeWordRepeatGap(undefined)).toBe(1);
    expect(normalizeWordRepeatGap(0)).toBe(0);
    expect(normalizeWordRepeatGap(0.5)).toBe(0.5);
    expect(normalizeWordRepeatGap(10)).toBe(10);
    for(const invalid of [-1,11,0.1,'2',NaN,null])expect(normalizeWordRepeatGap(invalid)).toBe(1);
  });
  it('waits the exact chosen gap and cancels immediately on stop',async()=>{
    vi.useFakeTimers();
    try{
      const run=new AbortController();
      let done=false;
      const pending=waitWordRepeatGap(1.5,run.signal).then(()=>{done=true;});
      await vi.advanceTimersByTimeAsync(1499);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(done).toBe(true);
      const cancelled=new AbortController();
      const stopped=expect(waitWordRepeatGap(2,cancelled.signal)).rejects.toThrow();
      cancelled.abort();
      await stopped;
      expect(vi.getTimerCount()).toBe(0);
      await expect(waitWordRepeatGap(0,run.signal)).resolves.toBeUndefined();
    }finally{vi.useRealTimers();}
  });
});
