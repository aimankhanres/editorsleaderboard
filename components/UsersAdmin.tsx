'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ADMIN_ONLY, COMPONENTS, ROLES, ROLE_DEFAULTS, SCREENS, effectiveAccess, type AppUser, type Overrides, type Role, type Scope } from '@/lib/access';
import { useAccess } from './AccessContext';

type Opt = { teams: { id: string; name: string; group: string }[]; strategists: { key: string; name: string; group: string }[]; editors: { key: string; name: string; team: string }[] };
type Row = AppUser & { locked: boolean };
const SCOPES: { key: Scope; label: string }[] = [{ key: 'all', label: 'Everyone' }, { key: 'team', label: 'Their team(s)' }, { key: 'own', label: 'Only their own row' }];
const roleLabel = (r: Role) => ROLES.find(x => x.key === r)?.label ?? r;
const when = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—');

/** Admin screen: invite people, set their role, what they're linked to, and which screens and parts they see */
export default function UsersAdmin() {
  const me = useAccess();
  const [users, setUsers] = useState<Row[] | null>(null);
  const [opt, setOpt] = useState<Opt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/users', { cache: 'no-store' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setError(j.error ?? 'Could not load users'); return; }
    setUsers(j.users); setOpt(j.options); setError(null);
  }, []);
  useEffect(() => { load(); }, [load]);

  const send = async (method: 'POST' | 'PATCH', body: unknown) => {
    const res = await fetch('/api/admin/users', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setError(j.error ?? 'Save failed'); return false; }
    setError(null); await load(); return true;
  };
  const remove = async (u: Row) => {
    if (!window.confirm(`Remove ${u.name ?? u.email}? They won't be able to sign in any more.`)) return;
    const res = await fetch(`/api/admin/users?email=${encodeURIComponent(u.email)}`, { method: 'DELETE' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) setError(j.error ?? 'Remove failed'); else { setOpen(null); await load(); }
  };

  if (!me.enabled) {
    return (
      <main className="wrap">
        <header className="top"><div><div className="crumb">Settings</div><h1>Users and access</h1></div></header>
        <div className="banner">Sign-in isn&apos;t switched on yet, so everyone with the link sees everything. Add the Google keys in Vercel to turn it on, then invite people here.</div>
      </main>
    );
  }

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <div className="crumb">Settings</div>
          <h1>Users and access</h1>
          <p className="sub">Invite people by the Google email they sign in with, then choose what they can see. Changes apply the next time their page loads.</p>
        </div>
        <button className="btn-primary" onClick={() => setInviting(v => !v)}>{inviting ? 'Close' : '+ Invite'}</button>
      </header>
      {error && <div className="banner">{error}</div>}
      {inviting && opt && <InviteForm opt={opt} onCancel={() => setInviting(false)} onSave={async b => { if (await send('POST', b)) setInviting(false); }} />}
      {!users ? <div className="empty">Loading…</div> : (
        <div className="card table-frame">
          <table className="dtable">
            <thead><tr><th>Person</th><th>Role</th><th>Limited to</th><th>Status</th><th>Last sign-in</th></tr></thead>
            <tbody>
              {users.map(u => {
                const a = effectiveAccess(u);
                const limited = a.scope === 'all' ? 'Everything they can open' : a.scope === 'team' ? (u.teams.map(t => opt?.teams.find(x => x.id === t)?.name ?? t).join(', ') || 'No team set') : (u.strategistKey ? opt?.strategists.find(s => s.key === u.strategistKey)?.name ?? u.strategistKey : u.editorKey ? opt?.editors.find(e => e.key === u.editorKey)?.name ?? u.editorKey : 'Nobody linked yet');
                const isOpen = open === u.email;
                return (
                  <FragmentRow key={u.email}>
                    <tr className={`drow ${isOpen ? 'open' : ''}`} onClick={() => setOpen(isOpen ? null : u.email)}>
                      <td><div className="name">{u.name ?? u.email}</div><div className="role">{u.email}{u.locked ? ' · set in Vercel' : ''}</div></td>
                      <td><span className={`role-pill r-${u.role}`}>{roleLabel(u.role)}</span></td>
                      <td className="muted">{limited}</td>
                      <td><span className={`status-pill s-${u.status}`}>{u.status === 'invited' ? 'Invited' : u.status === 'active' ? 'Active' : 'Disabled'}</span></td>
                      <td className="muted">{when(u.lastLoginAt)}</td>
                    </tr>
                    {isOpen && opt && (
                      <tr className="dsub"><td colSpan={5}>
                        <UserEditor u={u} opt={opt} self={u.email === me.email} onSave={b => send('PATCH', { email: u.email, ...(b as object) })} onRemove={() => remove(u)} />
                      </td></tr>
                    )}
                  </FragmentRow>
                );
              })}
            </tbody>
          </table>
          {!users.length && <div className="empty">Nobody invited yet.</div>}
        </div>
      )}
      <p className="cap-foot">Roles: {ROLES.map(r => `${r.label}: ${r.hint}`).join(' · ')}. Everything is checked on the server, so hidden screens and data can&apos;t be opened by link either.</p>
    </main>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) { return <>{children}</>; }

type Draft = { name: string; role: Role; teams: string[]; strategistKey: string; editorKey: string; overrides: Overrides; status?: AppUser['status'] };

/** Who someone is linked to: their team(s), their strategist row, their editor row */
function Links({ d, set, opt }: { d: Draft; set: (p: Partial<Draft>) => void; opt: Opt }) {
  return (
    <div className="ua-links">
      <label>Team(s) for a team lead
        <div className="ua-chips">{opt.teams.map(t => (
          <button type="button" key={t.id} className={d.teams.includes(t.id) ? 'on' : ''} onClick={() => set({ teams: d.teams.includes(t.id) ? d.teams.filter(x => x !== t.id) : [...d.teams, t.id] })}>{t.name}</button>
        ))}</div>
      </label>
      <label>Strategist they are
        <select value={d.strategistKey} onChange={e => set({ strategistKey: e.target.value })}>
          <option value="">Not a strategist</option>
          {opt.strategists.map(s => <option key={s.key} value={s.key}>{s.name} ({s.group})</option>)}
        </select>
      </label>
      <label>Editor they are
        <select value={d.editorKey} onChange={e => set({ editorKey: e.target.value })}>
          <option value="">Not an editor</option>
          {opt.editors.map(e => <option key={e.key} value={e.key}>{e.name} ({e.team})</option>)}
        </select>
      </label>
    </div>
  );
}

function InviteForm({ opt, onSave, onCancel }: { opt: Opt; onSave: (b: unknown) => void; onCancel: () => void }) {
  const [email, setEmail] = useState('');
  const [d, setD] = useState<Draft>({ name: '', role: 'strategist', teams: [], strategistKey: '', editorKey: '', overrides: {} });
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<Draft>) => setD(x => ({ ...x, ...p }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErr('Enter the Google email they sign in with'); return; }
    if (d.role === 'strategist' && !d.strategistKey) { setErr('Pick which strategist they are, so they only see their own numbers'); return; }
    if (d.role === 'team_lead' && !d.teams.length) { setErr('Pick at least one team for a team lead'); return; }
    if (d.role === 'editor' && !d.editorKey) { setErr('Pick which editor they are'); return; }
    onSave({ email: email.trim(), ...d });
  };
  return (
    <form className="card ua-form" onSubmit={submit}>
      <div className="ua-row">
        <label>Google email<input type="email" placeholder="name@company.com" value={email} onChange={e => { setEmail(e.target.value); setErr(null); }} /></label>
        <label>Name<input placeholder="Lucas Correia" value={d.name} onChange={e => set({ name: e.target.value })} /></label>
        <label>Role
          <select value={d.role} onChange={e => { set({ role: e.target.value as Role }); setErr(null); }}>
            {ROLES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
      </div>
      <p className="muted" style={{ margin: '0 0 8px' }}>{ROLES.find(r => r.key === d.role)?.hint}</p>
      <Links d={d} set={p => { set(p); setErr(null); }} opt={opt} />
      {err && <p className="ua-err">{err}</p>}
      <div className="ua-actions"><button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button><button className="btn-primary" type="submit">Send invite</button></div>
      <p className="faint" style={{ fontSize: 12.5, margin: 0 }}>No email is sent: tell them to open the dashboard and sign in with this Google account.</p>
    </form>
  );
}

function UserEditor({ u, opt, self, onSave, onRemove }: { u: Row; opt: Opt; self: boolean; onSave: (b: unknown) => Promise<boolean>; onRemove: () => void }) {
  const [d, setD] = useState<Draft>({ name: u.name ?? '', role: u.role, teams: u.teams, strategistKey: u.strategistKey ?? '', editorKey: u.editorKey ?? '', overrides: u.overrides ?? {}, status: u.status });
  const [saved, setSaved] = useState(false);
  const set = (p: Partial<Draft>) => { setD(x => ({ ...x, ...p })); setSaved(false); };
  const eff = useMemo(() => effectiveAccess({ email: u.email, name: d.name, role: d.role, teams: d.teams, strategistKey: d.strategistKey || null, editorKey: d.editorKey || null, overrides: d.overrides }), [d, u.email]);
  const def = ROLE_DEFAULTS[d.role];
  const toggleScreen = (k: (typeof SCREENS)[number]['key']) => {
    const now = eff.screens.includes(k); const dflt = def.screens.includes(k);
    const screens = { ...(d.overrides.screens ?? {}) }; if (!now === dflt) delete screens[k]; else screens[k] = !now;
    set({ overrides: { ...d.overrides, screens } });
  };
  const toggleComp = (k: (typeof COMPONENTS)[number]['key']) => {
    const now = eff.components.includes(k); const dflt = def.components.includes(k);
    const components = { ...(d.overrides.components ?? {}) }; if (!now === dflt) delete components[k]; else components[k] = !now;
    set({ overrides: { ...d.overrides, components } });
  };
  const changed = (d.overrides.screens && Object.keys(d.overrides.screens).length) || (d.overrides.components && Object.keys(d.overrides.components).length) || d.overrides.scope;
  return (
    <div className="ua-edit" onClick={e => e.stopPropagation()}>
      <div className="ua-row">
        <label>Name<input value={d.name} onChange={e => set({ name: e.target.value })} /></label>
        <label>Role
          <select value={d.role} disabled={u.locked} onChange={e => set({ role: e.target.value as Role })}>
            {ROLES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <label>Status
          <select value={d.status} disabled={u.locked || self} onChange={e => set({ status: e.target.value as AppUser['status'] })}>
            <option value="invited">Invited</option><option value="active">Active</option><option value="disabled">Disabled (can't sign in)</option>
          </select>
        </label>
      </div>
      <Links d={d} set={set} opt={opt} />
      {d.role !== 'admin' && (
        <div className="ua-grid">
          <div><div className="ua-h">Screens</div>
            {SCREENS.filter(s => !ADMIN_ONLY.includes(s.key)).map(s => <Toggle key={s.key} on={eff.screens.includes(s.key)} changed={d.overrides.screens?.[s.key] != null} label={s.label} onClick={() => toggleScreen(s.key)} />)}
          </div>
          <div><div className="ua-h">On the screens they see</div>
            {COMPONENTS.map(c => <Toggle key={c.key} on={eff.components.includes(c.key)} changed={d.overrides.components?.[c.key] != null} label={c.label} hint={c.hint} onClick={() => toggleComp(c.key)} />)}
          </div>
          <div><div className="ua-h">Data shown</div>
            {SCOPES.map(s => (
              <label key={s.key} className="ua-radio"><input type="radio" checked={eff.scope === s.key} onChange={() => set({ overrides: { ...d.overrides, scope: s.key === def.scope ? undefined : s.key } })} />{s.label}{s.key === def.scope ? <span className="faint"> (role default)</span> : null}</label>
            ))}
          </div>
        </div>
      )}
      <div className="ua-actions">
        {!u.locked && !self && <button className="btn-ghost danger" onClick={onRemove}>Remove</button>}
        {changed ? <button className="btn-ghost" onClick={() => set({ overrides: {} })}>Reset to role defaults</button> : null}
        <span style={{ flex: 1 }} />
        {saved && <span className="muted">Saved</span>}
        <button className="btn-primary" onClick={async () => { if (await onSave({ name: d.name, role: d.role, status: d.status, teams: d.teams, strategistKey: d.strategistKey || null, editorKey: d.editorKey || null, overrides: d.overrides })) setSaved(true); }}>Save</button>
      </div>
    </div>
  );
}

function Toggle({ on, label, hint, changed, onClick }: { on: boolean; label: string; hint?: string; changed?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="ua-toggle" onClick={onClick} title={hint} aria-pressed={on}>
      <span className={`sw ${on ? 'on' : ''}`} />{label}{changed && <span className="ua-changed">changed</span>}
    </button>
  );
}
