import {useCallback,useEffect,useMemo,useState} from 'react';
function read(key:string):ReadonlySet<string>{
  try{const raw=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(raw))return new Set(raw.filter(x=>typeof x==='string'&&x.length<=500).slice(0,1500));}catch{}
  return new Set();
}
/** The seen state belongs to an individual page and reading session, not a pointer. */
export function useGhareebSeenWords(scope:string,page:number){
  const key='ghareeb-seen-v1-'+scope+'-p'+page;
  const initial=useMemo(()=>read(key),[key]);
  const [cache,setCache]=useState<{key:string;values:ReadonlySet<string>} | null>(null);
  const keys=cache?.key===key?cache.values:initial;
  const mark=useCallback((wordKey:string)=>{
    if(!wordKey||wordKey.length>500)return;
    setCache(prev=>{
      const prior=prev?.key===key?prev.values:initial;
      if(prior.has(wordKey)||prior.size>=1500)return prev;
      return {key,values:new Set([...prior,wordKey])};
    });
  },[key,initial]);
  const reset=useCallback(()=>setCache({key,values:new Set()}),[key]);
  useEffect(()=>{if(cache?.key!==key)return;try{localStorage.setItem(key,JSON.stringify([...cache.values]));}catch{/* local storage may be unavailable */}},[key,cache]);
  return {keys,mark,reset};
}
