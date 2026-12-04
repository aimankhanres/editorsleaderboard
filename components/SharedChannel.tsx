'use client';

import { useEffect, useState } from 'react';
import type { ChannelView } from '@/lib/channels';

/**
 * One channel choice for the attribution screens (Aiman, Dec 4 2026): Editors, Teams and Strategists all open on Meta,
 * and a channel picked on one screen carries to the next in the same browser tab (sessionStorage, like the dates).
 */
const KEY = 'creative-ops-channel';
export const DEFAULT_CHANNEL: ChannelView = 'meta';
export const CHANNEL_NAME: Record<ChannelView, string> = { meta: 'Meta', google: 'Google video', all: 'Meta + Google video' };

function read(): ChannelView | null {
  try { const v = sessionStorage.getItem(KEY); return v === 'meta' || v === 'google' || v === 'all' ? v : null; } catch { return null; }
}

export function useSharedChannel(): [ChannelView, (c: ChannelView) => void] {
  const [channel, setChannel] = useState<ChannelView>(DEFAULT_CHANNEL);
  useEffect(() => { const s = read(); if (s) setChannel(s); }, []);
  const set = (c: ChannelView) => { setChannel(c); try { sessionStorage.setItem(KEY, c); } catch { /* storage unavailable */ } };
  return [channel, set];
}

export function ChannelSwitch({ value, onChange }: { value: ChannelView; onChange: (c: ChannelView) => void }) {
  return (
    <div className="seg" role="tablist" aria-label="Channel">
      {(['meta', 'google', 'all'] as const).map(c => (
        <button key={c} role="tab" aria-selected={value === c} className={value === c ? 'on' : ''} onClick={() => onChange(c)}>
          {c === 'meta' ? 'Meta' : c === 'google' ? 'Google' : 'Meta + Google'}
        </button>
      ))}
    </div>
  );
}
