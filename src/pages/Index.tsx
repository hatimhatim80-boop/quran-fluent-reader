import { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { QuranReader } from '@/components/QuranReader';
import { useSessionsStore } from '@/stores/sessionsStore';
import { isGhareebSession } from '@/utils/ghareebSessionSafety';

export default function Index() {
  const [params] = useSearchParams();
  const id = params.get('sessionId');
  const [ready,setReady] = useState(useSessionsStore.persist.hasHydrated);
  useEffect(() => {
    const unsub=useSessionsStore.persist.onFinishHydration(()=>setReady(true));
    if(useSessionsStore.persist.hasHydrated())setReady(true);
    return unsub;
  },[]);
  const session = useSessionsStore(s=>s.sessions.find(x=>x.id===id));
  if(id && !ready) return <div className="p-8 text-center font-arabic" role="status">جاري تحميل الجلسة المحفوظة…</div>;
  if(id && (!session || session.archived || !isGhareebSession(session.type))) return <div className="p-8 text-center font-arabic space-y-4" dir="rtl"><p role="alert">هذه الجلسة غير متاحة في بوابة الغريب.</p><Link className="text-primary underline" to="/sessions">العودة إلى الجلسات</Link></div>;
  return <QuranReader key={id ?? 'free-ghareeb'} />;
}
