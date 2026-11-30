/**
 * Server-side access checks for API routes. Reads the signed-in person fresh from app_users on every request, so a
 * change on the Users and access screen applies straight away. With sign-in off (no Google keys) everything is open.
 */
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { safeEqual } from './auth';
import { auth } from '@/auth';
import { authEnabled } from '@/auth.config';
import { OPEN_ACCESS, effectiveAccess, type Access, type ScreenKey } from './access';
import { adminEmails, getUser, normEmail } from './users-store';

export async function currentAccess(): Promise<Access | null> {
  if (!authEnabled()) return OPEN_ACCESS;
  // Approved by Aiman (Dec 1 2026): requests carrying the sync secret (CRON_SECRET) read as an admin, for audits
  const bearer = headers().get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const secret = process.env.CRON_SECRET;
  if (secret && bearer && safeEqual(bearer, secret)) return { ...OPEN_ACCESS, enabled: true, email: 'automation', name: 'Automation' };
  const session = await auth();
  const email = session?.user?.email ? normEmail(session.user.email) : null;
  if (!email) return null;
  const u = await getUser(email);
  if (u && u.status !== 'disabled') return effectiveAccess(u);
  if (adminEmails().includes(email)) return effectiveAccess({ email, name: session?.user?.name ?? null, role: 'admin', teams: [], strategistKey: null, editorKey: null, overrides: {} });
  return null;
}

/** The person's access when they may open any of `screens`, else a 401/403 response to return */
export async function requireScreen(...screens: ScreenKey[]): Promise<{ access: Access; res?: undefined } | { access?: undefined; res: NextResponse }> {
  const access = await currentAccess();
  if (!access) return { res: NextResponse.json({ error: 'Sign in required' }, { status: 401 }) };
  if (screens.length && !screens.some(s => access.screens.includes(s))) return { res: NextResponse.json({ error: "You don't have access to this screen" }, { status: 403 }) };
  return { access };
}

/** Admins only (connecting company accounts and similar); with sign-in off this stays open as before */
export async function requireAdmin(): Promise<{ access: Access; res?: undefined } | { access?: undefined; res: NextResponse }> {
  const access = await currentAccess();
  if (!access) return { res: NextResponse.json({ error: 'Sign in required' }, { status: 401 }) };
  if (access.role !== 'admin') return { res: NextResponse.json({ error: 'Admins only' }, { status: 403 }) };
  return { access };
}
