import { signOut } from '@/auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  await signOut({ redirectTo: '/signin' });
}
