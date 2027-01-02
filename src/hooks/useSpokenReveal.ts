import { useLayoutEffect, useRef, useState } from 'react';
import { endsAtWaqf } from '@/utils/reviewText';

/** A single live match should appear before the next paint. Animate a batch
 * in order, but don't queue up a previous phrase after the reciter resumes.
 * Only positions the matcher already accepted may become visible. */
export function useSpokenReveal(identity: string, target: number, words: readonly string[]) {
  const [shown, setShown] = useState(0);
  const current = useRef(identity);

  useLayoutEffect(() => {
    if (identity !== current.current || target < shown || !target) {
      current.current = identity;
      setShown(0);
      return;
    }
    if (shown >= target) return;
    // Catch up to the first matched word following the last pause.
    for (let i=target-1; i>=shown && i>0; --i) {
      if (endsAtWaqf(words[i-1])) {
        setShown(i+1);
        return;
      }
    }
    if (target === shown+1 || !shown) {
      setShown(shown+1);
      return;
    }
    const frame = requestAnimationFrame(() => setShown(shown + Math.ceil((target-shown)/8)));
    return () => cancelAnimationFrame(frame);
  }, [identity, target, shown, words]);

  return identity === current.current ? Math.min(target, shown) : 0;
}
