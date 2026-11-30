import type { NextAuthConfig } from 'next-auth';
import Google from 'next-auth/providers/google';

/**
 * Google sign-in (Auth.js), edge-safe part shared with middleware.ts. Sign-in is ON only when all three keys are set
 * in Vercel (AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET, AUTH_SECRET); without them the dashboard stays open as before, so a
 * deploy can never lock everyone out. Who may come in is decided in auth.ts (invited users, ADMIN_EMAILS).
 */
export const authEnabled = () => !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET && process.env.AUTH_SECRET);

export const authConfig = {
  providers: [Google({ authorization: { params: { prompt: 'select_account' } } })],
  pages: { signIn: '/signin', error: '/signin' },
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
  trustHost: true,
} satisfies NextAuthConfig;
