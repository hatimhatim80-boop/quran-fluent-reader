import { useLayoutEffect, useRef, useState } from 'react';

/** A single callback can contain an entire utterance. Display its matched
 * prefix in order, never advancing past the recognizer. An isolated match
 * appears immediately. A backlog catches up at a faster pace. */
export function useSpokenReveal(identity: string, target: number) {
  const [shown, setShown] = useState(0);
  const current = useRef(identity);
  const nextAt = useRef(0);

  useLayoutEffect(() => {
    if (identity !== current.current || target < shown || !target) {
      current.current = identity;
      nextAt.current = 0;
      setShown(0);
      return;
    }
    if (shown >= target) return;
    const advance = () => {
      nextAt.current = performance.now() + Math.min(115, Math.max(25, 800 / (target - shown)));
      setShown(shown + 1);
    };
    const wait = nextAt.current - performance.now();
    if (wait <= 0) { advance(); return; }
    const timer = setTimeout(advance, wait);
    return () => clearTimeout(timer);
  }, [identity, target, shown]);

  return identity === current.current ? Math.min(target, shown) : 0;
}
