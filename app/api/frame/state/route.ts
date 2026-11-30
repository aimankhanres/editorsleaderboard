import { NextResponse } from 'next/server';
import { requireScreen } from '@/lib/guard';
import { connected, frameConfigured } from '@/lib/frame';

export const dynamic = 'force-dynamic';

/** Public: whether Frame.io is set up and connected (no details) */
export async function GET() {
  const g = await requireScreen();
  if (g.res) return g.res;
  const configured = frameConfigured();
  return NextResponse.json({ configured, connected: configured ? await connected().catch(() => false) : false });
}
