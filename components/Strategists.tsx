'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { StrategistPayload, StrategistRow } from '@/lib/strategists';
import { initials, money } from '@/lib/format';
import PeriodBar, { type Period } from './PeriodBar';
import { isWholeMonth } from './DateRangePicker';
import { useSharedPeriod, wholeMonth } from './SharedPeriod';
import CountUp from './CountUp';
import { useCan } from './AccessContext';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const CHANNEL_NOTE = { meta: 'Meta ad spend', google: 'Google video ad spend (Search and Shopping not included)', all: 'Meta + Google video ad spend (Search and Shopping not included)' } as const;
const CHANNEL_LABEL = { meta: 'Meta only', google: 'Google video only', all: 'Meta + Google video' } as const;

export default function Strategists() {
  // Meta only by default (Farwa, Dec 1 2026): strategists are ranked on Meta spend; Google and All are a switch away
  const [period, setPeriod] = useState<Period>({ month: thisMonth(), range: null, channel: 'meta' });
  // Same dates as the last screen (components/SharedPeriod)
  useSharedPeriod(period.range ?? wholeMonth(period.month), s => setPeriod(p => (isWholeMonth(s) ? { ...p, month: s.from.slice(0, 7), range: null } : { ...p, range: s })));
  const [data, setData] = useState<StrategistPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [scope, setScope] = useState<'all' | 'internal' | 'agency'>('all');
  const seq = useRef(0);

  const load = useCallback(async (p: Period) => {
    const mine = ++seq.current;
    const qs = new URLSearchParams({ channel: p.channel, ...(p.range ? { from: p.range.from, to: p.range.to } : { month: p.month }) });
    try {
      const res = await fetch(`/api/strategists?${qs}`, { cache: 'no-store' });
      const json = await res.json();
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error(json.error ?? res.statusText);
      setData(json); setError(null);
    } catch (e) { if (mine === seq.current) setError(e instanceof Error ? e.message : 'Failed to load'); }
  }, []);
  useEffect(() => { load(period); }, [period, load]);
  const periodQs = new URLSearchParams({ channel: period.channel, ...(period.range ? { from: period.range.from, to: period.range.to } : { month: period.month }) }).toString();

  const q = query.trim().toLowerCase();
  // Internal = internal and vibe TV pods; Agency = agency pods; ClickUp-only people (not on a pod list) show under All
  const scopeOf = (g: string) => (g === 'Agency' ? 'agency' : g === 'ClickUp only' ? 'other' : 'internal');
  const inScope = (s: StrategistRow) => scope === 'all' || scopeOf(s.group) === scope;
  const rows = (data?.strategists ?? []).filter(s => inScope(s) && (!q || s.name.toLowerCase().includes(q)));
  const scopeSpend = rows.reduce((a, s) => a + s.spend, 0);
  const top = data?.strategists[0]?.spend ?? 0;
  const winners = new Set((data?.strategists ?? []).flatMap(s => s.winners.map(w => w.adId))).size;
  const supers = new Set((data?.strategists ?? []).flatMap(s => s.winners.filter(w => w.spend >= (data?.superWinnerSpend ?? 75000)).map(w => w.adId))).size;
  const briefs = (data?.strategists ?? []).reduce((a, s) => a + s.briefs, 0);

  return (
    <main className="wrap">
      <header className="top">
        <div>
          <div className="crumb">Attribution</div>
          <h1>Strategists</h1>
          <p className="sub">The <strong>pod in the ad name</strong> decides the strategist on that pod&apos;s own team&apos;s briefs (a shared pod is one joint row). Resizes and other teams&apos; briefs go to the <strong>original brief&apos;s</strong> ClickUp Strategist; ads with no pod use the ClickUp Strategist field.</p>
        </div>
      </header>
      <PeriodBar value={period} months={data?.months ?? [period.month]} onChange={setPeriod} min={data?.dataFrom} max={data?.dataTo} />

      {data && data.dataTo && data.dataTo >= new Date().toISOString().slice(0, 10) && (!period.range || period.range.to >= data.dataTo) && (
        <p className="muted" style={{ margin: '-6px 0 12px', fontSize: 13 }}>Today ({data.dataTo}) is still syncing, so today&apos;s numbers are partial.</p>
      )}
      {error && <div className="banner">Couldn&apos;t refresh: {error}</div>}
      {!data && !error && <div className="empty">Loading…</div>}
      {data && (
        <>
          <section className="stats">
            <Stat label="Credited to strategists" value={money(data.withStrategist)} sub={`${data.total ? Math.round((data.withStrategist / data.total) * 100) : 0}% of ${money(data.total)} ${CHANNEL_NOTE[period.channel]}`} />
            <Stat label="From ad-name pods" value={money(data.byPod)} sub={`ClickUp Strategist field: ${money(data.byClickUp)}`} />
            <Stat label={`Winners (${money(data.winnerSpend)}+)`} value={`${winners}`} sub={`${supers} super winners (${money(data.superWinnerSpend)}+) · ${data.strategists.length} strategists`} accent />
            <Stat label="No strategist" value={money(data.noStrategist.spend)} sub={`${data.noStrategist.ads} ads with no pod and no ClickUp Strategist`} warn={data.noStrategist.spend > 0} />
          </section>

          {rows.length > 0 && !q && <Podium key={`${period.month}-${period.range?.from ?? ''}-${scope}`} rows={rows.slice(0, 3)} winnerSpend={data.winnerSpend} superWinnerSpend={data.superWinnerSpend} />}

          <section className="controls cap-controls">
            <div className="seg" role="tablist" aria-label="Channel">
              {(['meta', 'google', 'all'] as const).map(c => (
                <button key={c} role="tab" aria-selected={period.channel === c} className={period.channel === c ? 'on' : ''} onClick={() => setPeriod(p => ({ ...p, channel: c }))}>
                  {c === 'meta' ? 'Meta' : c === 'google' ? 'Google' : 'Meta + Google'}
                </button>
              ))}
            </div>
            <div className="seg" role="tablist" aria-label="Internal or agency">
              {(['all', 'internal', 'agency'] as const).map(k => (
                <button key={k} role="tab" aria-selected={scope === k} className={scope === k ? 'on' : ''} onClick={() => setScope(k)}>
                  {k === 'all' ? 'All' : k === 'internal' ? 'Internal' : 'Agency'}
                </button>
              ))}
            </div>
            <span className="muted">{rows.length} strategist{rows.length === 1 ? '' : 's'} · {money(scopeSpend)}</span>
            <input className="search" type="search" placeholder="Search strategist" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search strategists" />
          </section>

          <div className="card table-frame">
            <table className="dtable">
              <thead>
                <tr><th>#</th><th>Strategist</th><th className="r">Spend</th>
                  <th className="r" title="Briefs whose ads add up to the winner threshold; 🔥 = super winners">Winners</th>
                  <th className="r" title="Ads whose name carries this pod, on the pod's own team's tasks">From pods</th>
                  <th className="r" title="Ads credited through the ClickUp Strategist field (no pod, or a resize / another team's brief)">From ClickUp</th>
                  <th>Share</th><th className="r" title="Briefs in ClickUp with this Strategist, created in the selected dates: new briefs + iterations + variations, each brief once (resizes not counted). Open a row for the split.">Briefs</th></tr>
              </thead>
              <tbody>
                {rows.map((s, i) => <Row key={s.key} s={s} i={i} top={top} open={open === s.key} onToggle={() => setOpen(open === s.key ? null : s.key)} csvHref={`/api/strategists?${periodQs}&ads=${encodeURIComponent(s.key)}`} superWinnerSpend={data.superWinnerSpend} />)}
              </tbody>
            </table>
            {!rows.length && <div className="empty">{q ? `Nobody matches “${query}”.` : 'No strategist spend in this period yet.'}</div>}
          </div>
          {!!data.briefWeeks?.length && <BriefWeeks rows={rows} weeks={data.briefWeeks} />}
          {data.unknownPods.length > 0 && (
            <div className="banner soft">Pods in ad names that aren&apos;t in the pod list (credited through ClickUp instead): {data.unknownPods.slice(0, 8).map(u => `Pod ${u.pod} (${money(u.spend)})`).join(', ')}</div>
          )}
          <p className="cap-foot">
            A pod in the ad name wins; a shared pod (Pod26 = Liran / Farwa) is its own row with the pod&apos;s full total. Ads with no pod use the ClickUp Strategist field (for agency briefs, the
            original agency task&apos;s). Every ad counts, with or without a brief ID or an editor. Winner = a brief whose ads (every hook, version, copy and resize; {CHANNEL_LABEL[period.channel]}) add up to
            {money(data.winnerSpend)}+ in the period; super winner = {money(data.superWinnerSpend)}+. Ads with no brief ID count by ad name. A pod in the ad name only
            counts on that pod&apos;s own team&apos;s tasks: resizes and other teams&apos; briefs go to the original brief&apos;s ClickUp Strategist.
            {' '}Checks: {data.checks.sourcesAddUp && data.checks.rowsAddUp && data.checks.adsOff === 0
              ? 'pass. Every ad is counted once (pod, ClickUp or no strategist) and the rows add up to the total.'
              : `FAILED (${data.checks.adsOff} ads off). Please report this.`}
          </p>
        </>
      )}
    </main>
  );
}

function Row({ s, i, top, open, onToggle, csvHref, superWinnerSpend }: { s: StrategistRow; i: number; top: number; open: boolean; onToggle: () => void; csvHref: string; superWinnerSpend: number }) {
  const [allWins, setAllWins] = useState(false);
  // Only people with "Open rows" (admins by default) can open a row
  const canOpen = useCan('row_details');
  if (!canOpen) open = false;
  const wins = allWins ? s.winners : s.winners.slice(0, 8);
  const topEd = s.editors[0]?.spend ?? 0;
  return (
    <>
      <tr className={`drow ${open ? 'open' : ''} ${canOpen ? '' : 'no-open'} ${i < 3 ? `t${i + 1}` : ''}`} onClick={canOpen ? onToggle : undefined} aria-expanded={canOpen ? open : undefined}>
        <td className={`rank-n r${i + 1}`}>{i < 3 ? <span className={`coin c${i + 1}`}>{i + 1}</span> : i + 1}</td>
        <td>
          <div className="who-cell">
            <span className="avatar strat" style={{ width: 32, height: 32, fontSize: 12 }}>{initials(s.name)}</span>
            <div><div className="name">{s.name}{!s.active && <span className="chip" style={{ marginLeft: 6 }}>inactive</span>}</div>
              <div className="role">{s.group}{s.pods.length ? ` · Pod ${s.pods.join(', ')}` : ''}{s.products.length ? ` · ${s.products.join(', ')}` : ''}</div></div>
          </div>
        </td>
        <td className="r money-cell">{money(s.spend)}</td>
        <td className="r"><WinPills n={s.winners.length} supers={s.superWinners} /></td>
        <td className="r">{s.podSpend ? money(s.podSpend) : <span className="faint">—</span>}</td>
        <td className="r">{s.clickupSpend ? money(s.clickupSpend) : <span className="faint">—</span>}</td>
        <td><div className="share-cell"><span className="bar"><span style={{ width: `${Math.max(2, top ? (s.spend / top) * 100 : 0)}%` }} /></span><small>{(s.share * 100).toFixed(1)}%</small></div></td>
        <td className="r">{s.briefs}</td>
      </tr>
      {open && (
        <tr className="dsub"><td colSpan={8}>
          <div className="sdetail">
            <div className="sd-strip">
              <span className="sd-chip"><small>Pod in ad name</small><b>{money(s.podSpend)}</b></span>
              <span className="sd-chip"><small>ClickUp / original brief</small><b>{money(s.clickupSpend)}</b></span>
              <span className="sd-chip win"><small>Winning briefs</small><b>🏆 {s.winners.length}</b></span>
              <span className="sd-chip super"><small>Super winners</small><b>🔥 {s.superWinners}</b></span>
              <span className="sd-chip" title="New briefs in ClickUp with this Strategist, created in these dates"><small>New briefs</small><b>{s.newBriefs ?? 0}</b></span>
              {!!s.iterations && <span className="sd-chip" title="Tasks in an Iterations list with this Strategist, created in these dates"><small>Iterations</small><b>{s.iterations}</b></span>}
              {!!s.variations && <span className="sd-chip" title="Tasks in a Variation list with this Strategist, created in these dates"><small>Variations</small><b>{s.variations}</b></span>}
              <a className="sd-csv dl" href={csvHref.replace('&ads=', '&briefs=')} onClick={e => e.stopPropagation()}>
                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                ClickUp briefs (CSV)</a>
              <a className="sd-csv dl" href={csvHref} onClick={e => e.stopPropagation()}>
                <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                All {s.ads} ads (CSV)</a>
            </div>
            <div className="sd-grid">
              <section className="sd-card sd-wins">
                <h4>🏆 Winning briefs <span>all the brief&apos;s ads added together</span></h4>
                {s.winners.length ? (
                  <ol className="sd-winlist">
                    {wins.map((w, k) => (
                      <li key={w.adId} className={w.spend >= superWinnerSpend ? 'super' : ''} style={{ ['--i' as string]: Math.min(k, 12) } as React.CSSProperties}>
                        <span className="sw-spend">{money(w.spend)}</span>
                        <span className="sw-name" title={w.adName}>{w.spend >= superWinnerSpend && <span className="super-tag lead">Super</span>}{w.adName}</span>
                        <span className="sw-id mono">{w.briefId ? (w.taskUrl ? <a href={w.taskUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{w.briefId}</a> : w.briefId) : 'no brief ID'}</span>
                      </li>
                    ))}
                  </ol>
                ) : <p className="muted">No brief reached the winner threshold in this period.</p>}
                {s.winners.length > 8 && (
                  <button className="sd-more" onClick={e => { e.stopPropagation(); setAllWins(v => !v); }}>{allWins ? 'Show fewer' : `Show all ${s.winners.length}`}</button>
                )}
              </section>
              <section className="sd-card">
                <h4>Editors on their ads</h4>
                <ul className="sd-bars">
                  {s.editors.map(e => (
                    <li key={e.name}><span className="sb-name">{e.name}</span><b>{money(e.spend)}</b>
                      <span className="sb-bar"><i style={{ width: `${topEd ? Math.max(3, (e.spend / topEd) * 100) : 0}%` }} /></span></li>
                  ))}
                </ul>
                <h4 style={{ marginTop: 16 }}>Top briefs</h4>
                <ul className="sd-briefs">{s.topBriefs.slice(0, 6).map(b => (
                  <li key={b.briefId}><span className="mono">{b.taskUrl ? <a href={b.taskUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{b.briefId}</a> : b.briefId}</span>
                    <span className="sb-task" title={b.taskName ?? ''}>{b.taskName}</span><b>{money(b.spend)}</b></li>
                ))}</ul>
              </section>
              <section className="sd-card sd-span">
                <h4>Top {s.topAds.length} ads <span>spend credited to {s.name}</span></h4>
                <table className="sd-ads">
                  <thead><tr><th>Ad name</th><th>Source</th><th>Brief</th><th className="r">Spend</th></tr></thead>
                  <tbody>{s.topAds.map(a => {
                    const w = s.winners.find(x => (a.briefId ? x.briefId === a.briefId : x.adName === a.adName));
                    return (
                      <tr key={a.adId}>
                        <td className="sd-adname" title={a.adName}>{w && <span className={w.spend >= superWinnerSpend ? 'super-tag lead' : 'win-tag lead'} title={`Brief total ${money(w.spend)}`}>{w.spend >= superWinnerSpend ? 'Super' : 'Winner'}</span>}{a.adName}</td>
                        <td className="muted" title={a.via !== 'pod' && a.pod != null ? `The ad name says Pod ${a.pod}, but this is a resize or another team's brief, so its original Strategist gets it` : undefined}>{a.via === 'pod' ? `Pod ${a.pod}` : a.pod != null ? 'Original brief' : 'ClickUp'}</td>
                        <td className="mono">{a.briefId ? (a.taskUrl ? <a href={a.taskUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{a.briefId}</a> : a.briefId) : '—'}</td>
                        <td className="r"><b>{money(a.spend)}</b></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </section>
            </div>
          </div>
        </td></tr>
      )}
    </>
  );
}

/** Briefs per strategist per week (ClickUp, by created date) — Farwa, Dec 2 2026 */
function BriefWeeks({ rows, weeks }: { rows: StrategistRow[]; weeks: { from: string; to: string }[] }) {
  const list = rows.filter(r => r.briefs > 0).sort((a, b) => b.briefs - a.briefs || a.name.localeCompare(b.name));
  if (!list.length) return null;
  const max = Math.max(1, ...list.flatMap(r => r.perWeek ?? []));
  const label = (w: { from: string; to: string }) => {
    const f = new Date(`${w.from}T00:00:00Z`), t = new Date(`${w.to}T00:00:00Z`);
    const m = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return w.from === w.to ? m(f) : `${m(f)}–${f.getUTCMonth() === t.getUTCMonth() ? t.getUTCDate() : m(t)}`;
  };
  const days = (w: { from: string; to: string }) => Math.round((Date.parse(w.to) - Date.parse(w.from)) / 864e5) + 1;
  const fullWeeks = weeks.reduce((a, w) => a + days(w) / 7, 0);
  const totals = weeks.map((_, i) => list.reduce((a, r) => a + (r.perWeek?.[i] ?? 0), 0));
  return (
    <section className="card table-frame bweeks">
      <div className="sec-h"><h2>Briefs per week</h2><span>ClickUp briefs by the week they were created (new + iterations + variations; resizes not counted)</span></div>
      <table className="dtable">
        <thead><tr><th>Strategist</th>{weeks.map(w => <th key={w.from} className="r" title={days(w) < 7 ? `${days(w)}-day week (period edge)` : undefined}>{label(w)}{days(w) < 7 ? '*' : ''}</th>)}<th className="r">Total</th><th className="r" title="Total divided by the number of weeks in the period">Avg / week</th></tr></thead>
        <tbody>
          {list.map(r => (
            <tr key={r.key}><td>{r.name}</td>
              {(r.perWeek ?? []).map((n, i) => <td key={i} className="r bw-cell" style={{ ['--bw' as string]: n / max }}>{n || <span className="faint">0</span>}</td>)}
              <td className="r"><b>{r.briefs}</b></td><td className="r">{(r.briefs / fullWeeks).toFixed(1)}</td></tr>
          ))}
          <tr className="bw-total"><td>All strategists</td>{totals.map((n, i) => <td key={i} className="r">{n}</td>)}<td className="r"><b>{totals.reduce((a, n) => a + n, 0)}</b></td><td className="r">{(totals.reduce((a, n) => a + n, 0) / fullWeeks).toFixed(1)}</td></tr>
        </tbody>
      </table>
      {weeks.some(w => days(w) < 7) && <p className="cap-foot">* part of a week (the selected dates start or end mid-week). A brief shared by a joint pod counts once on that row; the All strategists line can count a brief twice if two separate rows share it.</p>}
    </section>
  );
}

function WinPills({ n, supers }: { n: number; supers: number }) {
  if (!n) return <span className="faint">0</span>;
  return <span className="win-pills"><span className="wp win">🏆 {n}</span>{supers > 0 && <span className="wp super">🔥 {supers}</span>}</span>;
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

/** Top three strategists, same look as the Editors podium: 2nd · 1st · 3rd */
function Podium({ rows, winnerSpend, superWinnerSpend }: { rows: StrategistRow[]; winnerSpend: number; superWinnerSpend: number }) {
  const order = [rows[1], rows[0], rows[2]].filter(Boolean) as StrategistRow[];
  const rank = (s: StrategistRow) => rows.indexOf(s) + 1;
  return (
    <section className="podium">
      {order.map(s => (
        <div key={s.key} className={`step p${rank(s)}`}>
          <span className="step-halo" aria-hidden="true" />
          <div className="medal">{rank(s)}</div>
          <div className="p-inner">
          <span className="avatar strat" style={{ width: rank(s) === 1 ? 68 : 56, height: rank(s) === 1 ? 68 : 56, fontSize: rank(s) === 1 ? 24 : 20 }}>{initials(s.name)}</span>
          <div className="p-name" title={s.name}>{s.name}</div>
          <div className="p-role">{s.group}{s.pods.length ? ` · Pod ${s.pods.join(', ')}` : ''}</div>
          <div className="p-spend"><CountUp value={s.spend} /></div>
          <div className="p-meta">
            {s.winners.length > 0 && <span className="winners" title={`Briefs over ${money(winnerSpend)}`}>🏆 {s.winners.length} winner{s.winners.length === 1 ? '' : 's'}</span>}
            {s.superWinners > 0 && <span className="super-pill" title={`Briefs over ${money(superWinnerSpend)}`}>🔥 {s.superWinners} super</span>}
          </div>
          <div className="p-sub">{s.briefs} briefs</div>
          </div>
        </div>
      ))}
    </section>
  );
}
