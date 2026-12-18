import type { Session, SessionGroup } from '@/stores/sessionsStore';
import type { ReviewSessionMeta } from '@/stores/reviewSessionStore';
import type { SRSCard, SRSReviewLog } from '@/stores/srsStore';

const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=500&&!['__proto__','constructor','prototype'].includes(x);
const page=(x:unknown)=>typeof x==='number'&&Number.isInteger(x)&&x>=1&&x<=604;
const positive=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const strings=(x:unknown)=>Array.isArray(x)&&x.every(id);
const ghareebTypes=['ghareeb','ghareeb-read','ghareeb-review','ghareeb-meaning-quiz'];
export interface GhareebBackup {
  format:'qfr-ghareeb-v1'; createdAt:string;
  sessions:Session[];groups:SessionGroup[];reviews:ReviewSessionMeta[];
  cards:SRSCard[];reviewLogs:SRSReviewLog[];
  progress:Record<string,string>;
}
/** Only app-owned Ghareeb storage keys; never import arbitrary localStorage. */
export function backupStorageKeys(sessionIds:string[]) {
  return ['quran-app-ghareeb-progress','ghareeb-timed-preferences','ghareeb-timed-checkpoint-free',
    ...sessionIds.flatMap(s=>['quran-app-progress-'+s,'ghareeb-timed-checkpoint-'+s])];
}
export function readGhareebBackup(raw:string):GhareebBackup {
  if(raw.length>40_000_000)throw Error('حجم النسخة كبير جدًا');
  const d=JSON.parse(raw);
  if(!record(d)||d.format!=='qfr-ghareeb-v1'||typeof d.createdAt!=='string'||!record(d.progress))throw Error('صيغة النسخة غير مدعومة');
  const sessions=d.sessions,groups=d.groups,reviews=d.reviews,cards=d.cards,logs=d.reviewLogs;
  if(!Array.isArray(sessions)||!Array.isArray(groups)||!Array.isArray(reviews)||!Array.isArray(cards)||!Array.isArray(logs))throw Error('ملف ناقص');
  if(!sessions.every(s=>record(s)&&id(s.id)&&typeof s.name==='string'&&typeof s.type==='string'&&ghareebTypes.includes(s.type)&&page(s.currentPage)&&(s.startPage===undefined||page(s.startPage))&&(s.endPage===undefined||page(s.endPage))&&(s.startPage===undefined||s.endPage===undefined||Number(s.startPage)<=Number(s.endPage))&&typeof s.archived==='boolean'&&['active','paused','completed','archived'].includes(String(s.status))&&[s.createdAt,s.updatedAt,s.lastOpenedAt].every(positive)&&(s.quizSettings===undefined||record(s.quizSettings))&&(s.sections===undefined||(Array.isArray(s.sections)&&s.sections.every(t=>record(t)&&id(t.id)&&typeof t.title==='string'&&page(t.startPage)&&page(t.currentPage))))))throw Error('جلسة غير صالحة');
  if(!groups.every(g=>record(g)&&id(g.id)&&typeof g.name==='string'&&[g.createdAt,g.updatedAt,g.order].every(positive)))throw Error('مجلد غير صالح');
  if(!reviews.every(r=>record(r)&&r.portal==='ghareeb'&&id(r.id)&&typeof r.name==='string'&&typeof r.scopeLabel==='string'&&['new','due','mixed','flagged','archived-only','scope'].includes(String(r.sessionType))&&[r.createdAt,r.updatedAt,r.currentIdx].every(positive)&&typeof r.completed==='boolean'&&[r.cardIds,r.reviewedIds,r.archivedInSession,r.suspendedIds].every(strings)&&record(r.settings)&&record(r.ratingsMap)))throw Error('جلسة مراجعة غير صالحة');
  if(!cards.every(c=>record(c)&&c.type==='ghareeb'&&id(c.id)&&id(c.contentKey)&&page(c.page)&&typeof c.label==='string'&&record(c.meta)&&[c.easeFactor,c.interval,c.repetitions,c.nextReview,c.lastReview,c.createdAt].every(positive)))throw Error('بطاقة غير صالحة');
  const cardIds=new Set(cards.map(c=>c.id));
  if(!logs.every(l=>record(l)&&cardIds.has(l.cardId)&&Number.isInteger(l.rating)&&Number(l.rating)>=0&&Number(l.rating)<=5&&[l.timestamp,l.prevInterval,l.newInterval].every(positive)))throw Error('سجل مراجعة غير صالح');
  const allowed=new Set(backupStorageKeys(sessions.map(s=>s.id)));
  for(const [key,val] of Object.entries(d.progress)){
    if(!allowed.has(key)||typeof val!=='string'||val.length>100000)throw Error('تقدم غير صالح');
    const parsed=JSON.parse(val);if(!record(parsed))throw Error('تقدم غير صالح');
    if(key.startsWith('quran-app-')&&(!page(parsed.currentPage)||!Number.isInteger(parsed.currentWordIndex)||Number(parsed.currentWordIndex)<-1))throw Error('موضع قراءة غير صالح');
  }
  return d as unknown as GhareebBackup;
}
export function mergeMissing<T extends {id:string}>(existing:T[], incoming:T[]):T[]{
  const ids=new Set(existing.map(x=>x.id));return [...existing,...incoming.filter(x=>{if(ids.has(x.id))return false;ids.add(x.id);return true;})];
}
