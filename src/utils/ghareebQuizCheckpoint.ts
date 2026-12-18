/** Checkpoints use permanent word keys, never a random history position as a question index. */
export function restoreQuizHistory(keys: string[], data: unknown, legacyIndex=0) {
  const obj=data && typeof data==='object' ? data as Record<string,unknown> : {};
  const byKey=new Map(keys.map((key,index)=>[key,index]));
  const oldHistory=Array.isArray(obj.historyKeys)?obj.historyKeys:[];
  const oldPos=typeof obj.histPos==='number'&&Number.isInteger(obj.histPos)?obj.histPos:0;
  const history:number[]=[];const posMap=new Map<number,number>();
  oldHistory.forEach((key,index)=>{if(typeof key==='string'&&byKey.has(key)){posMap.set(index,history.length);history.push(byKey.get(key)!);}});
  const restored=history.length>0;
  if(!restored && keys.length)history.push(Math.max(0,Math.min(keys.length-1,Number.isInteger(legacyIndex)?legacyIndex:0)));
  const waiting=restored&&oldPos===oldHistory.length;
  const histPos=waiting?history.length:restored?(posMap.get(oldPos)??Math.min(history.length-1,Math.max(0,oldPos))):0;
  const solvedPositions=restored&&Array.isArray(obj.solvedPositions)?obj.solvedPositions.flatMap(n=>typeof n==='number'&&posMap.has(n)?[posMap.get(n)!]:[]):[];
  const num=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:0;
  return {history,histPos,solvedPositions,restored,correct:num(obj.correct),wrong:num(obj.wrong),wrongCount:num(obj.wrongCount),pendingRateCardId:typeof obj.pendingRateCardId==='string'&&posMap.has(oldPos)?obj.pendingRateCardId:null};
}
export function quizAnswerMatches(clickedKey:string, acceptedKeys:Set<string>, canon:string, acceptedCanon:Set<string>) {
  // Rendered dictionary positions have precedence. Equal text at a different
  // keyed location with a different meaning is not automatically accepted.
  return clickedKey ? acceptedKeys.has(clickedKey) : !!canon && acceptedCanon.has(canon);
}
export function nextUnseenQuizIndices(questionCount:number, history:number[]) {
  const seen=new Set(history);
  return Array.from({length:questionCount},(_,i)=>i).filter(i=>!seen.has(i));
}
