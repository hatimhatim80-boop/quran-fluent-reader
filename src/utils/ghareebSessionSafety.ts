import type { Session, SessionType } from '@/stores/sessionsStore';
import { QURAN_QUARTERS } from '@/utils/quranQuarters';

export const isGhareebSession = (type: SessionType | undefined) => typeof type === 'string' && type.startsWith('ghareeb');
export const isGhareebReading = (type: SessionType | undefined) => type === 'ghareeb' || type === 'ghareeb-read';
export function validPage(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 604;
}
export function parsePageRange(from: string, to: string): {start:number;end?:number} | null {
  const start = Number(from), end = to.trim() ? Number(to) : undefined;
  return validPage(start) && (end === undefined || (validPage(end) && end >= start)) ? {start,end} : null;
}
export function readingBounds(session: Pick<Session,'startPage'|'endPage'> | undefined, total = 604) {
  const max = Math.max(1, Math.min(604, total));
  const start = validPage(session?.startPage) ? Math.min(session.startPage, max) : 1;
  const end = validPage(session?.endPage) ? Math.max(start, Math.min(session.endPage,max)) : max;
  return {start,end};
}
export function clampPage(page: unknown, bounds: {start:number;end:number}) {
  return validPage(page) ? Math.min(bounds.end, Math.max(bounds.start,page)) : bounds.start;
}
export function readingProgress(session: Pick<Session,'currentPage'|'startPage'|'endPage'> | undefined, saved: unknown, total: number) {
  const bounds = readingBounds(session,total);
  const progress = saved && typeof saved === 'object' ? saved as {currentPage?:unknown;currentWordIndex?:unknown} : {};
  const page = clampPage(validPage(progress.currentPage) ? progress.currentPage : session?.currentPage, bounds);
  const index = progress.currentPage === page && typeof progress.currentWordIndex === 'number' && Number.isSafeInteger(progress.currentWordIndex) && progress.currentWordIndex >= -1 ? progress.currentWordIndex : -1;
  return {currentPage:page,currentWordIndex:index};
}
export function sessionUrl(session: Pick<Session,'id'|'type'>, resume = true) {
  const path = isGhareebSession(session.type) ? '/mushaf' : session.type === 'tahfeez-memorize' ? '/memorize' : '/tahfeez';
  const extra = session.type === 'ghareeb-review' ? '&srs=1' : session.type === 'ghareeb-meaning-quiz' ? '&meaningQuiz=1' : '';
  return path + '?sessionId=' + encodeURIComponent(session.id) + (resume ? '&resume=1' : '') + extra;
}
// Generated from bundled Tanzil page-start metadata and verse counts.
const SURAH_PAGE_BOUNDS = [[1,1],[2,49],[50,76],[77,106],[106,127],[128,150],[151,176],[177,186],[187,207],[208,221],[221,235],[235,248],[249,255],[255,261],[262,267],[267,281],[282,293],[293,304],[305,312],[312,321],[322,331],[332,341],[342,349],[350,359],[359,366],[367,376],[377,385],[385,396],[396,404],[404,410],[411,414],[415,417],[418,427],[428,434],[434,440],[440,445],[446,452],[453,458],[458,467],[467,476],[477,482],[483,489],[489,495],[496,498],[499,502],[502,506],[507,510],[511,515],[515,517],[518,520],[520,523],[523,525],[526,528],[528,531],[531,534],[534,537],[537,541],[542,545],[545,548],[549,551],[551,552],[553,554],[554,555],[556,557],[558,559],[560,561],[562,564],[564,566],[566,568],[568,570],[570,571],[572,573],[574,575],[575,577],[577,578],[578,580],[580,581],[582,583],[583,584],[585,585],[586,586],[587,587],[587,589],[589,589],[590,590],[591,591],[591,592],[592,592],[593,594],[594,594],[595,595],[595,596],[596,596],[596,596],[597,597],[597,597],[598,598],[598,599],[599,599],[599,600],[600,600],[600,600],[601,601],[601,601],[601,601],[602,602],[602,602],[602,602],[603,603],[603,603],[603,603],[604,604],[604,604],[604,604]] as [number,number][];
export function wordInScope(scope:{type:string;from:number;to:number},surah:unknown,ayah:unknown){
  const lo=Math.min(scope.from,scope.to),hi=Math.max(scope.from,scope.to);
  if(scope.type==='surah')return typeof surah==='number'&&surah>=lo&&surah<=hi;
  if(scope.type!=='juz'&&scope.type!=='hizb')return true;
  if(typeof surah!=='number'||typeof ayah!=='number')return false;
  const first=QURAN_QUARTERS.find(q=>scope.type==='juz'?q.juz===lo&&q.quarter_in_juz===1:q.hizb===lo&&q.quarter_in_hizb===1);
  const next=QURAN_QUARTERS.find(q=>scope.type==='juz'?q.juz===hi+1&&q.quarter_in_juz===1:q.hizb===hi+1&&q.quarter_in_hizb===1);
  const key=surah*1000+ayah;
  return !!first&&key>=first.surah*1000+first.ayah&&(!next||key<next.surah*1000+next.ayah);
}
export function pageScope(type: string, from: number, to: number): number[] | null {
  if (type === 'all') return null;
  const lo = Math.min(from,to), hi = Math.max(from,to);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1) return [];
  let start:number, end:number;
  if(type === 'page-range'){ if(hi>604)return [];start=lo;end=hi; }
  else if(type === 'surah'){if(hi>114||!SURAH_PAGE_BOUNDS[lo-1])return [];start=SURAH_PAGE_BOUNDS[lo-1][0];end=SURAH_PAGE_BOUNDS[hi-1][1]; }
  else if(type === 'juz' || type === 'hizb'){
    const max = type === 'juz' ? 30 : 60;
    if (hi > max) return [];
    const startQuarter = QURAN_QUARTERS.find(q =>
      type === 'juz'
        ? q.juz === lo && q.quarter_in_juz === 1
        : q.hizb === lo && q.quarter_in_hizb === 1
    );
    const nextStartQuarter = QURAN_QUARTERS.find(q =>
      type === 'juz'
        ? q.juz === hi + 1 && q.quarter_in_juz === 1
        : q.hizb === hi + 1 && q.quarter_in_hizb === 1
    );
    if (!startQuarter) return [];
    // Mushaf pages at a juz/hizb boundary may contain verses from both sides.
    start = startQuarter.page;
    end = nextStartQuarter?.page ?? 604;
  } else return [];
  return Array.from({length:end-start+1},(_,i)=>start+i);
}
export function nextReadingPage(page: number, range: number[] | null, autoAdvance: boolean, bounds: {start:number;end:number}) {
  if (page < bounds.start || page >= bounds.end) return null;
  if(range){const pos=range.indexOf(page);const next=pos>=0?range[pos+1]:undefined;return next && next<=bounds.end && next>=bounds.start ? next : null;}
  return autoAdvance ? page+1 : null;
}
