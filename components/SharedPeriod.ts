'use client';

import { useEffect, useRef } from 'react';

/**
 * One date selection shared by every screen (Aiman, Dec 1 2026): pick dates on one screen and the next screen opens on
 * the same dates. Kept for the browser tab (sessionStorage), so it survives reloads; a new tab starts on the defaults.
 */
export type Sel = { from: string; to: string };
const KEY = 'creative-ops-period';
let memo: Sel | null | undefined;

export function getSharedPeriod(): Sel | null {
  if (memo !== undefined) return memo;
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    memo = v && typeof v.from === 'string' && typeof v.to === 'string' ? v : null;
  } catch { memo = null; }
  return memo ?? null;
}

export function setSharedPeriod(s: Sel | null) {
  memo = s;
  try { if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

const lastDay = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
export const wholeMonth = (m: string): Sel => ({ from: `${m}-01`, to: lastDay(m) });

/**
 * Keeps a screen in step with the shared selection: when the screen opens it takes the shared dates (`apply`), and
 * whenever the screen's own dates change afterwards (`current`) they become the shared dates.
 */
export function useSharedPeriod(current: Sel | null, apply: (s: Sel) => void) {
  const first = useRef(true);
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const s = getSharedPeriod();
    if (s) applyRef.current(s);
  }, []);
  const key = current ? `${current.from}|${current.to}` : '';
  useEffect(() => {
    // the screen's starting dates (before it took the shared ones) must not overwrite the shared selection
    if (first.current) { first.current = false; return; }
    if (current) setSharedPeriod(current);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}
