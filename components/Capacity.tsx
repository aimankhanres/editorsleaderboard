'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { CapacityMember, CapacityPayload, CapacityTeam, Pace } from '@/lib/capacity';
import { ago, initials } from '@/lib/format';
import DateRangePicker, { isMonWeek } from './DateRangePicker';
import { useSharedPeriod } from './SharedPeriod';
import { useCan } from './AccessContext';

const POLL_MS = 5 * 60_000;
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const PACE: Record<Pace, { label: string; cls: string }> = {
  met: { label: 'KPI met', cls: 'met' },
  on: { label: 'On pace', cls: 'on' },
  behind: { label: 'Behind', cls: 'behind' },
  none: { label: 'Not tracked', cls: 'none' },
  lead: { label: 'Lead · manages', cls: 'lead' },
};
const TIER_LABEL = { lead: 'Lead', senior: 'Senior', editor: 'Editor' } as const;
const TIER_ORDER = { lead: 0, senior: 1, editor: 2 } as const;
type Scope = 'all' | 'internal' | 'agency';
const SCOPES: { id: Scope; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'internal', label: 'Internal' }, { id: 'agency', label: 'Agency' }];
const scopeOf = (t: { group: string }): Scope => (t.group === 'Agency' ? 'agency' : 'internal');

const fmtDay = (ymd: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const dowOf = (ymd: string) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0
const spanDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5) + 1;
type Range = { from: string; to: string };

const skuLabel = (name: string) => name.replace(/\s+(Internal|Variations|Agency)$/, '').replace(/^Cin$/, 'Cinnamon');

const fmtMin = (m: number) => (m >= 600 ? `${Math.round(m / 60).toLocaleString()} h` : `${Math.round(m).toLocaleString()} min`);

export default function Capacity() {
  const [week, setWeek] = useState<string | null>(null);
  const [range, setRange] = useState<Range | null>(null);
  // Same dates as the last screen: a Monday-to-Sunday week opens as that week, anything else as a range (92 days at most)
  useSharedPeriod(range ?? (week ? { from: week, to: addDays(week, 6) } : null), s => {
    if (isMonWeek(s)) { setRange(null); setWeek(s.from); return; }
    const days = Math.round((Date.parse(s.to) - Date.parse(s.from)) / 86_400_000) + 1;
    setRange(days > 92 ? { from: addDays(s.to, -91), to: s.to } : s);
  });
  const [showIdle, setShowIdle] = useState(false);
  const [data, setData] = useState<CapacityPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 'all' | 'internal' | 'agency' (every team in that scope) or one team id
  const [group, setGroup] = useState<string>('all');
  const [query, setQuery] = useState('');
  const seq = useRef(0);

  const load = useCallback(async (w: string | null, r: Range | null) => {
    const mine = ++seq.current;
    try {
      const qs = r ? `?from=${r.from}&to=${r.to}` : w ? `?week=${w}` : '';
      const res = await fetch(`/api/capacity${qs}`, { cache: 'no-store' });
      const json = await res.json();
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setData(json); setError(null);
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    try { const g = localStorage.getItem('capSel'); if (g) setGroup(g); } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    load(week, range);
    const id = setInterval(() => load(week, range), POLL_MS);
    return () => clearInterval(id);
  }, [week, range, load]);
  // A saved tab that no longer exists (tabs were renamed) falls back to All
  useEffect(() => { if (data && !['all', 'internal', 'agency'].includes(group) && !data.teams.some(t => t.id === group || `g:${t.group}` === group)) setGroup('all'); }, [data, group]);
  const pickGroup = (g: string) => { setGroup(g); try { localStorage.setItem('capSel', g); } catch { /* ignore */ } };

  // All / Internal / Agency, then one button per team in that scope
  const picked = data?.teams.find(t => t.id === group);
  const groupTeams = group.startsWith('g:') ? (data?.teams ?? []).filter(t => `g:${t.group}` === group) : [];
  const scope: Scope = picked ? scopeOf(picked) : groupTeams.length ? scopeOf(groupTeams[0]) : (['all', 'internal', 'agency'].includes(group) ? group as Scope : 'all');
  const scopeTeams = (data?.teams ?? []).filter(t => scope === 'all' || scopeOf(t) === scope);
  const inSel = (t: CapacityTeam) => (picked ? t.id === picked.id : groupTeams.length ? `g:${t.group}` === group : scope === 'all' || scopeOf(t) === scope);
  // Buttons: groups of teams on one page (Internal = Oregano / Garlic / Cin Internal together); Agency lists its teams
  const chips: { id: string; label: string }[] = scope === 'agency' ? scopeTeams.map(t => ({ id: t.id, label: t.name }))
    : [...new Set(scopeTeams.map(t => t.group))].map(g => {
      const ts = scopeTeams.filter(t => t.group === g);
      if (g === 'Agency') return { id: 'agency', label: 'Agency' };
      return ts.length === 1 ? { id: ts[0].id, label: ts[0].name } : { id: `g:${g}`, label: g };
    });
  // SKU buttons inside a group with several teams (Internal: Oregano / Garlic / Cinnamon)
  const skuGroup = picked && picked.group !== 'Agency' && scopeTeams.filter(t => t.group === picked.group).length > 1 ? picked.group : groupTeams[0]?.group;
  const skuTeams = skuGroup && skuGroup !== 'Agency' ? scopeTeams.filter(t => t.group === skuGroup) : [];
  const q = query.trim().toLowerCase();
  const teams = (data?.teams ?? [])
    .filter(inSel)
    .map(t => (q ? { ...t, members: t.members.filter(m => m.name.toLowerCase().includes(q)) } : t))
    .filter(t => !q || t.members.length);
  const stale = data != null && (range ? data.mode !== 'range' || data.week !== range.from || data.weekEnd !== range.to
    : data.mode !== 'week' || (week != null && data.week !== week));
  const isRange = data?.mode === 'range';
  const period = isRange ? 'this period' : 'this week';
  // Summary cards follow the selected tab (each person once, like the company totals)
  const c = (() => {
    if (!data || group === 'all') return data?.company;
    const people = new Map<string, CapacityMember>();
    for (const t of data.teams.filter(inSel)) for (const m of t.members) {
      if (!m.inClickUp) continue;
      const prev = people.get(m.key);
      if (!prev) { people.set(m.key, m); continue; }
      const target = Math.max(prev.target, m.target), expected = Math.max(prev.expected, m.expected), done = prev.done + m.done;
      people.set(m.key, { ...prev, done, target, expected, remaining: Math.max(0, target - done), open: prev.open + m.open,
        minutes: prev.minutes + m.minutes, videos: prev.videos + m.videos, timed: prev.timed + m.timed,
        pace: !target ? prev.pace : done >= target ? 'met' : done >= expected - 1 ? 'on' : 'behind' });
    }
    const p = [...people.values()];
    const sum = (f: (x: CapacityMember) => number) => p.reduce((a, x) => a + f(x), 0);
    return { editors: p.length, done: sum(x => x.done), target: sum(x => x.target), expected: sum(x => x.expected),
      remaining: sum(x => x.remaining), open: sum(x => x.open), behind: p.filter(x => x.pace === 'behind').length,
      minutes: Math.round(sum(x => x.minutes)), videos: sum(x => x.videos), timed: sum(x => x.timed) };
  })();
  // Headcount, idle editors and backlogged pipelines for the selected tab (each person once)
  const view = (() => {
    const inView = (data?.teams ?? []).filter(inSel);
    const everyone = new Map<string, CapacityMember>();
    for (const t of inView) for (const m of t.members.filter(x => !x.guestFrom)) {
      const prev = everyone.get(m.key);
      if (!prev || (m.inClickUp && !prev.inClickUp)) everyone.set(m.key, m);
    }
    const all = [...everyone.values()];
    const tracked = all.filter(m => m.inClickUp);
    const idle = tracked.filter(m => m.open === 0 && !(m.tier === 'lead' && m.target === 0)).sort((a, b) => a.name.localeCompare(b.name));
    const backlogged = inView.filter(t => t.backlog > 0).sort((a, b) => b.backlog - a.backlog);
    return { total: all.length, tracked: tracked.length, idle, backlogged, pipelines: inView.filter(t => t.tracked > 0).length,
      backlog: backlogged.reduce((a, t) => a + t.backlog, 0) };
  })();

  return (
    <main className="wrap">
      <header className="top">
        <div className="title-row">
          <div>
            <div className="crumb">Capacity</div>
            <h1>Editor capacity</h1>
            <p className="sub">Edits finished per editor vs their KPI. KPIs are set on the <a href="/settings">Settings</a> screen.</p>
          </div>
        </div>
        <div className="sync">
          {data && <KpiRules rules={data.kpiRules} />}
          {data?.mirror && (
            <span className={`pill ${data.mirror.caughtUp ? '' : 'demo'}`} title={`${data.mirror.tasks.toLocaleString()} ClickUp tasks with an editor`}>
              <span className={`dot ${data.mirror.caughtUp ? 'ok' : 'err'}`} />
              {data.mirror.caughtUp ? `ClickUp synced ${data.mirror.lastSync ? ago(data.mirror.lastSync) : ''}` : 'ClickUp sync catching up…'}
            </span>
          )}
        </div>
      </header>

      <div className="period-row">
        {data ? (
          <DateRangePicker value={{ from: data.week, to: data.weekEnd }}
            onChange={r => { if (isMonWeek(r)) { setRange(null); setWeek(r.from); } else setRange(r); }} />
        ) : <span className="muted">Loading…</span>}
        {data && (isRange || !data.current) && <button className="wk-today" onClick={() => { setRange(null); setWeek(null); }}>Back to this week</button>}
      </div>

      {error && <div className="banner">Couldn&apos;t refresh: {error}</div>}
      {!data && !error && <div className="empty">Loading…</div>}

      {data && c && (
        <div className={stale ? 'loading' : ''}>
          <section className="cap-scope">
            <div className="seg" role="tablist" aria-label="Internal or agency">
              {SCOPES.map(x => <button key={x.id} role="tab" aria-selected={scope === x.id} className={scope === x.id ? 'on' : ''} onClick={() => pickGroup(x.id)}>{x.label}</button>)}
            </div>
            <input className="search" type="search" placeholder="Search editor" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search editors" />
          </section>
          <nav className="teams cap-team-chips" role="tablist" aria-label="Team">
            <button role="tab" aria-selected={!picked && !groupTeams.length} className={!picked && !groupTeams.length ? 'on' : ''} onClick={() => pickGroup(scope)}>
              {scope === 'all' ? 'All teams' : scope === 'internal' ? 'All internal teams' : 'All agency teams'}
            </button>
            {chips.map(c => {
              const on = group === c.id || (c.id === `g:${skuGroup}` && skuTeams.length > 1);
              return <button key={c.id} role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => pickGroup(c.id)}>{c.label}</button>;
            })}
          </nav>
          {skuTeams.length > 1 && (
            <nav className="teams sku-chips" role="tablist" aria-label="SKU">
              <button role="tab" aria-selected={!picked} className={!picked ? 'on' : ''} onClick={() => pickGroup(`g:${skuGroup}`)}>All SKUs</button>
              {skuTeams.map(t => <button key={t.id} role="tab" aria-selected={picked?.id === t.id} className={picked?.id === t.id ? 'on' : ''} onClick={() => pickGroup(t.id)}>{skuLabel(t.name)}</button>)}
            </nav>
          )}

          <section className="stats">
            <Stat label="Edits done" value={`${c.done}`} sub={`of ${c.target} capacity · ${pct(c.done, c.target)}%`} />
            <Stat label={data.current ? 'Expected by today' : isRange ? 'Capacity' : 'Weekly capacity'} value={`${data.current ? c.expected : c.target}`}
              sub={data.current ? `${c.done >= c.expected ? '+' : ''}${c.done - c.expected} vs pace` : `${c.editors} editors tracked`} />
            <Stat label="Left to KPI" value={`${c.remaining}`} sub={data.current ? `more edits needed to hit KPI ${period}` : 'edits short of KPI'} accent />
            <Stat label="Behind pace" value={`${c.behind}`} sub={`of ${c.editors} editors · ${c.open} tasks in queue`} warn={c.behind > 0} />
          </section>
          <section className="stats">
            <Stat label="Minutes of video" value={fmtMin(c.minutes)} sub={c.videos ? `${c.timed} of ${c.videos} finished videos have a length in Frame.io` : `no finished videos ${period}`} />
            <Stat label="Total editors" value={`${view.total}`} sub={view.total === view.tracked ? 'all counted in ClickUp' : `${view.tracked} counted · ${view.total - view.tracked} agency / not in ClickUp`} />
            <button className={`stat stat-btn ${view.idle.length ? 'warn' : ''}`} onClick={() => setShowIdle(v => !v)} aria-expanded={showIdle} disabled={!view.idle.length}>
              <div className="stat-label">Idle editors {view.idle.length > 0 && <span className="stat-more">{showIdle ? 'Hide' : 'Show'}</span>}</div>
              <div className="stat-value">{view.idle.length}</div>
              <div className="stat-sub">nothing in their queue right now</div>
            </button>
            <div className={`stat ${view.backlog ? 'warn' : ''}`}>
              <div className="stat-label">Backlog</div>
              <div className="stat-value">{view.backlog ? `+${view.backlog}` : '0'}</div>
              <div className="stat-sub" title={view.backlogged.map(t => `${t.name}: ${t.open} in queue vs ${t.weekCapacity} a week`).join('\n')}>
                {view.backlogged.length
                  ? `${view.backlogged.length} of ${view.pipelines} pipeline${view.pipelines === 1 ? '' : 's'}: ${view.backlogged.slice(0, 3).map(t => `${t.name} +${t.backlog}`).join(', ')}${view.backlogged.length > 3 ? '…' : ''}`
                  : `queue fits in a week's capacity`}
              </div>
            </div>
          </section>
          {showIdle && view.idle.length > 0 && (
            <div className="idle-chips card">
              {view.idle.map(m => <span key={m.key} className="idle-chip"><span className="avatar" style={{ width: 22, height: 22, fontSize: 9.5 }}>{initials(m.name)}</span>{m.name}<small>{m.done} done {period}</small></span>)}
            </div>
          )}


          {!picked && !q && <TeamSummary teams={(data.teams ?? []).filter(inSel)} period={period} current={data.current} />}
          {teams.map(t => <TeamCard key={`${t.id}-${data.week}`} team={t} data={data} forceOpen={!!q} />)}
          {!teams.length && <div className="empty">Nobody matches “{query}”.</div>}

          <p className="cap-foot">
            A task counts on its ClickUp <strong>Edit Complete Date</strong> (or Asset Delivered Date), in {data.timezone.replace('_', ' ')} time.
            A task with two editors counts for both. In queue = tasks assigned to the editor in the last 45 days and not finished yet.
            Idle = an editor with nothing in queue right now. Backlog = a team&apos;s queue above one week of its capacity (editors × weekly KPI).
            Editors on two teams appear on both but count once in the totals above.
          </p>
        </div>
      )}
    </main>
  );
}

function Stat({ label, value, sub, warn, accent }: { label: string; value: string; sub?: string; warn?: boolean; accent?: boolean }) {
  return (
    <div className={`stat ${warn ? 'warn' : ''} ${accent ? 'accent' : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

function TeamCard({ team, data, forceOpen }: { team: CapacityTeam; data: CapacityPayload; forceOpen: boolean }) {
  const [open, setOpen] = useState(true);
  const shown = open || forceOpen;
  const untracked = team.members.filter(m => !m.inClickUp).length;
  const fill = Math.min(100, pct(team.done, team.target));
  const mark = Math.min(100, pct(team.expected, team.target));
  const maxHist = Math.max(1, ...team.history.map(h => Math.max(h.done, h.target)));
  const dayW = data.days.length > 14 ? 34 : 42;
  const cols = { gridTemplateColumns: `minmax(200px, 1.6fr) repeat(${data.days.length}, ${dayW}px) 56px minmax(56px, 1fr) 62px 58px 50px 50px 44px 104px` };
  const minW = 200 + data.days.length * (dayW + 8) + 36 + 56 + 56 + 62 + 58 + 50 + 50 + 44 + 104 + 8 * 8;
  // Leads first, then Seniors, then Editors; within a tier, people we can count first, most edits first
  const members = [...team.members].sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || Number(b.inClickUp) - Number(a.inClickUp) || b.done - a.done || a.name.localeCompare(b.name));

  return (
    <section className="card cap-team">
      <button className="cap-head" onClick={() => setOpen(o => !o)} aria-expanded={shown}>
        <div className="cap-title">
          <h2>{team.name}</h2>
          <span className="kpi-chip">{team.kpiLabel}</span>
          {team.tracked > 0 && team.behind > 0 && <span className="behind-chip">{team.behind} behind</span>}
          {team.backlog > 0 && <span className="behind-chip" title={`${team.open} tasks in queue vs ${team.weekCapacity} a week of capacity`}>Backlog +{team.backlog}</span>}
          {team.tracked > 0 && team.idle > 0 && <span className="idle-tag" title="Editors with nothing in their queue right now">{team.idle} idle</span>}
        </div>
        {team.tracked > 0 ? (
          <div className="cap-summary">
            <div className="cap-progress" title={data.current ? `Expected by today: ${team.expected}` : undefined}>
              <div className="cap-bar"><span style={{ width: `${fill}%` }} />{data.current && <i style={{ left: `${mark}%` }} />}</div>
              <div className="cap-nums"><b>{team.done}</b> / {team.target} edits · <b>{team.remaining}</b> left to KPI · <b>{team.open}</b> in queue · <b title={`${team.timed} of ${team.videos} videos have a length in Frame.io`}>{fmtMin(team.minutes)}</b> of video</div>
            </div>
            <div className="spark" aria-label="Last 8 weeks, edits done vs capacity">
              {team.history.map(h => (
                <span key={h.week} title={`Week of ${fmtDay(h.week)}: ${h.done} / ${h.target}`} className={h.week === data.week ? 'cur' : ''}>
                  <i className="cap" style={{ height: `${(h.target / maxHist) * 100}%` }} />
                  <i className="done" style={{ height: `${(h.done / maxHist) * 100}%` }} />
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="cap-summary"><span className="muted">{team.measured
            ? 'Not in Resilia\'s ClickUp, so edits can\'t be counted'
            : 'Agency team: edits happen in the agency\'s ClickUp workspace, so they can\'t be counted here'}</span></div>
        )}
        <span className="chev">{shown ? '▾' : '▸'}</span>
      </button>

      {shown && (
        <div className="cap-scroll">
          <div className="cap-grid" role="table" aria-label={`${team.name} capacity`} style={{ minWidth: minW }}>
            <div className="cap-row cap-th" role="row" style={cols}>
              <span role="columnheader">Editor</span>
              {data.days.map((d, i) => (
                <span key={d} role="columnheader" className={`c-day ${d === data.today ? 'today' : ''} ${dowOf(d) >= team.workDays ? 'off' : ''}`} title={fmtDay(d, { weekday: 'long', month: 'short', day: 'numeric' })}>
                  {data.days.length > 14 ? DOW[dowOf(d)][0] : DOW[dowOf(d)]}<small>{i === 0 || d.endsWith('-01') ? fmtDay(d) : fmtDay(d, { day: 'numeric' })}</small>
                </span>
              ))}
              <span role="columnheader" className="r">Done</span>
              <span role="columnheader">Progress</span>
              <span role="columnheader" className="r" title="More edits needed to hit the KPI (KPI − done)">Left to KPI</span>
              <span role="columnheader" className="r" title="Tasks assigned to this editor (last 45 days) that aren't finished yet">In queue</span>
              <span role="columnheader" className="r" title="Videos finished in the period">Videos</span>
              <span role="columnheader" className="r" title="Statics finished in the period (ClickUp Size: Static 4x5, or format Static)">Statics</span>
              <span role="columnheader" className="r" title="Minutes of finished video (Frame.io)">Min</span>
              <span role="columnheader">Status</span>
            </div>
            {members.map((m, i) => (
              <Fragment key={m.key}>
                {(i === 0 || members[i - 1].tier !== m.tier) && <div className={`tier-sep ${m.tier}`}>{TIER_LABEL[m.tier]}s{m.tier === 'lead' && members.filter(x => x.tier === 'lead').every(x => !x.target) ? ' · KPI 0, manage the team' : ''}</div>}
                <MemberRow m={m} team={team} data={data} cols={cols} />
              </Fragment>
            ))}
          </div>
          {untracked > 0 && team.measured && <p className="cap-note">{untracked} editor{untracked === 1 ? '' : 's'} on this team {untracked === 1 ? 'isn' : 'aren'}&apos;t linked to a ClickUp user yet, so their edits can&apos;t be counted.</p>}
        </div>
      )}
    </section>
  );
}

function MemberRow({ m, team, data, cols }: { m: CapacityMember; team: CapacityTeam; data: CapacityPayload; cols: React.CSSProperties }) {
  const [open, setOpen] = useState(false);
  // Only people with "Open rows" (admins by default) can open an editor's task list
  const canOpen = useCan('row_details') && m.inClickUp;
  const fill = Math.min(100, pct(m.done, m.target));
  return (
    <div className={`cap-member ${m.inClickUp ? '' : 'untracked'} ${open ? 'open' : ''}`} role="rowgroup">
      <button className="cap-row" role="row" style={cols} onClick={() => canOpen && setOpen(o => !o)} aria-expanded={canOpen ? open : undefined} disabled={!canOpen}>
        <span className="c-ed" role="cell">
          <span className={`avatar tier-${m.tier}`} style={{ width: 30, height: 30, fontSize: 11.5 }}>{initials(m.name)}</span>
          <span className="who">
            <span className="name">{m.name}</span>
            <span className="role"><span className={`tier-badge ${m.tier}`}>{TIER_LABEL[m.tier]}</span>
              {m.guestFrom && <span className="guest-chip" title={`Listed on ${m.guestFrom}; these are edits from this team's ClickUp list (no KPI here)`}>From {m.guestFrom}</span>}
              {m.alsoOn.length > 0 && <span className="board-chip" title={`Also on ${m.alsoOn.join(', ')}. Only edits from this team's ClickUp board count here.`}>+{m.alsoOn.join(', ')}</span>}
              {!m.inClickUp && <span>{team.measured ? 'Not linked to a ClickUp user' : 'agency workspace'}</span>}</span>
          </span>
        </span>
        {m.days.map((n, i) => {
          const d = data.days[i];
          const future = d > data.today;
          const off = dowOf(d) >= team.workDays;
          const k = m.dayKpi[i] ?? 0, dayKpi = k > 0 ? Math.max(1, Math.round(k)) : 0;
          const cls = !m.inClickUp || future ? 'blank' : !dayKpi ? (n > 0 ? 'hit' : 'blank') : n >= dayKpi ? 'hit' : n > 0 ? 'part' : off ? 'blank' : 'miss';
          return <span key={d} role="cell" className={`c-day cell ${cls} ${off ? 'off' : ''} ${d === data.today ? 'today' : ''}`}>{!m.inClickUp || future ? '' : n}</span>;
        })}
        <span role="cell" className="r c-done">{m.inClickUp ? <><b>{m.done}</b>{(m.tier !== 'lead' || m.target > 0) && !m.guestFrom && <small>/{m.target}</small>}</> : '—'}</span>
        <span role="cell" className="c-prog">{m.inClickUp && <span className="bar"><span style={{ width: `${fill}%` }} /></span>}</span>
        <span role="cell" className="r">{m.inClickUp ? m.remaining : '—'}</span>
        <span role="cell" className="r">{m.inClickUp ? m.open : '—'}</span>
        <span role="cell" className="r">{m.inClickUp ? m.videos : '—'}</span>
        <span role="cell" className="r">{m.inClickUp ? m.statics : '—'}</span>
        <span role="cell" className="r">{m.inClickUp ? Math.round(m.minutes) : '—'}</span>
        <span role="cell"><span className={`pace ${PACE[m.pace].cls}`}>{m.guestFrom ? 'No KPI here' : PACE[m.pace].label}</span></span>
      </button>
      {open && (
        <div className="cap-tasks">
          {m.tasks.length ? (
            <ul>
              {m.tasks.map(t => (
                <li key={t.url + t.day}><span className="t-day">{fmtDay(t.day, data.mode === 'range' ? { month: 'short', day: 'numeric' } : { weekday: 'short', day: 'numeric' })}</span><a href={t.url} target="_blank" rel="noreferrer">{t.name}</a></li>
              ))}
            </ul>
          ) : <p className="muted">No finished edits {data.mode === 'range' ? 'in this period' : 'this week'}.</p>}
        </div>
      )}
    </div>
  );
}

function KpiRules({ rules }: { rules: CapacityPayload['kpiRules'] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="kpi-rules">
      <button className="btn-ghost" onClick={() => setOpen(o => !o)} aria-expanded={open}>⚙ KPI rules</button>
      {open && (
        <div className="card kpi-pop" role="dialog" aria-label="KPI rules">
          <table><tbody>{rules.map((r, i) => <tr key={i}><td>{r.who}<div className="muted" style={{ fontSize: 12 }}>{r.when}</div></td><td>{r.kpi}</td></tr>)}</tbody></table>
          <p className="muted">The most specific rule wins (a level beats a team, a team beats all). <a href="/settings">Change KPIs in Settings</a>.</p>
        </div>
      )}
    </div>
  );
}

/** One line per team: edits vs capacity in the period, and the open queue vs one week of capacity (over / under) */
function TeamSummary({ teams, period, current }: { teams: CapacityTeam[]; period: string; current: boolean }) {
  if (teams.length < 2) return null;
  const status = (t: CapacityTeam) => {
    if (!t.measured || !t.weekCapacity) return { label: 'Not measured', cls: '' };
    const wk = t.open / t.weekCapacity;
    return wk > 1 ? { label: `Over capacity · ${wk.toFixed(1)} wk queued`, cls: 'hi' } : wk < 0.4 ? { label: `Under-loaded · ${wk.toFixed(1)} wk queued`, cls: 'lo' } : { label: `OK · ${wk.toFixed(1)} wk queued`, cls: 'ok' };
  };
  return (
    <>
      <div className="sec-h"><h2>Capacity by team</h2><span>edits {period} vs KPI, and each team&apos;s queue vs one week of capacity</span></div>
      <div className="card table-frame">
        <table className="dtable">
          <thead><tr><th>Team</th><th className="r">Editors</th><th className="r">Edits done</th><th className="r">Capacity</th><th className="r">% of capacity</th>
            {current && <th className="r">Vs pace</th>}<th className="r">Behind pace</th><th className="r">In queue</th><th className="r">Week capacity</th><th className="r">Backlog</th><th>Status</th></tr></thead>
          <tbody>
            {teams.map(t => {
              const st = status(t);
              const m = t.measured;
              const dash = <span className="faint">—</span>;
              return (
                <tr key={t.id}>
                  <td className="nowrap"><b>{t.name}</b></td>
                  <td className="r">{m ? t.tracked : t.members.length}</td>
                  <td className="r">{m ? t.done : dash}</td>
                  <td className="r">{m ? t.target : dash}</td>
                  <td className="r">{m && t.target ? `${pct(t.done, t.target)}%` : dash}</td>
                  {current && <td className="r">{m ? `${t.done >= t.expected ? '+' : ''}${t.done - t.expected}` : dash}</td>}
                  <td className="r">{m ? (t.behind ? <span className="pill-n warn">{t.behind}</span> : <span className="faint">0</span>) : dash}</td>
                  <td className="r">{m ? t.open : dash}</td>
                  <td className="r">{m ? t.weekCapacity : dash}</td>
                  <td className="r">{m ? (t.backlog ? `+${t.backlog}` : <span className="faint">0</span>) : dash}</td>
                  <td className="nowrap">{st.cls ? <span className={`weeks ${st.cls}`}>{st.label}</span> : <span className="faint">{st.label}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
