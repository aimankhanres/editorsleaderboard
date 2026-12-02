/**
 * Briefs & pipeline: how many briefs each team has, by ClickUp status, against what its editors can finish in a week.
 * Source: the task mirror (cu_tasks): every task in Resilia's live pipeline lists, plus the agency workspace.
 * A brief is "in queue" until its final asset is delivered: no Asset Delivered Date and not closed / done in ClickUp.
 * Team = the board the task lives on (lib/teams boardOf); agency tasks go to <product> Agency.
 */
import { q } from './db';
import { addDays, todayIn } from './dates';
import { PIPELINE_LISTS } from './clickup';
import { TEAMS, boardOf } from './teams';
import { CAPACITY_TZ, buildCapacity, mondayOf } from './capacity';
import { briefTasks, ensureTaskTables, kvGet } from './store';
import { cfg } from './config';
import { joint, makeFromClickUp, peopleOf } from './strategists';

export type PipelineTeam = {
  id: string; name: string; group: string;
  queue: number; waiting: number; withEditor: number;
  /** open briefs by ClickUp status, biggest first */
  statuses: { status: string; n: number }[];
  createdInPeriod: number; deliveredInPeriod: number;
  /** finished-edit capacity of the team for one week (null = can't be measured, e.g. agency) */
  weekCapacity: number | null; weeksQueued: number | null;
  oldestDays: number | null; stale: number;
  /** the queue split by ClickUp Strategist (joint row for two), each with its statuses: where each strategist's briefs are now */
  byStrategist: { key: string; name: string; queue: number; statuses: { status: string; n: number }[] }[];
};
export type PipelinePayload = {
  from: string; to: string; today: string; teams: PipelineTeam[];
  totals: { queue: number; waiting: number; withEditor: number; created: number; delivered: number };
  statusOrder: string[];
  mirror: { pipelineSynced: boolean; agencySynced: boolean };
  /** Briefs created in the dates, by team (the board the task is on) and strategist (ClickUp Strategist field) */
  breakdown: BriefBreakdown;
};

export type BriefCounts = {
  briefs: number; newBriefs: number; iterations: number; variations: number;
  tof: number; mof: number; bof: number; noFunnel: number;
  /** of these briefs: delivered so far / still in the queue now */
  delivered: number; queued: number;
};
export type BriefStrategist = BriefCounts & { key: string; name: string };
export type BriefTeam = BriefCounts & { id: string; name: string; group: string; strategists: BriefStrategist[] };
export type BriefBreakdown = { from: string; to: string; weeks: number; teams: BriefTeam[]; totals: BriefCounts };

const zero = (): BriefCounts => ({ briefs: 0, newBriefs: 0, iterations: 0, variations: 0, tof: 0, mof: 0, bof: 0, noFunnel: 0, delivered: 0, queued: 0 });
/** New brief vs iteration / variation, by the ClickUp list name (same rule as the Strategists screen) */
const kindOf = (list: string | null) => (/iteration/i.test(list ?? '') ? 'iterations' : /variation|variant|resiz/i.test(list ?? '') ? 'variations' : 'newBriefs');
export const NO_STRATEGIST = 'none';
export const OTHER_LISTS = 'other';

/**
 * Briefs created from `from` to `to`: one per brief (resizes and Cross Launch copies left out, like the Strategists
 * screen). Team = the board of the ClickUp list the brief is in (agency: <product> Agency), else "Other lists".
 * A brief with two strategists counts once, on their joint row ("A / B"); none = "No strategist".
 */
export async function buildBriefBreakdown(from: string, to: string): Promise<BriefBreakdown> {
  const [tasks, usersKv] = await Promise.all([
    briefTasks(from, to, cfg.timezone),
    kvGet<{ users: { id: number; name: string; hash: string | null }[] }>('cu_users'),
  ]);
  const fromClickUp = makeFromClickUp(usersKv);
  const teams = new Map<string, BriefTeam>();
  const totals = zero();
  const bump = (c: BriefCounts, t: (typeof tasks)[number]) => {
    c.briefs++; c[kindOf(t.list_name)]++;
    const f = t.funnel === 'TOF' ? 'tof' : t.funnel === 'MOF' ? 'mof' : t.funnel === 'BOF' ? 'bof' : 'noFunnel';
    c[f]++;
    if (t.delivered) c.delivered++;
    if (t.queued) c.queued++;
  };
  for (const t of tasks) {
    const board = boardOf({ listId: t.list_id, workspace: t.workspace, product: t.product, name: t.name }) ?? OTHER_LISTS;
    let team = teams.get(board);
    if (!team) {
      const def = TEAMS.find(x => x.id === board);
      team = { id: board, name: def?.name ?? 'Other lists', group: def?.group ?? 'Other', strategists: [], ...zero() };
      teams.set(board, team);
    }
    const people = peopleOf(fromClickUp, t.strategists);
    const who = people.length ? joint(people) : { key: NO_STRATEGIST, name: 'No strategist' };
    let row = team.strategists.find(r => r.key === who.key);
    if (!row) { row = { key: who.key, name: who.name, ...zero() }; team.strategists.push(row); }
    bump(row, t); bump(team, t); bump(totals, t);
  }
  const order = (id: string) => { const i = TEAMS.findIndex(x => x.id === id); return i < 0 ? 999 : i; };
  const out = [...teams.values()]
    .map(t => ({ ...t, strategists: t.strategists.sort((a, b) => Number(a.key === NO_STRATEGIST) - Number(b.key === NO_STRATEGIST) || b.briefs - a.briefs || a.name.localeCompare(b.name)) }))
    .sort((a, b) => order(a.id) - order(b.id));
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1;
  return { from, to, weeks: Math.round((days / 7) * 10) / 10, teams: out, totals };
}

const STALE_DAYS = 60;
/** Statuses that are never in the queue: ideas, not briefs in production ("Shelved Ideas", "High Intent Ideas"), and
 * "Final Asset Delivered" even when the Asset Delivered Date wasn't filled in */
const NOT_BRIEFS = '(shelved|ideas?|delivered)\\y'; // Postgres: \y = word boundary

export async function buildPipeline(opts: { from?: string | null; to?: string | null } = {}): Promise<PipelinePayload> {
  await ensureTaskTables();
  const today = todayIn(CAPACITY_TZ);
  const to = opts.to ?? today;
  const from = opts.from ?? `${today.slice(0, 7)}-01`;
  const rows = await q<{
    list_id: string | null; workspace: string; product: string | null; name: string; status: string | null;
    open: boolean; has_editor: boolean; created: boolean; delivered_in: boolean; age_days: number | null; n: number;
  }>(
    `SELECT list_id, workspace, product, min(name) AS name, lower(status) AS status,
            (delivered IS NULL AND closed_at IS NULL AND COALESCE(status_type, '') NOT IN ('closed', 'done') AND COALESCE(status, '') !~* $5) AS open,
            jsonb_array_length(editors) > 0 AS has_editor,
            (created_at AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date AS created,
            COALESCE((delivered AT TIME ZONE $1)::date BETWEEN $2::date AND $3::date, false) AS delivered_in,
            max(EXTRACT(day FROM now() - created_at))::int AS age_days,
            COUNT(*)::int AS n
       FROM cu_tasks
      WHERE (workspace = 'resilia' AND list_id = ANY($4::text[])) OR workspace = 'agency'
      GROUP BY 1, 2, 3, 5, 6, 7, 8, 9`,
    [CAPACITY_TZ, from, to, PIPELINE_LISTS, NOT_BRIEFS],
  );
  const stale = await q<{ list_id: string | null; workspace: string; product: string | null; name: string; n: number }>(
    `SELECT list_id, workspace, product, min(name) AS name, COUNT(*)::int AS n FROM cu_tasks
      WHERE ((workspace = 'resilia' AND list_id = ANY($1::text[])) OR workspace = 'agency')
        AND delivered IS NULL AND closed_at IS NULL AND COALESCE(status_type, '') NOT IN ('closed', 'done')
        AND COALESCE(status, '') !~* $3 AND created_at < now() - make_interval(days => $2::int)
      GROUP BY 1, 2, 3`, [PIPELINE_LISTS, STALE_DAYS, NOT_BRIEFS]);

  const cap = await buildCapacity({ week: mondayOf(today) });
  const capBy = new Map(cap.teams.map(t => [t.id, t]));
  const acc = new Map<string, PipelineTeam>();
  const get = (id: string) => {
    let t = acc.get(id);
    if (!t) {
      const team = TEAMS.find(x => x.id === id);
      const c = capBy.get(id);
      const wc = c && c.measured && c.tracked > 0 ? c.weekCapacity : null;
      t = { id, name: team?.name ?? id, group: team?.group ?? '', queue: 0, waiting: 0, withEditor: 0, statuses: [], createdInPeriod: 0,
        deliveredInPeriod: 0, weekCapacity: wc, weeksQueued: null, oldestDays: null, stale: 0, byStrategist: [] };
      acc.set(id, t);
    }
    return t;
  };
  const statusTotals = new Map<string, number>();
  for (const r of rows) {
    const board = boardOf({ listId: r.list_id, workspace: r.workspace, product: r.product, name: r.name });
    if (!board) continue;
    const t = get(board);
    if (r.created) t.createdInPeriod += r.n;
    if (r.delivered_in) t.deliveredInPeriod += r.n;
    if (!r.open) continue;
    t.queue += r.n;
    if (r.has_editor) t.withEditor += r.n; else t.waiting += r.n;
    const st = r.status ?? 'no status';
    const e = t.statuses.find(x => x.status === st);
    if (e) e.n += r.n; else t.statuses.push({ status: st, n: r.n });
    statusTotals.set(st, (statusTotals.get(st) ?? 0) + r.n);
    t.oldestDays = Math.max(t.oldestDays ?? 0, r.age_days ?? 0);
  }
  for (const r of stale) {
    const board = boardOf({ listId: r.list_id, workspace: r.workspace, product: r.product, name: r.name });
    if (board) get(board).stale += r.n;
  }
  // Queue by strategist and status (same open-queue rule and tasks as above, so each team's rows add up to its queue)
  const qs = await q<{ list_id: string | null; workspace: string; product: string | null; name: string; status: string | null;
    strategists: { id: number; name: string }[]; n: number }>(
    `SELECT list_id, workspace, product, min(name) AS name, lower(status) AS status, strategists, COUNT(*)::int AS n FROM cu_tasks
      WHERE ((workspace = 'resilia' AND list_id = ANY($1::text[])) OR workspace = 'agency')
        AND delivered IS NULL AND closed_at IS NULL AND COALESCE(status_type, '') NOT IN ('closed', 'done') AND COALESCE(status, '') !~* $2
      GROUP BY 1, 2, 3, 5, 6`, [PIPELINE_LISTS, NOT_BRIEFS]);
  const usersKv = await kvGet<{ users: { id: number; name: string; hash: string | null }[] }>('cu_users');
  const fromClickUp = makeFromClickUp(usersKv);
  for (const r of qs) {
    const board = boardOf({ listId: r.list_id, workspace: r.workspace, product: r.product, name: r.name });
    if (!board) continue;
    const t = get(board);
    const people = peopleOf(fromClickUp, r.strategists);
    const who = people.length ? joint(people) : { key: NO_STRATEGIST, name: 'No strategist' };
    let row = t.byStrategist.find(x => x.key === who.key);
    if (!row) { row = { key: who.key, name: who.name, queue: 0, statuses: [] }; t.byStrategist.push(row); }
    row.queue += r.n;
    const st = r.status ?? 'no status';
    const e = row.statuses.find(x => x.status === st);
    if (e) e.n += r.n; else row.statuses.push({ status: st, n: r.n });
  }
  for (const t of acc.values()) t.byStrategist.sort((a, b) => Number(a.key === NO_STRATEGIST) - Number(b.key === NO_STRATEGIST) || b.queue - a.queue || a.name.localeCompare(b.name));
  // Every team with a board appears, even with nothing queued
  for (const team of TEAMS) get(team.id);
  const teams = [...acc.values()].map(t => ({
    ...t, statuses: t.statuses.sort((a, b) => b.n - a.n),
    weeksQueued: t.weekCapacity ? Math.round((t.queue / t.weekCapacity) * 10) / 10 : null,
  })).sort((a, b) => TEAMS.findIndex(x => x.id === a.id) - TEAMS.findIndex(x => x.id === b.id));
  const sum = (f: (t: PipelineTeam) => number) => teams.reduce((a, t) => a + f(t), 0);
  const breakdown = await buildBriefBreakdown(from, to);
  const kv = await q<{ key: string; since: string | null }>(`SELECT key, value->>'since' AS since FROM kv WHERE key IN ('tasks_sync_pipeline', 'tasks_sync_agency')`);
  const synced = (k: string) => Number(kv.find(x => x.key === k)?.since ?? 0) > 0;
  return {
    from, to: addDays(to, 0), today, teams,
    totals: { queue: sum(t => t.queue), waiting: sum(t => t.waiting), withEditor: sum(t => t.withEditor), created: sum(t => t.createdInPeriod), delivered: sum(t => t.deliveredInPeriod) },
    statusOrder: [...statusTotals].sort((a, b) => b[1] - a[1]).map(([s]) => s),
    mirror: { pipelineSynced: synced('tasks_sync_pipeline'), agencySynced: synced('tasks_sync_agency') },
    breakdown,
  };
}
