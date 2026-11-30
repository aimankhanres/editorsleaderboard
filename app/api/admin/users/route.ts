import { NextResponse } from 'next/server';
import { requireScreen } from '@/lib/guard';
import { ROLES, SCREENS, COMPONENTS, type Overrides, type Role, type Scope } from '@/lib/access';
import { inviteUser, listUsers, removeUser, updateUser, adminEmails, type UserInput } from '@/lib/users-store';
import { PEOPLE } from '@/lib/pods';
import { TEAMS, memberKey } from '@/lib/teams';

export const dynamic = 'force-dynamic';

const isEmail = (s: unknown): s is string => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

/** Only the fields an admin may set, checked */
function clean(body: Record<string, unknown>): UserInput {
  const out: UserInput = {};
  if (typeof body.name === 'string') out.name = body.name.trim().slice(0, 120) || null;
  if (ROLES.some(r => r.key === body.role)) out.role = body.role as Role;
  if (['invited', 'active', 'disabled'].includes(String(body.status))) out.status = body.status as UserInput['status'];
  if (Array.isArray(body.teams)) out.teams = body.teams.filter((t): t is string => typeof t === 'string' && TEAMS.some(x => x.id === t));
  if ('strategistKey' in body) out.strategistKey = typeof body.strategistKey === 'string' && body.strategistKey ? body.strategistKey.slice(0, 120) : null;
  if ('editorKey' in body) out.editorKey = typeof body.editorKey === 'string' && body.editorKey ? body.editorKey.slice(0, 60) : null;
  if (body.overrides && typeof body.overrides === 'object') {
    const o = body.overrides as Overrides; const ov: Overrides = {};
    for (const [k, v] of Object.entries(o.screens ?? {})) if (SCREENS.some(s => s.key === k) && typeof v === 'boolean') (ov.screens ??= {})[k as keyof NonNullable<Overrides['screens']>] = v;
    for (const [k, v] of Object.entries(o.components ?? {})) if (COMPONENTS.some(c => c.key === k) && typeof v === 'boolean') (ov.components ??= {})[k as keyof NonNullable<Overrides['components']>] = v;
    if (['all', 'team', 'own'].includes(String(o.scope))) ov.scope = o.scope as Scope;
    out.overrides = ov;
  }
  return out;
}

/** Users, plus the lists the admin screen links people to (teams, strategists, editors) */
export async function GET() {
  const g = await requireScreen('users');
  if (g.res) return g.res;
  const users = await listUsers();
  const bootstrap = adminEmails();
  return NextResponse.json({
    users: users.map(u => ({ ...u, locked: bootstrap.includes(u.email) })),
    options: {
      teams: TEAMS.map(t => ({ id: t.id, name: t.name, group: t.group })),
      strategists: Object.values(PEOPLE).map(p => ({ key: p.key, name: p.name, group: p.group })).sort((a, b) => a.name.localeCompare(b.name)),
      editors: [...new Map(TEAMS.flatMap(t => t.members.filter(m => m.id).map(m => [memberKey(m), { key: memberKey(m), name: m.name, team: t.name }]))).values()]
        .sort((a, b) => a.name.localeCompare(b.name)),
    },
  }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Invite: { email, name?, role, teams?, strategistKey?, editorKey?, overrides? } */
export async function POST(req: Request) {
  const g = await requireScreen('users');
  if (g.res) return g.res;
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  if (!isEmail(body.email)) return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 });
  const u = await inviteUser(body.email, clean(body), g.access.email);
  return NextResponse.json({ ok: true, user: u });
}

/** Change someone: { email, ...fields } */
export async function PATCH(req: Request) {
  const g = await requireScreen('users');
  if (g.res) return g.res;
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  if (!isEmail(body.email)) return NextResponse.json({ error: 'Unknown person' }, { status: 400 });
  const u = await updateUser(body.email, clean(body));
  if (!u) return NextResponse.json({ error: 'Unknown person' }, { status: 404 });
  return NextResponse.json({ ok: true, user: u });
}

/** Remove someone: ?email= (the ADMIN_EMAILS admins can't be removed here) */
export async function DELETE(req: Request) {
  const g = await requireScreen('users');
  if (g.res) return g.res;
  const email = new URL(req.url).searchParams.get('email');
  if (!isEmail(email)) return NextResponse.json({ error: 'Unknown person' }, { status: 400 });
  if (g.access.email && email.trim().toLowerCase() === g.access.email) return NextResponse.json({ error: "You can't remove yourself" }, { status: 400 });
  const ok = await removeUser(email);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'This admin is set in Vercel (ADMIN_EMAILS) and can only be removed there' }, { status: 400 });
}
