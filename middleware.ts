import NextAuth from 'next-auth';
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { authConfig, authEnabled } from './auth.config';

/**
 * Every page and API route needs a signed-in, invited person once Google sign-in is configured (auth.config.ts).
 * Left open: the sign-in page, Auth.js itself, and the routes the GitHub sync workflow calls with CRON_SECRET (they
 * check that secret themselves). What each person may see is enforced per route by lib/guard.ts.
 */
const { auth } = NextAuth(authConfig);

const OPEN = [/^\/signin/, /^\/privacy/, /^\/api\/auth\//, /^\/api\/sync/, /^\/api\/tasks-sync/, /^\/api\/clickup-webhook/, /^\/api\/frame\/status/, /^\/api\/frame\/sync/];

const signedIn = auth(req => {
  const { pathname, search } = req.nextUrl;
  if (OPEN.some(r => r.test(pathname))) return NextResponse.next();
  // Approved by Aiman (Dec 1 2026): API requests with the sync secret go through; the route checks it again (lib/guard.ts)
  const secret = process.env.CRON_SECRET;
  if (secret && pathname.startsWith('/api/') && req.headers.get('authorization') === `Bearer ${secret}`) return NextResponse.next();
  if (req.auth?.user?.email) return NextResponse.next();
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  const url = new URL('/signin', req.nextUrl.origin);
  if (pathname !== '/') url.searchParams.set('next', pathname + search);
  return NextResponse.redirect(url);
});

// With sign-in not configured, don't even ask Auth.js (it would complain about the missing secret on every request)
export default function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (!authEnabled()) return NextResponse.next();
  return (signedIn as unknown as (r: NextRequest, e: NextFetchEvent) => ReturnType<typeof NextResponse.next>)(req, ev);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon).*)'] };
