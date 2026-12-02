/**
 * Pod vs original brief (Aiman / Farwa, Nov 30 2026): the pod in the ad name wins only on its own team's tasks. Each
 * pod's team is worked out from the data (the team group, e.g. Internal / Iterations, where most of the pod's non-resize spend comes from). For a
 * resize task, or a task in another team's ClickUp list (e.g. a 16x9 version of Oliver's Internal brief named
 * "…Pod26…"), the ORIGINAL brief's ClickUp Strategist gets the credit; if that brief has no Strategist, the pod keeps it.
 *
 * Strategist attribution (Aiman, Nov 26 2026): the ad name's pod wins.
 *  1. Pod in the ad name ("…_Pod 111_…") -> that pod's strategist(s) (lib/pods.ts) get the ad's full spend; a shared pod
 *     is ONE joint row ("Liran Ravid / Farwa Javeed") with the full spend. Works on every ad, with or without a brief ID, whether or not an editor was found.
 *  2. No pod (or an unknown pod / the Auto Bot pod) -> the brief's ClickUp "Strategist" field (a resize task: the ORIGINAL
 *     brief's task, found through "_r<ID>" in its name, never the resize's own Strategist); for agency (6-digit)
 *     briefs the original agency task's Strategist first, else the Resilia task's. Two strategists = one joint row.
 *  3. Neither -> "No strategist", never dropped.
 * ClickUp Strategist users are matched to pod people by email (workspace members, kv `cu_users`), so one person is
 * one row whichever way their spend arrived. Only email hashes are stored (lib/pods emailHash).
 */
import { cfg } from './config';
import { addDays, nextMonth } from './dates';
import { viewChannels, type ChannelView } from './channels';
import { PEOPLE, PERSON_BY_EMAIL, PODS, podOf, type Strategist } from './pods';
import type { EditorRef, WinnerAd } from './types';
import { creativeKey } from './winners';
import { TEAMS, boardOf } from './teams';
const GROUP_OF_BOARD = new Map(TEAMS.map(t => [t.id, t.group as string]));

export type StrategistRow = {
  key: string; name: string; group: string; active: boolean; pods: number[];
  spend: number; share: number; ads: number; briefs: number; briefsWithSpend?: number; newBriefs?: number; iterations?: number; variations?: number; perWeek?: number[]; winners: WinnerAd[];
  /** how the spend arrived: from the ad name's pod vs the ClickUp Strategist field */
  podSpend: number; clickupSpend: number;
  /** Editors whose work this strategist's ads were credited to, biggest first */
  editors: { name: string; spend: number }[];
  products: string[];
  topBriefs: { briefId: string; taskName: string | null; taskUrl: string | null; spend: number }[];
  /** Biggest ads credited through the ClickUp Strategist field (no pod in the ad name): for checking */
  clickupAds: { adName: string; spend: number; briefId: string; taskName: string | null; taskUrl: string | null }[];
  /** Their biggest ads, from either source: for cross-checking against Triple Whale (all of them: ?ads=<key> CSV) */
  topAds: StrategistAd[];
  superWinners: number;
};
export type StrategistAd = { adId: string; adName: string; spend: number; via: 'pod' | 'clickup'; pod: number | null;
  briefId: string | null; taskName: string | null; taskUrl: string | null };
export type StrategistPayload = {
  month: string; range: { from: string; to: string } | null; channel: ChannelView; months: string[];
  dataFrom: string | null; dataTo: string | null;
  total: number; withStrategist: number; byPod: number; byClickUp: number;
  /** kept for the UI: spend credited to editors in the same period */
  attributed: number;
  noStrategist: { spend: number; ads: number; briefs: number };
  /** where the ClickUp brief counts come from (list -> briefs), for checking */
  briefLists?: { list: string; n: number }[];
  /** the weeks behind each row's perWeek counts */
  briefWeeks?: { from: string; to: string }[];
  briefRows?: { brief: string; name: string; url: string | null; created: string; list: string; kind: string; strategists: string }[];
  /** pod numbers seen in ad names that aren't in the pod list */
  unknownPods: { pod: number; spend: number; ads: number }[];
  strategists: StrategistRow[]; winnerSpend: number; superWinnerSpend: number;
  /** Duplication checks: every ad's spend lands exactly once (pod OR ClickUp OR no strategist) */
  checks: { sourcesAddUp: boolean; rowsAddUp: boolean; adsOff: number };
  /** Only with opts.adsFor: every ad credited to that strategist row */
  ads?: StrategistAd[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const PRODUCT: Record<string, string> = { OO: 'Oregano', AOG: 'Garlic', CIN: 'Cinnamon' };

export type Who = { key: string; name: string; group: string; active: boolean };
const fromPod = (s: Strategist): Who => ({ key: s.key, name: s.name, group: s.group, active: s.active });
/** Two or more people credited together (a shared pod, or two Strategists on a task): ONE joint row with the full amount */
export const joint = (ws: Who[]): Who => {
  const u = [...new Map(ws.map(w => [w.key, w])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return u.length === 1 ? u[0] : { key: u.map(w => w.key).join('+'), name: u.map(w => w.name).join(' / '), group: u[0].group, active: u.every(w => w.active) };
};

// Not strategists: placeholder / admin names that appear in the ClickUp Strategist field (Farwa, Dec 1 2026)
export const NOT_STRATEGISTS = new Set(['p:karen-hardwick']);
/** A ClickUp Strategist user -> the pod person with that email (kv `cu_users` hashes), else the same full name, else their own row */
export function makeFromClickUp(usersKv: { users: { id: number; name: string; hash: string | null }[] } | null) {
  const emailOf = new Map((usersKv?.users ?? []).map(u => [`u:${u.id}`, u.hash]));
  const norm = (n: string) => n.normalize('NFD').replace(/[^a-zA-Z ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
  const byName = new Map(Object.values(PEOPLE).map(p => [norm(p.name), p]));
  return (e: Pick<EditorRef, 'key' | 'name'>): Who => {
    const p = PERSON_BY_EMAIL.get(emailOf.get(e.key) ?? '') ?? byName.get(norm(e.name));
    return p ? fromPod(p) : { key: e.key, name: e.name, group: 'ClickUp only', active: true };
  };
}
/** The people on a task's Strategist field, as dashboard rows (placeholders dropped, each person once) */
export function peopleOf(fromClickUp: ReturnType<typeof makeFromClickUp>, users: { id: number; name: string }[] | null | undefined): Who[] {
  return [...new Map((users ?? []).map(u => fromClickUp({ key: `u:${u.id}`, name: u.name })).filter(w => !NOT_STRATEGISTS.has(w.key)).map(w => [w.key, w])).values()];
}

export async function buildStrategists(month: string, view: ChannelView = 'meta', range: { from: string; to: string } | null = null,
  opts: { agency?: boolean; adsFor?: string; briefsFor?: string } = {}): Promise<StrategistPayload> {
  const store = await import('./store');
  const [ads, months, span, usersKv] = await Promise.all([
    range ? store.loadAds(range.from, addDays(range.to, 1), viewChannels(view)) : store.loadAds(`${month}-01`, `${nextMonth(month)}-01`, viewChannels(view)),
    store.monthsAvailable(),
    store.dataSpan(),
    store.kvGet<{ users: { id: number; name: string; hash: string | null }[] }>('cu_users'),
  ]);
  const briefs = await store.loadBriefMap([...new Set(ads.flatMap(a => a.briefIds))], { agency: opts.agency ?? cfg.agencyCredit });
  // Resize tasks ("16x9_AOG-28165_rAOG-100721_…", "Via resize: …"): the ORIGINAL brief's strategist gets the credit,
  // never the resize task's own Strategist field
  const originalOf = (taskName: string | null | undefined) => taskName?.match(/_r((?:OO|AOG|CIN)-\d{4,})/i)?.[1]?.toUpperCase() ?? null;
  const originals = await store.originalStrategists([...new Set([...briefs.values()].map(b => originalOf(b.taskName)).filter((x): x is string => !!x))]);
  const fromClickUp = makeFromClickUp(usersKv);
  const podsOf = new Map<string, Set<number>>();
  for (const [n, ps] of Object.entries(PODS)) { const k = joint(ps.map(fromPod)).key; podsOf.set(k, (podsOf.get(k) ?? new Set()).add(Number(n))); }

  /*
   * One brief, one row (Farwa, Dec 1 2026). For brief rows and winners on this page:
   *  - an ad whose name carries a resize reference ("rCIN-102186") belongs to that ORIGINAL brief;
   *  - a resize task ("16x9_CIN-27257_rCIN-102186") belongs to its original brief too;
   *  - a number-only key ("#102186", "#665-W9") joins the real brief of the same ClickUp task ("CIN-102186", "AOG#665-W9").
   * Who gets credited is unchanged; only how briefs are grouped and counted as winners.
   */
  const RESIZE_REF = /(?:^|[^a-z])r(OO|AOG|CIN)[-_ ]?(\d{4,})(?!\d)/i;
  const preferred = new Map<string, string>(); // ClickUp task id -> its best brief key (a real "CIN-…" over "#…")
  const rank = (k: string) => (k.startsWith('#') ? 2 : k.includes('#') ? 1 : 0);
  for (const ad of ads) for (const id of ad.briefIds) {
    const t = briefs.get(id)?.taskId;
    if (!t) continue;
    const cur = preferred.get(t);
    if (!cur || rank(id) < rank(cur)) preferred.set(t, id);
  }
  const canonical = (id: string, adName: string): string => {
    const m = adName.match(RESIZE_REF);
    if (m) return `${m[1].toUpperCase()}-${m[2]}`;
    const info = briefs.get(id);
    const orig = originalOf(info?.taskName);
    if (orig) return orig;
    if (id.includes('#')) {
      const viaTask = info?.taskId ? preferred.get(info.taskId) : undefined;
      if (viaTask && !viaTask.startsWith('#')) return viaTask;
      const own = info?.taskName?.match(/^\s*(OO|AOG|CIN)[-_ ]?(\d{4,})/i);
      if (own && id.replace(/\D/g, '') === own[2]) return `${own[1].toUpperCase()}-${own[2]}`;
      if (viaTask) return viaTask;
    }
    return id;
  };
  // Winners are briefs (merged as above): all of a brief's ads added together; no brief ID -> by ad name
  const unitSpend = new Map<string, number>();
  for (const ad of ads) {
    const keys = ad.briefIds.length ? [...new Set(ad.briefIds.map(id => `b:${canonical(id, ad.adName)}`))] : [`c:${creativeKey(ad.adName)}`];
    for (const k of keys) unitSpend.set(k, (unitSpend.get(k) ?? 0) + ad.spend / keys.length);
  }
  type Acc = Who & { spend: number; podSpend: number; clickupSpend: number; ads: Set<string>; adList: Map<string, StrategistAd>;
    briefs: Map<string, { taskName: string | null; taskUrl: string | null; spend: number }>;
    winners: Map<string, WinnerAd>; editors: Map<string, number>; products: Set<string>;
    clickupAds: Map<string, { adName: string; spend: number; briefId: string; taskName: string | null; taskUrl: string | null }> };
  const acc = new Map<string, Acc>();
  let total = 0, byPod = 0, byClickUp = 0, attributed = 0;
  const none = { spend: 0, ads: 0, briefs: new Set<string>() };
  const unknown = new Map<number, { spend: number; ads: number }>();

  let adCredited = 0; // this ad's spend credited so far (duplication check)
  const credit = (who: Who, amount: number, ad: { adId: string; adName: string; spend: number }, briefId: string | null, via: 'pod' | 'clickup', pod: number | null = null) => {
    adCredited += amount;
    let a = acc.get(who.key);
    if (!a) { a = { ...who, spend: 0, podSpend: 0, clickupSpend: 0, ads: new Set(), adList: new Map(), briefs: new Map(), winners: new Map(), editors: new Map(), products: new Set(), clickupAds: new Map() }; acc.set(who.key, a); }
    a.spend += amount;
    if (via === 'pod') a.podSpend += amount; else a.clickupSpend += amount;
    a.ads.add(ad.adId);
    const canon = briefId ? canonical(briefId, ad.adName) : null;
    const info = canon ? briefs.get(canon) ?? (briefId ? briefs.get(briefId) : undefined) : undefined;
    const key = canon ?? '(no brief ID)';
    const b = a.briefs.get(key) ?? { taskName: info?.agency?.taskName ?? info?.taskName ?? (briefId ? null : ad.adName), taskUrl: info?.agency?.taskUrl ?? info?.taskUrl ?? null, spend: 0 };
    b.spend += amount;
    a.briefs.set(key, b);
    if (via === 'clickup' && briefId) {
      const c = a.clickupAds.get(ad.adId) ?? { adName: ad.adName, spend: 0, briefId, taskName: b.taskName, taskUrl: b.taskUrl };
      c.spend += amount;
      a.clickupAds.set(ad.adId, c);
    }
    const ad1 = a.adList.get(ad.adId) ?? { adId: ad.adId, adName: ad.adName, spend: 0, via, pod, briefId, taskName: b.taskName, taskUrl: b.taskUrl };
    ad1.spend += amount;
    a.adList.set(ad.adId, ad1);
    const wk = canon ? `b:${canon}` : `c:${creativeKey(ad.adName)}`, wSpend = unitSpend.get(wk) ?? 0;
    if (wSpend >= cfg.winnerSpend && !a.winners.has(wk)) a.winners.set(wk, { adId: wk, adName: canon ? (b.taskName ?? ad.adName) : ad.adName, spend: round2(wSpend), briefId: canon ?? '', taskUrl: b.taskUrl, via });
    const eds = [...(info?.status === 'ok' ? info.editors : []), ...(info?.agency?.editors ?? [])];
    for (const e of eds) a.editors.set(e.name, (a.editors.get(e.name) ?? 0) + amount / eds.length);
    const p = PRODUCT[(briefId ?? ad.adName).match(/^\s*(OO|AOG|CIN)/i)?.[1]?.toUpperCase() ?? ''];
    if (p) a.products.add(p);
  };

  // The ClickUp Strategist(s) for a brief: the agency original's first; for a resize, the ORIGINAL brief's only
  const clickupWho = (id: string): Who[] => {
    const info = briefs.get(id);
    const orig = originalOf(info?.taskName);
    const raw = info?.agency?.strategists?.length ? info.agency.strategists
      : orig ? originals.get(orig) ?? []
      : info?.strategists ?? [];
    return [...new Map(raw.map(fromClickUp).filter(s => !NOT_STRATEGISTS.has(s.key)).map(s => [s.key, s])).values()];
  };
  // The team GROUP a brief's task sits in (Internal / Iterations / Variations / Resizing / Agency): SKUs don't matter
  const boardOfBrief = (id: string | null) => {
    const info = id ? briefs.get(id) : undefined;
    const b = info ? boardOf({ listId: info.listId ?? null, workspace: info.workspace, product: info.product, name: info.taskName }) : null;
    return b ? GROUP_OF_BOARD.get(b) ?? null : null;
  };
  const isResize = (id: string | null) => !!(id && originalOf(briefs.get(id)?.taskName));
  // Each pod's own team: the board with most of the pod's spend, resizes left out
  const podHome = new Map<number, string>();
  {
    const tally = new Map<number, Map<string, number>>();
    for (const ad of ads) {
      const pod = podOf(ad.adName);
      if (pod == null || !PODS[pod]?.length || !ad.briefIds.length) continue;
      for (const id of ad.briefIds) {
        const b = boardOfBrief(id);
        if (!b || isResize(id)) continue;
        const m = tally.get(pod) ?? new Map<string, number>();
        m.set(b, (m.get(b) ?? 0) + ad.spend / ad.briefIds.length);
        tally.set(pod, m);
      }
    }
    for (const [pod, m] of tally) podHome.set(pod, [...m].sort((x, y) => y[1] - x[1])[0][0]);
  }

  let adsOff = 0;
  for (const ad of ads) {
    total += ad.spend;
    adCredited = 0;
    const noneBefore = none.spend;
    const check = () => { if (Math.abs(adCredited + (none.spend - noneBefore) - ad.spend) > 0.01) adsOff++; };
    const share = ad.briefIds.length ? ad.spend / ad.briefIds.length : ad.spend;
    for (const id of ad.briefIds) {
      const info = briefs.get(id);
      if (info && ((info.status === 'ok' && info.editors.length) || info.agency?.editors.length)) attributed += share;
    }
    // 1. The ad name's pod
    const pod = podOf(ad.adName);
    const people = pod != null ? PODS[pod] ?? [] : [];
    if (pod != null && !PODS[pod] && pod !== 999 && pod !== 998) { // 999 = Auto Bot, 998 = Karen (placeholder)
      const u = unknown.get(pod) ?? { spend: 0, ads: 0 };
      unknown.set(pod, { spend: u.spend + ad.spend, ads: u.ads + 1 });
    }
    if (people.length) {
      const who = joint(people.map(fromPod)); // a shared pod is one joint row with the full spend
      const briefIds = ad.briefIds.length ? ad.briefIds : [null];
      for (const id of briefIds) {
        const amount = ad.spend / briefIds.length;
        // A resize, or a task in another team's list: the original brief's Strategist, if it has one
        const board = boardOfBrief(id), home = podHome.get(pod!);
        const away = !!id && (isResize(id) || (!!board && !!home && board !== home));
        const strats = away ? clickupWho(id!) : [];
        // The original brief's Strategist is (one of) the pod's own people: their own brief, keep it as pod spend
        const own = strats.some(st => people.some(pp => fromPod(pp).key === st.key));
        if (strats.length && !own) { byClickUp += amount; credit(joint(strats), amount, ad, id, 'clickup', pod); }
        else { byPod += amount; credit(who, amount, ad, id, 'pod', pod); }
      }
      check();
      continue;
    }
    // 2. The ClickUp Strategist field, per brief
    let credited = false;
    for (const id of ad.briefIds) {
      const uniq = clickupWho(id); // a resize: the original's strategist only
      if (!uniq.length) { none.spend += share; none.briefs.add(id); continue; }
      byClickUp += share; credited = true;
      credit(joint(uniq), share, ad, id, 'clickup'); // two Strategists on a task: one joint row, like a shared pod
    }
    // 3. Nothing
    if (!ad.briefIds.length) none.spend += ad.spend;
    if (!credited) none.ads++;
    check();
  }

  const withStrategist = byPod + byClickUp;
  const strategists = [...acc.values()].map(a => ({
    key: a.key, name: a.name, group: a.group, active: a.active, pods: [...(podsOf.get(a.key) ?? [])].sort((x, y) => x - y),
    spend: round2(a.spend), share: withStrategist ? a.spend / withStrategist : 0, ads: a.ads.size,
    briefs: [...a.briefs.keys()].filter(k => k !== '(no brief ID)').length,
    podSpend: round2(a.podSpend), clickupSpend: round2(a.clickupSpend),
    winners: [...a.winners.values()].sort((x, y) => y.spend - x.spend),
    editors: [...a.editors].map(([name, spend]) => ({ name, spend: round2(spend) })).sort((x, y) => y.spend - x.spend).slice(0, 5),
    products: [...a.products].sort(),
    clickupAds: [...a.clickupAds.values()].map(c => ({ ...c, spend: round2(c.spend) })).sort((x, y) => y.spend - x.spend).slice(0, 15),
    topAds: [...a.adList.values()].map(x => ({ ...x, spend: round2(x.spend) })).sort((x, y) => y.spend - x.spend).slice(0, 20),
    superWinners: [...a.winners.values()].filter(w => w.spend >= cfg.superWinnerSpend).length,
    topBriefs: [...a.briefs].map(([briefId, b]) => ({ briefId, ...b, spend: round2(b.spend) })).sort((x, y) => y.spend - x.spend).slice(0, 25),
  })).sort((x, y) => y.spend - x.spend || x.name.localeCompare(y.name));

  /*
   * Brief count from ClickUp (Farwa, Dec 2 2026): briefs whose ClickUp Strategist is this person, created in the
   * period, each brief once (store.strategistBriefTasks). A joint pod row counts briefs of either person once.
   * The old count (briefs that had ad spend in the period) stays as briefsWithSpend.
   */
  const pFrom = range?.from ?? `${month}-01`, pTo = range?.to ?? addDays(`${nextMonth(month)}-01`, -1);
  const cuBriefs = await store.strategistBriefTasks(pFrom, pTo, cfg.timezone);
  // New briefs vs iterations / variations of an existing brief, by the ClickUp list the task is in
  type Kind = 'brief' | 'iteration' | 'variation';
  const kindOf = (list: string | null): Kind => (/iteration/i.test(list ?? '') ? 'iteration' : /variation|variant|resiz/i.test(list ?? '') ? 'variation' : 'brief');
  /*
   * Each brief counts on ONE row: the row of exactly the strategists on the task ("Kenny / Zayd" only gets briefs
   * that list both; Kenny's row gets the ones that list only Kenny). If there is no row for that exact set (nobody
   * with spend), each person's own row gets it, so no brief is lost.
   */
  const rowKeys = new Set(strategists.map(r => r.key));
  const briefKeys = new Map<string, Record<Kind, Set<string>>>(); // row key -> brief keys by kind
  const add = (rowKey: string, kind: Kind, brief: string) => {
    const m = briefKeys.get(rowKey) ?? { brief: new Set<string>(), iteration: new Set<string>(), variation: new Set<string>() };
    m[kind].add(brief); briefKeys.set(rowKey, m);
  };
  const briefLists = new Map<string, number>();
  for (const t of cuBriefs) {
    const people = peopleOf(fromClickUp, t.strategists);
    if (!people.length) continue;
    const kind = kindOf(t.list_name);
    const jk = joint(people).key;
    // a shared pod row (e.g. Farwa / Liran) also owns briefs of either of its people when they have no row of their own
    if (rowKeys.has(jk)) add(jk, kind, t.brief);
    else for (const w of people) {
      if (rowKeys.has(w.key)) add(w.key, kind, t.brief);
      else { const podRow = [...rowKeys].find(k => k.includes('+') && k.split('+').includes(w.key) && podsOf.has(k)); if (podRow) add(podRow, kind, t.brief); }
    }
    const l = `${t.workspace === 'agency' ? 'Agency: ' : ''}${t.list_name ?? '?'} (${kind})`;
    briefLists.set(l, (briefLists.get(l) ?? 0) + 1);
  }
  // Mon–Sun weeks touching the period (first / last may be partial)
  const createdOf = new Map(cuBriefs.map(t => [t.brief, t.created]));
  const dow = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0
  const weeks: { from: string; to: string }[] = [];
  for (let w = addDays(pFrom, -dow(pFrom)); w <= pTo; w = addDays(w, 7)) weeks.push({ from: w < pFrom ? pFrom : w, to: addDays(w, 6) > pTo ? pTo : addDays(w, 6) });
  const weekIndex = (d: string) => weeks.findIndex(w => d >= w.from && d <= w.to);
  // One row's counted ClickUp tasks, for the CSV download (cross-checking against ClickUp)
  const rowSet = opts.briefsFor ? new Set([...(briefKeys.get(opts.briefsFor)?.brief ?? []), ...(briefKeys.get(opts.briefsFor)?.iteration ?? []), ...(briefKeys.get(opts.briefsFor)?.variation ?? [])]) : null;
  const briefRows = opts.briefsFor && rowSet ? cuBriefs.filter(t => rowSet.has(t.brief))
    .map(t => ({ brief: t.brief, name: t.name, url: t.url, created: t.created, list: `${t.workspace === 'agency' ? 'Agency: ' : ''}${t.list_name ?? ''}`, kind: kindOf(t.list_name), strategists: (t.strategists ?? []).map(u => u.name).join(' / ') })) : undefined;
  for (const r of strategists) {
    const u = { brief: new Set<string>(), iteration: new Set<string>(), variation: new Set<string>() };
    { const m = briefKeys.get(r.key); if (m) for (const kind of ['brief', 'iteration', 'variation'] as Kind[]) for (const b of m[kind]) u[kind].add(b); }
    const all = new Set([...u.brief, ...u.iteration, ...u.variation]);
    // Briefs per week (Mon–Sun weeks of the period, by ClickUp created date) — Farwa, Dec 2 2026
    const perWeek = weeks.map(() => 0);
    for (const b of all) { const d = createdOf.get(b); if (!d) continue; const w = weekIndex(d); if (w >= 0) perWeek[w]++; }
    Object.assign(r, { briefsWithSpend: r.briefs, briefs: all.size, newBriefs: u.brief.size, iterations: u.iteration.size, variations: u.variation.size, perWeek });
  }

  return {
    ...(briefRows ? { briefRows } : {}),
    briefWeeks: weeks,
    briefLists: [...briefLists].map(([list, n]) => ({ list, n })).sort((a, b) => b.n - a.n),
    month, range, channel: view, months: months.includes(month) ? months : [month, ...months].sort().reverse(),
    dataFrom: span.from, dataTo: span.to,
    total: round2(total), withStrategist: round2(withStrategist), byPod: round2(byPod), byClickUp: round2(byClickUp),
    attributed: round2(attributed),
    noStrategist: { spend: round2(none.spend), ads: none.ads, briefs: none.briefs.size },
    unknownPods: [...unknown].map(([pod, u]) => ({ pod, spend: round2(u.spend), ads: u.ads })).sort((a, b) => b.spend - a.spend),
    strategists, winnerSpend: cfg.winnerSpend, superWinnerSpend: cfg.superWinnerSpend,
    checks: {
      sourcesAddUp: Math.abs(byPod + byClickUp + none.spend - total) < 0.01,
      rowsAddUp: Math.abs(strategists.reduce((x, r) => x + r.spend, 0) - withStrategist) < 1, // rounding of each row only
      adsOff,
    },
    ...(opts.adsFor ? { ads: [...(acc.get(opts.adsFor)?.adList.values() ?? [])].map(x => ({ ...x, spend: round2(x.spend) })).sort((x, y) => y.spend - x.spend) } : {}),
  };
}
