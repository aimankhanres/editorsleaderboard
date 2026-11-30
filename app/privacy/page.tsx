import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy' };

/** Public privacy notice (needed for Google sign-in); open without signing in */
export default function Privacy() {
  return (
    <main className="signin-wrap">
      <div className="signin-card" style={{ maxWidth: 640, textAlign: 'left', alignItems: 'stretch' }}>
        <h1>Creative Ops: privacy</h1>
        <p>Creative Ops is an internal dashboard for Resilia&apos;s creative team. Only people invited by an admin can sign in.</p>
        <p><b>What we collect when you sign in with Google:</b> your name, email address and profile photo, used only to check that you were
          invited and to show you the screens you have access to. We also record when you last signed in.</p>
        <p><b>What we don&apos;t do:</b> we don&apos;t read your Gmail, Drive or any other Google data, we don&apos;t sell or share your
          information, and we don&apos;t use it for advertising.</p>
        <p><b>Removal:</b> an admin can remove your access at any time, which deletes your record. Questions or requests: contact the
          Resilia creative operations team.</p>
        <p className="faint" style={{ fontSize: 12.5 }}>Last updated 1 December 2026.</p>
      </div>
    </main>
  );
}
