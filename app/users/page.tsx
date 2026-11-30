import type { Metadata } from 'next';
import UsersAdmin from '@/components/UsersAdmin';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Users and access' };

export default function Page() {
  return <UsersAdmin />;
}
