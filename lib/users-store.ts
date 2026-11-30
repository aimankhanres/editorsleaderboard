/**
 * Invited people and their access (table app_users). Emails live only in the database, never in the repo (it's public).
 * The first admins come from the ADMIN_EMAILS environment variable (comma-separated) and are created on first sign-in.
 */
import { q } from './db';
import { ROLES, type AppUser, type Overrides, type Role } from './access';

let ready: Promise<void> | null = null;
export function ensureUsersTable(): Promise<void> {
  ready ??= (async () => {
    await q(`CREATE TABLE IF NOT EXISTS app_users (
      email text PRIMARY KEY,
      name text,
      role text NOT NULL DEFAULT 'editor',
      status text NOT NULL DEFAULT 'invited',
      teams text[] NOT NULL DEFAULT '{}',
      strategist_key text,
      editor_key text,
      overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
      invited_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      last_login_at timestamptz
    )`);
  })().catch(e => { ready = null; throw e; });
  return ready;
}

type Row = { email: string; name: string | null; role: string; status: string; teams: string[] | null; strategist_key: string | null;
  editor_key: string | null; overrides: Overrides | null; invited_by: string | null; created_at: string | null; last_login_at: string | null };
const toUser = (r: Row): AppUser => ({
  email: r.email, name: r.name, role: (ROLES.some(x => x.key === r.role) ? r.role : 'editor') as Role,
  status: (['invited', 'active', 'disabled'].includes(r.status) ? r.status : 'invited') as AppUser['status'],
  teams: r.teams ?? [], strategistKey: r.strategist_key, editorKey: r.editor_key, overrides: r.overrides ?? {},
  invitedBy: r.invited_by, createdAt: r.created_at, lastLoginAt: r.last_login_at,
});

export const normEmail = (e: string) => e.trim().toLowerCase();
export const adminEmails = () => (process.env.ADMIN_EMAILS ?? '').split(',').map(normEmail).filter(Boolean);

export async function getUser(email: string): Promise<AppUser | null> {
  await ensureUsersTable();
  const rows = await q<Row>(`SELECT * FROM app_users WHERE email = $1`, [normEmail(email)]);
  return rows[0] ? toUser(rows[0]) : null;
}

export async function listUsers(): Promise<AppUser[]> {
  await ensureUsersTable();
  return (await q<Row>(`SELECT * FROM app_users ORDER BY role = 'admin' DESC, status, lower(coalesce(name, email))`)).map(toUser);
}

/** Called on Google sign-in. Returns the user when they may come in (invited, or a bootstrap admin), else null. */
export async function admitOnSignIn(email: string, name: string | null): Promise<AppUser | null> {
  const e = normEmail(email);
  await ensureUsersTable();
  if (adminEmails().includes(e)) {
    await q(`INSERT INTO app_users (email, name, role, status, last_login_at) VALUES ($1, $2, 'admin', 'active', now())
             ON CONFLICT (email) DO UPDATE SET role = 'admin', status = 'active', last_login_at = now(), name = COALESCE(app_users.name, EXCLUDED.name)`, [e, name]);
    return getUser(e);
  }
  const u = await getUser(e);
  if (!u || u.status === 'disabled') return null;
  await q(`UPDATE app_users SET status = 'active', last_login_at = now(), name = COALESCE(name, $2) WHERE email = $1`, [e, name]);
  return { ...u, status: 'active' };
}

export type UserInput = Partial<Pick<AppUser, 'name' | 'role' | 'status' | 'teams' | 'strategistKey' | 'editorKey' | 'overrides'>>;

export async function inviteUser(email: string, input: UserInput, by: string | null): Promise<AppUser> {
  const e = normEmail(email);
  await ensureUsersTable();
  await q(`INSERT INTO app_users (email, name, role, status, teams, strategist_key, editor_key, overrides, invited_by)
           VALUES ($1, $2, $3, 'invited', $4, $5, $6, $7::jsonb, $8)
           ON CONFLICT (email) DO UPDATE SET name = COALESCE(EXCLUDED.name, app_users.name), role = EXCLUDED.role,
             teams = EXCLUDED.teams, strategist_key = EXCLUDED.strategist_key, editor_key = EXCLUDED.editor_key,
             overrides = EXCLUDED.overrides, status = CASE WHEN app_users.status = 'disabled' THEN 'invited' ELSE app_users.status END`,
    [e, input.name ?? null, input.role ?? 'editor', input.teams ?? [], input.strategistKey ?? null, input.editorKey ?? null,
      JSON.stringify(input.overrides ?? {}), by]);
  return (await getUser(e))!;
}

export async function updateUser(email: string, input: UserInput): Promise<AppUser | null> {
  const e = normEmail(email);
  const cur = await getUser(e);
  if (!cur) return null;
  // A bootstrap admin (ADMIN_EMAILS) always stays an active admin
  const locked = adminEmails().includes(e);
  const next = { ...cur, ...input, ...(locked ? { role: 'admin' as Role, status: 'active' as const } : {}) };
  await q(`UPDATE app_users SET name = $2, role = $3, status = $4, teams = $5, strategist_key = $6, editor_key = $7, overrides = $8::jsonb WHERE email = $1`,
    [e, next.name, next.role, next.status, next.teams, next.strategistKey, next.editorKey, JSON.stringify(next.overrides ?? {})]);
  return getUser(e);
}

export async function removeUser(email: string): Promise<boolean> {
  const e = normEmail(email);
  if (adminEmails().includes(e)) return false;
  await ensureUsersTable();
  await q(`DELETE FROM app_users WHERE email = $1`, [e]);
  return true;
}
