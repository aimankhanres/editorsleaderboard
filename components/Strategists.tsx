'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { StrategistPayload, StrategistRow } from '@/lib/strategists';
import { initials, money } from '@/lib/format';
import PeriodBar, { type Period } from './PeriodBar';

const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function Strategists() {
  const [period, setPeriod] = useState<Period>({ month: thisMonth(), range: null, channel: 'all' });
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
          <p className="sub">The <strong>pod in the ad name</strong> decides the strategist (a shared pod is one joint row); ads with no pod fall back to the ClickUp <strong>Strategist</strong> field</p>
        </div>
      </header>
      <PeriodBar value={period} months={data?.months ?? [period.month]} onChange={setPeriod} min={data?.dataFrom} max={data?.dataTo} />

      {error && <div className="banner">Couldn&apos;t refresh: {error}</div>}
      {!data && !error && <div className="empty">Loading…</div>}
      {data && (
        <>
          <section className="stats">
            <Stat label="Credited to strategists" value={money(data.withStrategist)} sub={`${data.total ? Math.round((data.withStrategist / data.total) * 100) : 0}% of ${money(data.total)} spend`} />
            <Stat label="From ad-name pods" value={money(data.byPod)} sub={`ClickUp Strategist field: ${money(data.byClickUp)}`} />
            <Stat label={`Winners (${money(data.winnerSpend)}+)`} value={`${winners}`} sub={`${supers} super winners (${money(data.superWinnerSpend)}+) · ${data.strategists.length} strategists`} accent />
            <Stat label="No strategist" value={money(data.noStrategist.spend)} sub={`${data.noStrategist.ads} ads with no pod and no ClickUp Strategist`} warn={data.noStrategist.spend > 0} />
          </section>

          {rows.length > 0 && !q && <Podium rows={rows.slice(0, 3)} winnerSpend={data.winnerSpend} />}

          <section className="controls cap-controls">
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
                <tr><th>#</th><th>Strategist</th><th className="r">Spend</th><th className="r" title="Ads whose name carries this pod: matches a Triple Whale filter on the pod">From pods</th><th className="r" title="Ads with no pod in the name, credited through the ClickUp Strategist field">From ClickUp</th><th>Share</th><th className="r">Briefs</th>
                  <th className="r" title="Briefs whose ads add up to the winner threshold; 🔥 = super winners">Winners</th><th>Top editors</th></tr>
              </thead>
              <tbody>
                {rows.map((s, i) => <Row key={s.key} s={s} i={i} top={top} open={open === s.key} onToggle={() => setOpen(open === s.key ? null : s.key)} csvHref={`/api/strategists?${periodQs}&ads=${encodeURIComponent(s.key)}`} superWinnerSpend={data.superWinnerSpend} />)}
              </tbody>
            </table>
            {!rows.length && <div className="empty">{q ? `Nobody matches “${query}”.` : 'No strategist spend in this period yet.'}</div>}
          </div>
          {data.unknownPods.length > 0 && (
            <div className="banner soft">Pods in ad names that aren&apos;t in the pod list (credited through ClickUp instead): {data.unknownPods.slice(0, 8).map(u => `Pod ${u.pod} (${money(u.spend)})`).join(', ')}</div>
          )}
          <p className="cap-foot">
            A pod in the ad name wins; a shared pod (Pod26 = Liran / Farwa) is its own row with the pod&apos;s full total. Ads with no pod use the ClickUp Strategist field (for agency briefs, the
            original agency task&apos;s). Every ad counts, with or without a brief ID or an editor. Winner = a brief whose ads (every hook, version and copy, Meta + Google) add up to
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
  return (
    <>
      <tr className={`drow ${open ? 'open' : ''} ${i < 3 ? `t${i + 1}` : ''}`} onClick={onToggle} aria-expanded={open}>
        <td className={`rank-n r${i + 1}`}>{i + 1}</td>
        <td>
          <div className="who-cell">
            <span className="avatar strat" style={{ width: 32, height: 32, fontSize: 12 }}>{initials(s.name)}</span>
            <div><div className="name">{s.name}{!s.active && <span className="chip" style={{ marginLeft: 6 }}>inactive</span>}</div>
              <div className="role">{s.group}{s.pods.length ? ` · Pod ${s.pods.join(', ')}` : ''}{s.products.length ? ` · ${s.products.join(', ')}` : ''}</div></div>
          </div>
        </td>
        <td className="r money-cell">{money(s.spend)}</td>
        <td className="r">{s.podSpend ? money(s.podSpend) : <span className="faint">—</span>}</td>
        <td className="r">{s.clickupSpend ? money(s.clickupSpend) : <span className="faint">—</span>}</td>
        <td><div className="share-cell"><span className="bar"><span style={{ width: `${Math.max(2, top ? (s.spend / top) * 100 : 0)}%` }} /></span><small>{(s.share * 100).toFixed(1)}%</small></div></td>
        <td className="r">{s.briefs}</td>
        <td className="r">{s.winners.length ? <span className="pill-n win">{s.winners.length}{s.superWinners > 0 && <span className="super-n">🔥{s.superWinners}</span>}</span> : <span className="faint">0</span>}</td>
        <td><div className="chips">{s.editors.slice(0, 3).map(e => <span key={e.name} className="chip" title={money(e.spend)}>{e.name}</span>)}</div></td>
      </tr>
      {open && (
        <tr className="dsub"><td colSpan={9}>
          <div className="board-split">
            <div className="bs-item">
              <div className="bs-h"><span>Where the spend came from</span></div>
              <ul className="mini-list"><li><span>Pod in the ad name</span><b>{money(s.podSpend)}</b></li><li><span>ClickUp Strategist field</span><b>{money(s.clickupSpend)}</b></li></ul>
              <div className="bs-h" style={{ marginTop: 12 }}><span>Editors on their ads</span></div>
              <ul className="mini-list">{s.editors.map(e => <li key={e.name}><span>{e.name}</span><b>{money(e.spend)}</b></li>)}</ul>
            </div>
            <div className="bs-item" style={{ gridColumn: '1 / -1' }}>
              <div className="bs-h"><span>Top {s.topAds.length} ads (spend credited to {s.name})</span>
                <a className="btn-ghost small" href={csvHref} onClick={e => e.stopPropagation()}>Download all {s.ads} ads (CSV)</a></div>
              <table className="score-table ads-table">
                <thead><tr><th>Ad name</th><th>Source</th><th>Brief</th><th className="r">Spend</th></tr></thead>
                <tbody>{s.topAds.map(a => {
                  const w = s.winners.find(x => (a.briefId ? x.briefId === a.briefId : x.adName === a.adName));
                  return (
                    <tr key={a.adId}>
                      <td className="ellip" title={a.adName}>{a.adName}{w && <span className={w.spend >= superWinnerSpend ? 'super-tag' : 'win-tag'} title={`Brief total ${money(w.spend)}`}>{w.spend >= superWinnerSpend ? 'Super' : 'Winner'}</span>}</td>
                      <td className="muted" title={a.via !== 'pod' && a.pod != null ? `The ad name says Pod ${a.pod}, but this is a resize or another team's brief, so its original Strategist gets it` : undefined}>{a.via === 'pod' ? `Pod ${a.pod}` : a.pod != null ? 'Original brief' : 'ClickUp'}</td>
                      <td className="mono">{a.briefId ? (a.taskUrl ? <a href={a.taskUrl} target="_blank" rel="noreferrer">{a.briefId}</a> : a.briefId) : '—'}</td>
                      <td className="r">{money(a.spend)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            {s.winners.length > 0 && (
              <div className="bs-item" style={{ gridColumn: '1 / -1' }}>
                <div className="bs-h"><span>Winning briefs ({s.winners.length}{s.superWinners ? `, ${s.superWinners} super` : ''}): the brief&apos;s total spend</span></div>
                <ul className="mini-list">{s.winners.map(w => (
                  <li key={w.adId}><span className="ellip" title={w.adName}>{w.adName}{w.spend >= superWinnerSpend && <span className="super-tag">Super</span>}</span>
                    <span className="mono">{w.taskUrl ? <a href={w.taskUrl} target="_blank" rel="noreferrer">{w.briefId}</a> : w.briefId}</span><b>{money(w.spend)}</b></li>
                ))}</ul>
              </div>
            )}
            <div className="bs-item" style={{ gridColumn: 'span 2' }}>
              <div className="bs-h"><span>Top briefs</span></div>
              <ul className="mini-list">{s.topBriefs.slice(0, 10).map(b => (
                <li key={b.briefId}><span className="mono">{b.briefId}</span>
                  <span className="ellip">{b.taskUrl ? <a href={b.taskUrl} target="_blank" rel="noreferrer">{b.taskName ?? 'Open task'}</a> : b.taskName}</span><b>{money(b.spend)}</b></li>
              ))}</ul>
            </div>
          </div>
        </td></tr>
      )}
    </>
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

/** Top three strategists, same look as the Editors podium: 2nd · 1st · 3rd */
function Podium({ rows, winnerSpend }: { rows: StrategistRow[]; winnerSpend: number }) {
  const order = [rows[1], rows[0], rows[2]].filter(Boolean) as StrategistRow[];
  const rank = (s: StrategistRow) => rows.indexOf(s) + 1;
  return (
    <section className="podium">
      {order.map(s => (
        <div key={s.key} className={`step p${rank(s)}`}>
          <div className="medal">{rank(s)}</div>
          <span className="avatar strat" style={{ width: rank(s) === 1 ? 68 : 56, height: rank(s) === 1 ? 68 : 56, fontSize: rank(s) === 1 ? 24 : 20 }}>{initials(s.name)}</span>
          <div className="p-name">{s.name}</div>
          <div className="p-role">{s.group}{s.pods.length ? ` · Pod ${s.pods.join(', ')}` : ''}</div>
          <div className="p-spend">{money(s.spend)}</div>
          <div className="p-meta">
            {s.winners.length > 0 && <span className="winners" title={`Briefs over ${money(winnerSpend)}`}>🏆 {s.winners.length} winner{s.winners.length === 1 ? '' : 's'}{s.superWinners > 0 ? ` · 🔥 ${s.superWinners}` : ''}</span>}
            <span>{s.briefs} briefs</span>
          </div>
        </div>
      ))}
    </section>
  );
}
