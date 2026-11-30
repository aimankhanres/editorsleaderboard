import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth, signIn } from '@/auth';
import { authEnabled } from '@/auth.config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in' };

const ERRORS: Record<string, string> = {
  not_invited: "This Google account hasn't been invited yet. Ask an admin to invite the exact email you signed in with.",
  no_email: "Google didn't share an email address for this account. Try another account.",
  AccessDenied: "This Google account hasn't been invited yet. Ask an admin to invite the exact email you signed in with.",
  Configuration: 'Sign-in is not set up correctly. Ask an admin to check the Google keys in Vercel.',
};

export default async function SignIn({ searchParams }: { searchParams: { error?: string; next?: string } }) {
  const enabled = authEnabled();
  if (enabled) {
    const session = await auth();
    if (session?.user?.email && !searchParams.error) redirect(searchParams.next?.startsWith('/') ? searchParams.next : '/');
  }
  const next = searchParams.next?.startsWith('/') ? searchParams.next : '/';
  const error = searchParams.error ? ERRORS[searchParams.error] ?? "Sign-in didn't finish. Try again." : null;
  return (
    <main className="signin-wrap">
      <div className="signin-card">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon.svg" alt="" width={44} height={44} />
        <h1>Creative Ops</h1>
        {enabled ? (
          <>
            <p className="muted">Sign in with the Google account you were invited with.</p>
            {error && <div className="banner">{error}</div>}
            <form action={async () => { 'use server'; await signIn('google', { redirectTo: next }); }}>
              <button className="google-btn" type="submit">
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                Continue with Google
              </button>
            </form>
            <p className="faint" style={{ fontSize: 12.5 }}>Not invited? Ask an admin for access.</p>
          </>
        ) : (
          <>
            <p className="muted">Sign-in isn&apos;t switched on yet. The dashboard is open to anyone with the link until the Google keys are added in Vercel.</p>
            <a className="google-btn" href="/">Open the dashboard</a>
          </>
        )}
      </div>
    </main>
  );
}
