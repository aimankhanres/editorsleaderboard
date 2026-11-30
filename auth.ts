import NextAuth from 'next-auth';
import { authConfig } from './auth.config';
import { admitOnSignIn } from './lib/users-store';

/** Full Auth.js setup (Node runtime): only invited people (and ADMIN_EMAILS) get past Google sign-in */
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    async signIn({ user }) {
      if (!user.email) return '/signin?error=no_email';
      const u = await admitOnSignIn(user.email, user.name ?? null);
      return u ? true : '/signin?error=not_invited';
    },
  },
});
