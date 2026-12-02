'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BriefCounts, BriefStrategist, BriefTeam, PipelinePayload, PipelineTeam } from '@/lib/pipeline';
import DateRangePicker from './DateRangePicker';
import { useSharedPeriod } from './SharedPeriod';

// One color per status (by rank in the totals), so a status keeps its color across teams
const PALETTE = ['#6366f1', '#a855f7', '#f59e0b', '#0ea5e9', '#10b981', '#ef4444', '#ec4899', '#84cc16', '#14b8a6', '#f97316', '#64748b', '#8b5cf6'];
const fmtDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const cap = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase());
type Scope = 'all' | 'internal' | 'agency';
const SCOPES: { id: Scope; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'internal', label: 'Internal' }, { id: 'agency', label: 'Agency' }];
// Internal = every non-agency team; "Other lists" (briefs outside the team boards) shows under All only
const inScope = (group: string, scope: Scope) => scope === 'all' || (scope === 'agency' ? group === 'Agency' : group !== 'Agency' && group !== 'Other');
const FUNNEL = [{ k: 'tof', label: 'TOF', color: '#6366f1' }, { k: 'mof', label: 'MOF', color: '#f59e0b' }, { k: 'bof', label: 'BOF', color: '#10b981' }, { k: 'noFunnel', label: 'Not set', color: '#94a3b8' }] as const;
const COUNT_KEYS = ['briefs', 'newBriefs', 'iterations', 'variations', 'tof', 'mof', 'bof', 'noFunnel', 'delivered', 'queued'] as const;
const addCounts = (rows: BriefCounts[]): BriefCounts => Object.fromEntries(COUNT_KEYS.map(k => [k, rows.reduce((a, r) => a + r[k], 0)])) as BriefCounts;

export default function Briefs() {
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  // Same dates as the last screen (components/SharedPeriod)
  useSharedPeriod(range, s => setRange(s));
  const [data, setData] = useState<PipelinePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('all');
  const seq = useRef(0);
  const load = useCallback(async (r: typeof range) => {
    const mine = ++seq.current;
    try {
      const res = await fetch(`/api/briefs${r ? `?from=${r.from}&to=${r.to}` : ''}`, { cache: 'no-store' });
      const json = await res.json();
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setData(json); setError(null);
    } catch (e) { if (mine === seq.current) setError(e instanceof Error ? e.message : 'Failed to load'); }
  }, []);
  useEffect(() => { load(range); const id = setInterval(() => load(range), 5 * 60_000); return () => clearInterval(id); }, [range, load]);

  const color = (s: string) => PALETTE[Math.max(0, data?.statusOrder.indexOf(s) ?? 0) % PALETTE.length];
  const shown = (data?.teams ?? []).filter(t => inScope(t.group, scope));
  const internal = shown.filter(t => t.group !== 'Agency');
  const agency = shown.filter(t => t.group === 'Agency');
  const over = shown.filter(t => (t.weeksQueued ?? 0) > 1);
  const sum = (f: (t: PipelineTeam) => number) => shown.reduce((a, t) => a + f(t), 0);
  const totals = data ? (scope === 'all' ? data.totals : { queue: sum(t => t.queue), waiting: sum(t => t.waiting), withEditor: sum(t => t.withEditor), created: sum(t => t.createdInPeriod), delivered: sum(t => t.deliveredInPeriod) }) : null;

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <div className="crumb">Capacity</div>
          <h1>Briefs &amp; pipeline</h1>
          <p className="sub">Briefs in each team&apos;s queue (every status before the final asset is delivered) against what its editors finish in a week</p>
        </div>
      </header>
      <div className="period-row">
        {data ? <DateRangePicker value={{ from: data.from, to: data.to }} onChange={r => setRange(r)} /> : <span className="muted">Loading…</span>}
        <span className="muted">The queue is always as of now; the dates change &quot;created&quot; and &quot;delivered&quot;.</span>
      </div>
      <section className="cap-scope">
        <div className="seg" role="tablist" aria-label="Internal or agency">
          {SCOPES.map(x => <button key={x.id} role="tab" aria-selected={scope === x.id} className={scope === x.id ? 'on' : ''} onClick={() => setScope(x.id)}>{x.label}</button>)}
        </div>
      </section>
      {error && <div className="banner">Couldn&apos;t refresh: {error}</div>}
      {!data && !error && <div className="empty">Loading…</div>}
      {data && totals && (
        <>
          {(!data.mirror.pipelineSynced || !data.mirror.agencySynced) && (
            <div className="banner soft">ClickUp is still syncing {!data.mirror.pipelineSynced ? 'the pipeline lists' : ''}{!data.mirror.pipelineSynced && !data.mirror.agencySynced ? ' and ' : ''}{!data.mirror.agencySynced ? 'the agency workspace' : ''}; numbers fill in over the next runs.</div>
          )}
          <section className="stats stats-6">
            <Stat label="Briefs in queue" value={totals.queue} sub={scope === 'all' ? 'all teams, right now' : `${scope} teams, right now`} />
            <Stat label="Waiting for an editor" value={totals.waiting} sub="no Editor set yet" />
            <Stat label="With an editor" value={totals.withEditor} sub="assigned, not delivered" />
            <Stat label="Created" value={totals.created} sub="in the selected dates" />
            <Stat label="Delivered" value={totals.delivered} sub="in the selected dates" good />
            <Stat label="Teams over capacity" value={over.length} sub={over.length ? over.slice(0, 2).map(t => `${t.name} ${t.weeksQueued} wk`).join(' · ') : 'every queue fits in a week'} warn={over.length > 0} />
          </section>
          {internal.length > 0 && <Section title="Internal" teams={internal} color={color} open={open} setOpen={setOpen} />}
          {agency.length > 0 && <Section title="Agency" teams={agency} color={color} open={open} setOpen={setOpen} />}
          <BriefBreakdownView data={data} scope={scope} />
          <p className="cap-foot">
            Queue = tasks with no Asset Delivered Date that aren&apos;t closed in ClickUp; idea statuses (Shelved Ideas, High Intent Ideas) are left out. Weeks queued = queue ÷ one week of the team&apos;s capacity
            (editors × KPI); over 1 week means more briefs than the team can finish this week. Stale = queued and created more than 60 days ago.
            Agency capacity can&apos;t be measured yet, so agency teams show the queue only.
          </p>
          <p className="cap-foot">
            Briefs by team &amp; strategist: ClickUp tasks created in the selected dates, one per brief (resize tasks and Cross Launch copies left out, the same
            count as the Strategists screen). Team = the board of the ClickUp list the brief is in; agency briefs go to their product&apos;s Agency team.
            Strategist = the ClickUp Strategist field; a brief with two strategists counts once, on their joint row. Iterations / variations = briefs in an
            Iterations or Variations / Resizing list. TOF / MOF / BOF = the ClickUp Funnel field (Not set = empty). Delivered / In queue = where those briefs are now.
          </p>
        </>
      )}
    </main>
  );
}

function Section({ title, teams, color, open, setOpen }: { title: string; teams: PipelineTeam[]; color: (s: string) => string; open: string | null; setOpen: (s: string | null) => void }) {
  const total = teams.reduce((a, t) => a + t.queue, 0);
  return (
    <>
      <div className="sec-h"><h2>{title}</h2><span>{teams.length} teams · {total} briefs in queue</span></div>
      <div className="card table-frame">
        <table className="dtable">
          <thead>
            <tr><th>Team</th><th>Queue by status</th><th className="r">In queue</th><th className="r">Waiting for editor</th><th className="r">With editor</th>
              <th className="r">Capacity / week</th><th className="r">Weeks queued</th><th className="r">Created</th><th className="r">Delivered</th><th className="r">Stale</th></tr>
          </thead>
          <tbody>
            {teams.map(t => {
              const isOpen = open === t.id;
              const wk = t.weeksQueued;
              return (
                <FragmentRow key={t.id}>
                  <tr className={`drow ${isOpen ? 'open' : ''}`} onClick={() => setOpen(isOpen ? null : t.id)} aria-expanded={isOpen}>
                    <td className="nowrap"><b>{t.name}</b></td>
                    <td style={{ minWidth: 200 }}>
                      <div className="pipe" title={t.statuses.map(s => `${cap(s.status)}: ${s.n}`).join('\n')}>
                        {t.statuses.map(s => <i key={s.status} style={{ width: `${t.queue ? (s.n / t.queue) * 100 : 0}%`, background: color(s.status) }} />)}
                      </div>
                    </td>
                    <td className="r"><b>{t.queue}</b></td>
                    <td className="r">{t.waiting}</td>
                    <td className="r">{t.withEditor}</td>
                    <td className="r">{t.weekCapacity ?? <span className="faint" title="Can't be measured yet">—</span>}</td>
                    <td className="r">{wk == null ? <span className="faint">—</span> : <span className={`weeks ${wk > 1 ? 'hi' : wk < 0.4 ? 'lo' : 'ok'}`}>{wk.toFixed(1)} wk</span>}</td>
                    <td className="r">{t.createdInPeriod}</td>
                    <td className="r">{t.deliveredInPeriod}</td>
                    <td className="r">{t.stale ? <span className="pill-n warn" title="Queued and created over 60 days ago">{t.stale}</span> : <span className="faint">0</span>}</td>
                  </tr>
                  {isOpen && (
                    <tr className="dsub"><td colSpan={10}>
                      {t.statuses.length ? (
                        <div className="status-grid">
                          {t.statuses.map(s => (
                            <div key={s.status} className="status-item"><span className="dot" style={{ background: color(s.status) }} />{cap(s.status)}<b>{s.n}</b></div>
                          ))}
                        </div>
                      ) : <p className="muted">Nothing in the queue.</p>}
                      {t.byStrategist.length > 0 && <StrategistStatus team={t} color={color} />}
                    </td></tr>
                  )}
                </FragmentRow>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) { return <>{children}</>; }

function Stat({ label, value, sub, warn, good }: { label: string; value: number; sub?: string; warn?: boolean; good?: boolean }) {
  return (
    <div className={`stat ${warn ? 'warn' : ''} ${good ? 'good' : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value.toLocaleString()}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

const pctOf = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

function FunnelBar({ c }: { c: BriefCounts }) {
  return (
    <div className="pipe" title={FUNNEL.map(f => `${f.label}: ${c[f.k]} (${pctOf(c[f.k], c.briefs)}%)`).join('\n')}>
      {FUNNEL.map(f => <i key={f.k} style={{ width: `${pctOf(c[f.k], c.briefs)}%`, background: f.color }} />)}
    </div>
  );
}

function CountCells({ c, weeks }: { c: BriefCounts; weeks: number }) {
  const n = (v: number) => (v ? v.toLocaleString() : <span className="faint">0</span>);
  return (
    <>
      <td className="r"><b>{c.briefs.toLocaleString()}</b></td>
      <td className="r">{n(c.newBriefs)}</td><td className="r">{n(c.iterations)}</td><td className="r">{n(c.variations)}</td>
      <td style={{ minWidth: 120 }}><FunnelBar c={c} /></td>
      {FUNNEL.map(f => <td key={f.k} className="r" title={`${pctOf(c[f.k], c.briefs)}% of briefs`}>{n(c[f.k])}</td>)}
      <td className="r">{weeks ? (c.briefs / weeks).toFixed(1) : '—'}</td>
      <td className="r">{n(c.delivered)}</td><td className="r">{n(c.queued)}</td>
    </>
  );
}

const HEAD = (first: string) => (
  <tr><th>{first}</th><th className="r">Briefs</th><th className="r">New</th><th className="r">Iterations</th><th className="r">Variations</th>
    <th>Funnel</th>{FUNNEL.map(f => <th key={f.k} className="r">{f.label}</th>)}<th className="r" title="Briefs ÷ weeks in the selected dates">Per week</th>
    <th className="r" title="Of these briefs, how many are delivered now">Delivered</th><th className="r" title="Of these briefs, how many are still in the queue now">In queue</th></tr>
);

function BriefBreakdownView({ data, scope }: { data: PipelinePayload; scope: Scope }) {
  const [mode, setMode] = useState<'team' | 'strategist'>('team');
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const b = data.breakdown;
  if (!b) return null;
  const teams = b.teams.filter(t => inScope(t.group, scope));
  const total = addCounts(teams);
  // By strategist: each person's rows from every team in view added up (a strategist on two boards = one row)
  const people = new Map<string, BriefStrategist & { teams: string[] }>();
  for (const t of teams) for (const r of t.strategists) {
    const p = people.get(r.key);
    if (!p) { people.set(r.key, { ...r, teams: [t.name] }); continue; }
    people.set(r.key, { ...p, ...addCounts([p, r]), teams: [...p.teams, t.name] });
  }
  const strategists = [...people.values()].sort((a, b) => Number(a.key === 'none') - Number(b.key === 'none') || b.briefs - a.briefs || a.name.localeCompare(b.name));
  const named = strategists.filter(s => s.key !== 'none').length;
  return (
    <>
      <div className="sec-h">
        <h2>Briefs by team &amp; strategist</h2>
        <span>{total.briefs.toLocaleString()} briefs · {named} strategists · {fmtDay(b.from)} – {fmtDay(b.to)}</span>
      </div>
      <section className="cap-scope">
        <div className="seg small" role="tablist" aria-label="Group by">
          <button role="tab" aria-selected={mode === 'team'} className={mode === 'team' ? 'on' : ''} onClick={() => setMode('team')}>By team</button>
          <button role="tab" aria-selected={mode === 'strategist'} className={mode === 'strategist' ? 'on' : ''} onClick={() => setMode('strategist')}>By strategist</button>
        </div>
        <span className="muted">TOF {pctOf(total.tof, total.briefs)}% · MOF {pctOf(total.mof, total.briefs)}% · BOF {pctOf(total.bof, total.briefs)}%{total.noFunnel ? ` · Not set ${pctOf(total.noFunnel, total.briefs)}%` : ''}</span>
      </section>
      <div className="card table-frame">
        <table className="dtable">
          <thead>{HEAD(mode === 'team' ? 'Team / strategist' : 'Strategist')}</thead>
          <tbody>
            {mode === 'team' ? teams.map((t: BriefTeam) => {
              const isOpen = openTeam === t.id;
              return (
                <FragmentRow key={t.id}>
                  <tr className={`drow ${isOpen ? 'open' : ''}`} onClick={() => setOpenTeam(isOpen ? null : t.id)} aria-expanded={isOpen}>
                    <td className="nowrap"><b>{t.name}</b> <span className="faint">· {t.strategists.filter(s => s.key !== 'none').length} strategists</span></td>
                    <CountCells c={t} weeks={b.weeks} />
                  </tr>
                  {isOpen && t.strategists.map(s => (
                    <tr key={s.key} className="dsub-row">
                      <td className="nowrap" style={{ paddingLeft: 30 }}>{s.key === 'none' ? <span className="muted">No strategist</span> : s.name}</td>
                      <CountCells c={s} weeks={b.weeks} />
                    </tr>
                  ))}
                </FragmentRow>
              );
            }) : strategists.map(s => (
              <tr key={s.key}>
                <td className="nowrap">{s.key === 'none' ? <span className="muted">No strategist</span> : <b>{s.name}</b>}<div className="faint" style={{ fontSize: 12 }}>{s.teams.join(', ')}</div></td>
                <CountCells c={s} weeks={b.weeks} />
              </tr>
            ))}
            <tr className="total-row">
              <td><b>Total</b></td>
              <CountCells c={total} weeks={b.weeks} />
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Inside an open team: one row per strategist, one column per status of the team's queue (where their briefs are now) */
function StrategistStatus({ team, color }: { team: PipelineTeam; color: (s: string) => string }) {
  const cols = team.statuses.map(s => s.status);
  return (
    <div className="strat-status">
      <div className="strat-status-h">Queue by strategist <span className="faint">· where each strategist&apos;s briefs are now</span></div>
      <div className="table-frame">
        <table className="dtable compact">
          <thead><tr><th>Strategist</th><th className="r">In queue</th><th style={{ minWidth: 140 }}>By status</th>
            {cols.map(c => <th key={c} className="r"><span className="dot" style={{ background: color(c) }} /> {cap(c)}</th>)}</tr></thead>
          <tbody>
            {team.byStrategist.map(r => (
              <tr key={r.key}>
                <td className="nowrap">{r.key === 'none' ? <span className="muted">No strategist</span> : <b>{r.name}</b>}</td>
                <td className="r"><b>{r.queue}</b></td>
                <td><div className="pipe" title={r.statuses.map(s => `${cap(s.status)}: ${s.n}`).join('\n')}>
                  {cols.map(c => { const n = r.statuses.find(s => s.status === c)?.n ?? 0; return n ? <i key={c} style={{ width: `${(n / r.queue) * 100}%`, background: color(c) }} /> : null; })}
                </div></td>
                {cols.map(c => { const n = r.statuses.find(s => s.status === c)?.n ?? 0; return <td key={c} className="r">{n || <span className="faint">0</span>}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
