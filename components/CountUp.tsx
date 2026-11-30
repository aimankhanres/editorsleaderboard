'use client';

import { useEffect, useRef, useState } from 'react';
import { money } from '@/lib/format';

/**
 * A money figure that counts up from 0 when it first appears (podium spend). Re-runs only when the value changes
 * a lot (a new period), not on the 60s refresh. People who prefer reduced motion get the final number straight away.
 */
export default function CountUp({ value, ms = 1100 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(value);
  const last = useRef<number | null>(null);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // small refreshes (a sync adding a few dollars) just update; a first render or a new period animates
    if (reduce || (from != null && Math.abs(value - from) < Math.max(1, from) * 0.02)) { setShown(value); return; }
    let raf = 0;
    const start = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(value * eased);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    setShown(0);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <span aria-label={money(value)}>{money(shown)}</span>;
}
