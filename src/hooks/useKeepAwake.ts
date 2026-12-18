import {useEffect} from 'react';
/** Hold and reacquire the screen lock only while an active reading owns it. */
export function useKeepAwake(enabled:boolean){
  useEffect(()=>{
    if(!enabled||!('wakeLock' in navigator))return;
    let cancelled=false,pending=false,lock:WakeLockSentinel|null=null;
    const acquire=async()=>{
      if(cancelled||pending||lock||document.visibilityState!=='visible')return;
      pending=true;
      try{
        const next=await navigator.wakeLock.request('screen');
        if(cancelled||document.visibilityState!=='visible'){await next.release().catch(()=>{});return;}
        lock=next;
        next.addEventListener('release',()=>{if(lock===next)lock=null;},{once:true});
      }catch{/* some platforms do not permit wake lock */}finally{pending=false;}
    };
    void acquire();
    const visibility=()=>{if(document.visibilityState==='visible')void acquire();};
    document.addEventListener('visibilitychange',visibility);
    return()=>{cancelled=true;document.removeEventListener('visibilitychange',visibility);void lock?.release().catch(()=>{});lock=null;};
  },[enabled]);
}
