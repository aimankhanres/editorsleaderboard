import { NextResponse } from 'next/server';
import { cfg } from '@/lib/config';
import { isCronAuthorized } from '@/lib/auth';
import { addDays, monthOf, monthStart, prevMonth, todayIn } from '@/lib/dates';
import { adTotals, adTotalsDaily, adsOnDay, dailyTotals, diagnose, fetchAdSpend, probe } from '@/lib/triplewhale';
import { PODS, podOf } from '@/lib/pods';
import { CHANNELS } from '@/lib/channels';
import { q } from '@/lib/db';
import { briefsEditedBy, clickupCheck, lookupBriefs, CLICKUP_PAUSED } from '@/lib/clickup';
import { buildLeaderboard } from '@/lib/leaderboard';
import { TEAMS } from '@/lib/teams';
import { extractBriefIds, isInternalKey } from '@/lib/briefs';
import { allocate, buildTeams } from '@/lib/leaderboard';
import * as store from '@/lib/store';
import { VIEWS, snapPrefix, viewChannels } from '@/lib/channels';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 300; // seconds; Hobby with Fluid compute allows 300
const BUDGET_MS = Number(process.env.SYNC_BUDGET_SECONDS ?? 240) * 1000;

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const started = Date.now();
  const deadline = started + BUDGET_MS;
  const url = new URL(req.url);

  const today = todayIn(cfg.timezone);
  const month = monthOf(today);
  // ?days=YYYY-MM-DD:YYYY-MM-DD : backfill exactly those days (e.g. an earlier month, a few days per run)
  const days = url.searchParams.get('days')?.match(/^(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/);
  const months = days ? [...new Set([monthOf(days[1]), monthOf(days[2])])]
    : Number(today.slice(8, 10)) <= 3 ? [prevMonth(month), month] : [month];
  const from = days ? days[1] : monthStart(months[0]);

  // ?diag=1 : run variants of the Triple Whale query to see which parts the API accepts. Writes nothing.
  if (url.searchParams.get('diag') === 'clickup') return NextResponse.json(await clickupCheck(url.searchParams.get('brief') || 'AOG-10150'));
  // ?requeue=other : mark 6-digit "not found" briefs for a fresh lookup (resize fallback). Next syncs pick them up.
  if (url.searchParams.get('requeue') === 'internal') {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    return NextResponse.json({ requeued: await store.requeueInternalBriefs() });
  }
  if (url.searchParams.get('requeue') === 'other') {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    return NextResponse.json({ requeued: await store.requeueOtherWorkspaceBriefs() });
  }
  // ?reextract=1 : re-run brief extraction on stored ad names (after the rules in lib/briefs.ts change)
  if (url.searchParams.get('reextract')) {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    return NextResponse.json({ adNamesChanged: await store.reextractBriefIds() });
  }
  // ?diag=attribaudit&month=YYYY-MM : read-only. Every dollar of the month is either credited or in Needs review, and the
  // editors' credit adds up to credited + the agency/resize double credit. Both channels.
  if (url.searchParams.get('diag') === 'attribaudit') {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    const m = url.searchParams.get('month') ?? month;
    const ads = await store.loadMonthAds(m, null);
    const briefs = await store.loadBriefMap([...new Set(ads.flatMap(a => a.briefIds))], { agency: cfg.agencyCredit });
    const alloc = allocate(ads, briefs, await store.loadRoster());
    const dbTotal = await q<{ t: number; n: number; z: number }>(
      `SELECT COALESCE(sum(s), 0)::float t, COUNT(*)::int n, COUNT(*) FILTER (WHERE s = 0)::int z
         FROM (SELECT ad_id, sum(spend) s FROM ad_spend WHERE to_char(spend_date, 'YYYY-MM') = $1 GROUP BY ad_id) x`, [m]);
    const review = alloc.review.filter(r => r.kind !== 'name_mismatch');
    const reviewSum = review.reduce((a, r) => a + r.spend, 0);
    const editorsSum = alloc.editors.reduce((a, e) => a + e.spend, 0);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return NextResponse.json({
      month: m, ads: ads.length, dbAds: dbTotal[0].n, dbAdsNettingToZero: dbTotal[0].z,
      total: alloc.total, dbTotal: r2(dbTotal[0].t), credited: alloc.attributed, needsReview: r2(reviewSum),
      creditedPlusReview: r2(alloc.attributed + reviewSum), gapTotalVsCreditedPlusReview: r2(alloc.total - alloc.attributed - reviewSum),
      editorsSum: r2(editorsSum), overlap: alloc.overlap, gapEditorsVsCreditedPlusOverlap: r2(editorsSum - alloc.attributed - alloc.overlap),
      reviewByKind: Object.fromEntries([...new Set(review.map(r => r.kind))].map(k => [k, r2(review.filter(r => r.kind === k).reduce((a, r) => a + r.spend, 0))])),
    });
  }
  // ?diag=reconcile&from=&to= : read-only. Per day and channel: Triple Whale ads + spend vs what ad_spend holds.
  if (url.searchParams.get('diag') === 'reconcile') {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    const from = url.searchParams.get('from')!, to = url.searchParams.get('to')!;
    const out: Record<string, unknown>[] = [];
    for (const ch of CHANNELS) {
      const tw = await dailyTotals(ch.tw, ch.campaignTypes, from, to);
      const db = await q<{ day: string; ads: number; spend: number }>(
        `SELECT to_char(spend_date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS ads, SUM(spend)::float AS spend
           FROM ad_spend WHERE channel = $1 AND spend_date BETWEEN $2::date AND $3::date GROUP BY 1`, [ch.tw, from, to]);
      const dbBy = new Map(db.map(r => [r.day, r]));
      const daysAll = [...new Set([...tw.map(r => r.day), ...db.map(r => r.day)])].sort();
      for (const d of daysAll) {
        const t = tw.find(r => r.day === d), b = dbBy.get(d);
        out.push({ channel: ch.id, day: d, twAds: t?.ads ?? 0, dbAds: b?.ads ?? 0, twSpend: t?.spend ?? 0, dbSpend: Math.round((b?.spend ?? 0) * 100) / 100 });
      }
    }
    return NextResponse.json(out);
  }
  // ?diag=reconcileday&day=&channel=meta|google : read-only. Ad-by-ad differences for one day.
  if (url.searchParams.get('diag') === 'reconcileday') {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    const day = url.searchParams.get('day')!, ch = CHANNELS.find(c => c.id === url.searchParams.get('channel')) ?? CHANNELS[0];
    const tw = await adsOnDay(ch.tw, ch.campaignTypes, day);
    const db = await q<{ ad_id: string; spend: number }>(`SELECT ad_id, spend::float spend FROM ad_spend WHERE channel = $1 AND spend_date = $2::date`, [ch.tw, day]);
    const dbBy = new Map(db.map(r => [r.ad_id.replace(/^g:/, ''), r.spend]));
    const twBy = new Map(tw.map(r => [r.adId, r]));
    const diffs = [...new Set([...twBy.keys(), ...dbBy.keys()])].map(id => ({ adId: id, name: twBy.get(id)?.name ?? '', tw: twBy.get(id)?.spend ?? 0, db: dbBy.get(id) ?? 0 }))
      .filter(r => Math.abs(r.tw - r.db) >= 0.005);
    return NextResponse.json({ day, channel: ch.id, twAds: tw.length, dbAds: db.length, diffs: diffs.slice(0, 200), diffCount: diffs.length });
  }
  // ?diag=pods&from=YYYY-MM-DD&to=YYYY-MM-DD : read-only reconciliation. Spend per pod (from ad names) straight from
  // Triple Whale vs what the dashboard has stored in ad_spend for the same days and channels. Writes nothing.
  if (url.searchParams.get('diag') === 'pods') {
    if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
    const from = url.searchParams.get('from') ?? `${today.slice(0, 7)}-01`, to = url.searchParams.get('to') ?? today;
    const tw = new Map<number, { spend: number; ads: number }>();
    let twTotal = 0;
    for (const ch of CHANNELS) {
      const rows = await adTotalsDaily(ch.tw, ch.campaignTypes, from, to);
      for (const r of rows) {
        twTotal += r.spend;
        const pod = podOf(r.adName);
        if (pod == null) continue;
        const e = tw.get(pod) ?? { spend: 0, ads: 0 };
        tw.set(pod, { spend: e.spend + r.spend, ads: e.ads + 1 });
      }
    }
    const stored = await q<{ ad_name: string; spend: number }>(
      `SELECT max(ad_name) ad_name, sum(spend)::float spend FROM ad_spend WHERE spend_date BETWEEN $1::date AND $2::date GROUP BY ad_id`, [from, to]);
    const db = new Map<number, number>();
    let dbTotal = 0;
    for (const r of stored) { dbTotal += r.spend; const pod = podOf(r.ad_name); if (pod != null) db.set(pod, (db.get(pod) ?? 0) + r.spend); }
    const pods = [...new Set([...tw.keys(), ...db.keys()])].sort((a, b) => a - b).map(pod => ({
      pod, people: (PODS[pod] ?? []).map(p => p.name).join(' / ') || null,
      tripleWhale: Math.round((tw.get(pod)?.spend ?? 0) * 100) / 100, dashboard: Math.round((db.get(pod) ?? 0) * 100) / 100, ads: tw.get(pod)?.ads ?? 0,
    }));
    return NextResponse.json({ from, to, tripleWhaleTotal: Math.round(twTotal), dashboardTotal: Math.round(dbTotal), pods });
  }
  // ?diag=channel&channel=google-ads : read-only check of how much of another channel's spend is traceable
  // to briefs/editors, using the brief lookups we already have. Writes nothing.
  if (url.searchParams.get('diag') === 'channel') {
    const channel = url.searchParams.get('channel') || 'google-ads';
    const ads = (await adTotals(channel, from, today)).map(a => ({ ...a, campaign: a.campaign ?? '', briefIds: extractBriefIds(a.adName) }));
    const sum = (xs: { spend: number }[]) => Math.round(xs.reduce((s, x) => s + x.spend, 0));
    const withBrief = ads.filter(a => a.briefIds.length);
    const byType = new Map<string, { ads: number; spend: number; withBrief: number }>();
    for (const a of ads) {
      const k = a.campaignType || '(none)';
      const t = byType.get(k) ?? { ads: 0, spend: 0, withBrief: 0 };
      t.ads++; t.spend += a.spend; if (a.briefIds.length) t.withBrief += a.spend;
      byType.set(k, t);
    }
    const briefIds = [...new Set(withBrief.flatMap(a => a.briefIds))];
    const briefMap = cfg.hasDb ? await store.loadBriefMap(briefIds) : new Map();
    const roster = cfg.hasDb ? await store.loadRoster() : new Map();
    const alloc = allocate(ads, briefMap, roster);
    const kinds = new Map<string, number>();
    for (const r of alloc.review) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + r.spend);
    const teams = buildTeams(alloc.editors, new Map()).map(t => ({
      team: t.name, spend: Math.round(t.spend), withSpend: t.editors.filter(e => e.spend > 0).length,
      top: t.editors.filter(e => e.spend > 0).slice(0, 5).map(e => `${e.name} $${Math.round(e.spend)}`),
    }));
    return NextResponse.json({
      channel, from, to: today, ads: ads.length, total: sum(ads), withBriefId: sum(withBrief),
      briefs: briefIds.length, briefsAlreadyLookedUp: briefMap.size,
      creditedToEditors: Math.round(alloc.attributed),
      notCredited: Object.fromEntries([...kinds].map(([k, v]) => [k, Math.round(v)])),
      byCampaignType: Object.fromEntries([...byType].map(([k, v]) => [k, { ads: v.ads, spend: Math.round(v.spend), withBriefId: Math.round(v.withBrief) }])),
      teams,
      topNoBrief: ads.filter(a => !a.briefIds.length).sort((a, b) => b.spend - a.spend).slice(0, 8)
        .map(a => `${Math.round(a.spend)} | ${a.campaignType ?? ''} | ${a.adName.slice(0, 70)} | ${(a.campaign ?? '').slice(0, 40)}`),
      sampleWithBrief: [...withBrief].sort((a, b) => b.spend - a.spend).slice(0, 6).map(a => `${Math.round(a.spend)} | ${a.adName.slice(0, 80)}`),
    });
  }
  // ?diag=audit&team=resizing&offset=0&limit=10 : read-only. For each listed editor, fetch every ClickUp task
  // where they are in the Editor field and check that each brief the dashboard credits to them is one of those.
  if (url.searchParams.get('diag') === 'audit') {
    const team = TEAMS.find(t => t.id === url.searchParams.get('team')) ?? TEAMS[0];
    const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 8);
    const lb = await buildLeaderboard(month, 'all');
    const board = lb.teams.find(t => t.id === team.id)!;
    const out = [];
    for (const m of team.members.slice(offset, offset + limit)) {
      if (!m.id) { out.push({ editor: m.name, skipped: 'not in ClickUp' }); continue; }
      const row = board.editors.find(e => e.key === `u:${m.id}`);
      const credited = row?.briefs ?? [];
      if (Date.now() > deadline) { out.push({ editor: m.name, skipped: 'time budget' }); continue; }
      const mine = await briefsEditedBy(m.id);
      const notTheirs = credited.filter(b => !mine.briefs.has(b.briefId));
      out.push({
        editor: m.name, spend: Math.round(row?.spend ?? 0), creditedBriefs: credited.length, clickupTasks: mine.tasks,
        verified: credited.length - notTheirs.length,
        notTheirs: notTheirs.map(b => ({ briefId: b.briefId, spend: Math.round(b.spend), task: b.taskName, url: b.taskUrl })),
      });
    }
    return NextResponse.json({ team: team.name, month, offset, limit, total: team.members.length, editors: out });
  }
  if (url.searchParams.get('diag')) return NextResponse.json(await diagnose(from, today));

  // ?dry=1 : fetch spend only, write nothing. Use it to check Triple Whale numbers against Ads Manager.
  if (url.searchParams.get('dry')) {
    let rows;
    try {
      rows = await fetchAdSpend(from, today);
    } catch (e) {
      console.error('dry run failed', e);
      // Also run Triple Whale's documented example query: if that works, our query is the problem.
      const exampleQuery = await probe(from, today);
      return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e), exampleQuery }, { status: 500 });
    }
    const total = rows.reduce((s, r) => s + r.spend, 0);
    const withBrief = rows.filter(r => r.briefIds.length).reduce((s, r) => s + r.spend, 0);
    return NextResponse.json({
      from, to: today, rows: rows.length, ads: new Set(rows.map(r => r.adId)).size,
      total: Math.round(total * 100) / 100, withBriefId: Math.round(withBrief * 100) / 100,
      byChannel: Object.fromEntries([...new Set(rows.map(r => r.channel ?? ''))].map(c => {
        const rs = rows.filter(r => r.channel === c);
        return [c, { ads: new Set(rs.map(r => r.adId)).size, total: Math.round(rs.reduce((s, r) => s + r.spend, 0)),
          withBriefId: Math.round(rs.filter(r => r.briefIds.length).reduce((s, r) => s + r.spend, 0)) }];
      })),
      sample: rows.slice(0, 10),
    });
  }

  if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
  const runId = await store.startSyncRun();
  let ads = 0, lookups = 0;
  try {
    // 1-2. Spend. Refetching the whole month every run gets slower each day and hits the 300s limit late in the
    // month, so each run fetches the last 3 days (Triple Whale still revises those) plus 3 older days in rotation
    // (every older day is refreshed several times a day). ?full=1 refetches everything.
    const rows: Awaited<ReturnType<typeof fetchAdSpend>> = [];
    const windows = days ? [[days[1], days[2]] as [string, string]] : syncWindows(from, today, url.searchParams.get('full') === '1');
    for (const [a, b] of windows) rows.push(...await fetchAdSpend(a, b));
    await store.upsertAdSpend(rows);
    ads = new Set(rows.map(r => r.adId)).size;

    // 3. ClickUp lookups for new / stale briefs
    const todoAll = await store.briefsNeedingLookup(from, cfg.maxLookups);
    // Internal "#103_W2" briefs are matched by task name from the task mirror (cu_tasks), not the ClickUp API
    const internal = todoAll.filter(isInternalKey);
    if (internal.length) await store.upsertBriefs(await store.resolveInternalBriefs(internal));
    const todo = todoAll.filter(k => !isInternalKey(k));
    // ClickUp paused (workspace blocked): keep the briefs queued, look nothing up
    const res = CLICKUP_PAUSED ? { lookups: 0, resolved: [], failed: [], rateLimited: false, pending: todo.length } as unknown as Awaited<ReturnType<typeof lookupBriefs>> : await lookupBriefs(todo, deadline - 20_000);
    lookups = res.lookups;
    await store.upsertBriefs(res.resolved);
    await store.markBriefsErrored(res.failed);
    await store.upsertEditors(res.resolved.flatMap(b => b.editors));

    // 4. Snapshot today's ranks per synced month
    const roster = await store.loadRoster();
    for (const m of months) {
      for (const v of VIEWS) {
        const monthAds = await store.loadMonthAds(m, viewChannels(v.id));
        const briefs = await store.loadBriefMap([...new Set(monthAds.flatMap(a => a.briefIds))]);
        const { editors } = allocate(monthAds, briefs, roster);
        await store.writeSnapshot(today, m, editors.map((e, i) => ({ key: e.key, spend: e.spend, rank: i + 1 })), snapPrefix(v.id));
      }
    }

    // 5. Log
    const pending = await store.countPendingBriefs(from);
    await store.finishSyncRun(runId, { ok: true, ads, lookups, pending, error: res.rateLimited ? 'ClickUp rate limited; will continue next run' : null });
    return NextResponse.json({
      ok: true, months, rows: rows.length, ads, lookups, resolved: res.resolved.length, failed: res.failed.length,
      lookupError: res.firstError, pending, rateLimited: res.rateLimited, ms: Date.now() - started,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('sync failed', e);
    await store.finishSyncRun(runId, { ok: false, ads, lookups, pending: 0, error: msg }).catch(() => {});
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

/** Day ranges [from, to] (inclusive) to fetch this run: the last 3 days plus a rotating slice of older days. */
function syncWindows(from: string, today: string, full: boolean): [string, string][] {
  const recentFrom = addDays(today, -2) < from ? from : addDays(today, -2);
  if (full || recentFrom === from) return [[from, today]];
  const older: string[] = [];
  for (let d = from; d < recentFrom; d = addDays(d, 1)) older.push(d);
  const SLICE = 3;
  const slices = Math.ceil(older.length / SLICE);
  const pick = Math.floor(Date.now() / (15 * 60_000)) % slices; // changes every 15 minutes
  const part = older.slice(pick * SLICE, pick * SLICE + SLICE);
  return [[part[0], part[part.length - 1]], [recentFrom, today]];
}
