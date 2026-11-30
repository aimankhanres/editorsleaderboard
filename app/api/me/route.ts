import { NextResponse } from 'next/server';
import { currentAccess } from '@/lib/guard';

export const dynamic = 'force-dynamic';

/** What the signed-in person may see (the UI uses it to show only allowed screens and parts) */
export async function GET() {
  const access = await currentAccess();
  if (!access) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  return NextResponse.json(access, { headers: { 'Cache-Control': 'no-store' } });
}
