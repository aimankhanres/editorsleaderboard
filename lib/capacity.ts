/**
 * Editing capacity: tasks each editor finished per day/week vs their team KPI (lib/teams.ts).
 * Source: the ClickUp task mirror (cu_tasks, filled by /api/tasks-sync). A task counts as done on its
 * "Edit Complete Date" (falling back to "Asset Delivered Date"), in CAPACITY_TIMEZONE (default Asia/Karachi, which
 * keeps one workday of the PH / PK / EU editors on one calendar day). A task with two editors counts for both.
 */
import { q } from './db';
import { addDays, todayIn } from './dates';
import { TEAMS, TEAMS_OF, boardOf, countsOnTeam, memberKey, teamForCredit, tierOf, type Tier, type TeamGroup, type TeamKpi } from './teams';
import { describeRules, perDay as kpiPerDay, ruleFor, workdaysOf } from './kpi';
import { loadRules } from './kpi-store';
import { ensureTaskTables, kvGet } from './store';

export const CAPACITY_TZ = process.env.CAPACITY_TIMEZONE ?? 'Asia/Karachi';
const HISTORY_WEEKS = 8;
const OPEN_MAX_AGE_DAYS = 45; // assigned within this many days and not finished = "open"

export type DoneTask = { name: string; url: string; day: string; isStatic: boolean };
export type Pace = 'met' | 'on' | 'behind' | 'none' | 'lead';
export type CapacityMember = {
  key: string; name: string; role: string; tier: Tier;
  /** finished in the period: videos vs statics (ClickUp "Size" Static 4x5 / "Video Format/Style" Static) */
  videos: number; statics: number; minutes: number;
  /** finished videos whose length is known (single-video Frame.io link) */
  timed: number;
  /** KPI for each day of `days` (from the Settings rules; 0 on a day off) */
  dayKpi: number[];
  /** other teams this person is also on (their edits are split by the board each task came from) */
  alsoOn: string[];
  /** counted here: in Resilia's ClickUp and on a team whose edits happen there */
  inClickUp: boolean;
  /** Not listed on this team: shown only for edits from this team's ClickUp list (no KPI here; home team's name) */
  guestFrom?: string;
  days: number[]; done: number; target: number; expected: number; remaining: number; open: number; pace: Pace;
  tasks: DoneTask[];
};
export type CapacityTeam = {
  id: string; name: string; group: TeamGroup; kpi: TeamKpi; workDays: number;
  /** the editor-level KPI in effect, in words ("2/day · 14/week") */
  kpiLabel: string;
  /** false: this team edits in another ClickUp workspace (Agency), so nothing is measured */
  measured: boolean;
  members: CapacityMember[]; done: number; target: number; expected: number; remaining: number; open: number;
  /** editors in Resilia's ClickUp with nothing in their queue right now */
  idle: number;
  /** one week of this team's capacity, and how far the open queue is above it (0 = no backlog) */
  weekCapacity: number; backlog: number;
  tracked: number; behind: number; history: { week: string; done: number; target: number }[];
  /** minutes of finished video, and how many of the finished videos have a known length */
  minutes: number; videos: number; timed: number;
};
export type CapacityPayload = {
  /** week: Monday–Sunday; range: custom from–to (week/weekEnd are then the range's first and last day) */
  mode: 'week' | 'range';
  week: string; weekEnd: string; days: string[]; today: string; timezone: string; current: boolean;
  teams: CapacityTeam[];
  company: { editors: number; done: number; target: number; expected: number; remaining: number; open: number; behind: number; minutes: number; videos: number; timed: number };
  maxDays: number;
  kpiRules: ReturnType<typeof describeRules>;
  mirror: { tasks: number; lastSync: string | null; caughtUp: boolean };
};

/** Monday of the week containing `ymd` */
export function mondayOf(ymd: string): string {
  const dow = (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0
  return addDays(ymd, -dow);
}

export const MAX_RANGE_DAYS = 92;
const dayCount = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5) + 1;
const dowOf = (ymd: string) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0

/** opts.week: any day of a week (Mon–Sun). opts.from/to: a custom range (at most MAX_RANGE_DAYS). Neither: this week. */
export async function buildCapacity(opts: { week?: string | null; from?: string | null; to?: string | null } = {}): Promise<CapacityPayload> {
  await ensureTaskTables();
  const today = todayIn(CAPACITY_TZ);
  let mode: 'week' | 'range' = 'week';
  let week: string, weekEnd: string;
  if (opts.from && opts.to) {
    mode = 'range';
    [week, weekEnd] = opts.from <= opts.to ? [opts.from, opts.to] : [opts.to, opts.from];
    if (dayCount(week, weekEnd) > MAX_RANGE_DAYS) week = addDays(weekEnd, -(MAX_RANGE_DAYS - 1));
  } else {
    week = mondayOf(opts.week ?? today);
    weekEnd = addDays(week, 6);
  }
  const days = Array.from({ length: dayCount(week, weekEnd) }, (_, i) => addDays(week, i));
  const current = week <= today && today <= weekEnd;
  const histFrom = addDays(mondayOf(weekEnd), -7 * (HISTORY_WEEKS - 1));
  const qFrom = week < histFrom ? week : histFrom;
  const ids = [...new Set(TEAMS.flatMap(t => t.members).map(m => m.id).filter((x): x is number => x != null))];

  // Finished tasks per editor, from the start of the history window to the end of this week
  type Place = { list_id: string | null; workspace: string | null; product: string | null; name: string };
  const doneRows = await q<Place & { uid: string; day: string; url: string | null; task_id: string; is_static: boolean; secs: number | null }>(
    `SELECT u::text AS uid, to_char((COALESCE(edit_done, delivered) AT TIME ZONE $1)::date, 'YYYY-MM-DD') AS day,
            name, url, task_id, list_id, workspace, product,
            (EXISTS (SELECT 1 FROM unnest(sizes) z WHERE z ILIKE 'static%') OR format ILIKE 'static%') AS is_static,
            (SELECT f.seconds FROM frame_media f WHERE f.frame_url = cu_tasks.frame_url AND f.kind = 'video')::float AS secs
       FROM cu_tasks, unnest(editor_ids) AS u
      WHERE u = ANY($2::bigint[])
        AND COALESCE(edit_done, delivered) >= ($3::date - 1)::timestamp AT TIME ZONE 'UTC'
        AND COALESCE(edit_done, delivered) <  ($4::date + 2)::timestamp AT TIME ZONE 'UTC'`,
    [CAPACITY_TZ, ids, qFrom, weekEnd],
  );
  const openRows = await q<Place & { uid: string; n: string }>(
    `SELECT u::text AS uid, list_id, workspace, product, min(name) AS name, COUNT(*) AS n
       FROM cu_tasks, unnest(editor_ids) AS u
      WHERE u = ANY($1::bigint[]) AND edit_done IS NULL AND delivered IS NULL AND closed_at IS NULL
        AND COALESCE(status_type, '') NOT IN ('closed', 'done')
        AND assigned IS NOT NULL AND assigned > now() - make_interval(days => $2::int)
      GROUP BY 1, 2, 3, 4`,
    [ids, OPEN_MAX_AGE_DAYS],
  );
  const place = (r: Place) => boardOf({ listId: r.list_id, workspace: r.workspace, product: r.product, name: r.name });
  const openBy = new Map<number, { board: string | null; n: number }[]>();
  for (const r of openRows) openBy.set(Number(r.uid), [...(openBy.get(Number(r.uid)) ?? []), { board: place(r), n: Number(r.n) }]);
  type Done = DoneTask & { board: string | null; secs: number };
  const byUser = new Map<number, Done[]>();
  for (const r of doneRows) {
    if (r.day < qFrom || r.day > weekEnd) continue;
    const list = byUser.get(Number(r.uid)) ?? [];
    list.push({ day: r.day, name: r.name, url: r.url ?? `https://app.clickup.com/t/${r.task_id}`, isStatic: !!r.is_static, board: place(r), secs: r.is_static ? 0 : Number(r.secs) || 0 });
    byUser.set(Number(r.uid), list);
  }
  const teamName = new Map(TEAMS.map(t => [t.id, t.name]));
  const everyMember = new Map<string, { id: number; name: string; role: string }>();
  for (const t of TEAMS) for (const m of t.members) if (m.id && !everyMember.has(memberKey(m))) everyMember.set(memberKey(m), { id: m.id, name: m.name, role: m.role });
  const idOf = (key: string) => everyMember.get(key)?.id ?? null;

  // KPI rules from the Settings screen (lib/kpi): each member's KPI per day by team, level and date, 0 on days off.
  // Capacity = that summed over the range; expected = the same up to today.
  const rules = await loadRules();
  const teams: CapacityTeam[] = TEAMS.map(team => {
    const workDays = workdaysOf(rules, team, weekEnd < today ? weekEnd : today);
    const measured = team.capacity !== false;
    const perDayFor = (_t: typeof team, role: string, d: string) => kpiPerDay(rules, team, role, d);
    const kpiSum = (role: string, ds: string[]) => ds.reduce((a, d) => a + kpiPerDay(rules, team, role, d), 0);
    const weekDays = (w: string) => Array.from({ length: 7 }, (_, i) => addDays(w, i));
    const members: CapacityMember[] = team.members.map(mm => {
      const m = measured ? mm : { ...mm, id: null }; // agency teams: list people, measure nothing
      const key = memberKey(mm);
      const tier = tierOf(mm.role);
      const mineAll = (m.id ? byUser.get(m.id) ?? [] : []).filter(t => countsOnTeam(key, team.id, t.board));
      const mine = mineAll.filter(t => t.day >= week && t.day <= weekEnd).sort((a, b) => b.day.localeCompare(a.day));
      const counts = days.map(d => mine.filter(t => t.day === d).length);
      const done = mine.length;
      const target = m.id ? Math.round(kpiSum(mm.role, days)) : 0;
      const expected = m.id ? Math.round(kpiSum(mm.role, days.filter(d => d <= today))) : 0;
      const slack = perDayFor(team, mm.role, today) || 1;
      const pace: Pace = !m.id ? 'none' : tier === 'lead' && !target ? 'lead' : done >= target ? 'met' : done >= expected - slack ? 'on' : 'behind';
      const openN = m.id ? (openBy.get(m.id) ?? []).filter(o => countsOnTeam(key, team.id, o.board)).reduce((a, o) => a + o.n, 0) : 0;
      return {
        key, name: m.name, role: m.role, tier, inClickUp: m.id != null, days: counts, done, target, expected,
        dayKpi: days.map(d => Math.round(perDayFor(team, mm.role, d) * 100) / 100),
        remaining: Math.max(0, target - done), open: openN, pace, tasks: mine.map(({ board: _b, secs: _s, ...t }) => t),
        minutes: Math.round(mine.reduce((a, t) => a + t.secs, 0) / 6) / 10,
        videos: mine.filter(t => !t.isStatic).length, statics: mine.filter(t => t.isStatic).length,
        timed: mine.filter(t => !t.isStatic && t.secs > 0).length,
        alsoOn: [...new Set(TEAMS.filter(t => t.id !== team.id && t.members.some(x => memberKey(x) === key)).map(t => teamName.get(t.id) ?? t.id))],
      };
    });
    // Guests: people listed on another internal team who finished tasks from this team's ClickUp list (no KPI here)
    const listed = new Set(team.members.map(m => memberKey(m)));
    if (measured) for (const [key, g] of everyMember) {
      if (listed.has(key)) continue;
      const mine = (byUser.get(g.id) ?? []).filter(t => t.day >= week && t.day <= weekEnd && teamForCredit(key, t.board) === team.id)
        .sort((a, b) => b.day.localeCompare(a.day));
      const openN = (openBy.get(g.id) ?? []).filter(o => teamForCredit(key, o.board) === team.id).reduce((a, o) => a + o.n, 0);
      if (!mine.length && !openN) continue;
      const home = teamName.get(TEAMS_OF.get(key)?.[0] ?? '') ?? '';
      members.push({
        key, name: g.name, role: g.role, tier: tierOf(g.role), inClickUp: true, guestFrom: home,
        days: days.map(d => mine.filter(t => t.day === d).length), done: mine.length, target: 0, expected: 0,
        dayKpi: days.map(() => 0), remaining: 0, open: openN, pace: 'none', tasks: mine.map(({ board: _b, secs: _s, ...t }) => t),
        minutes: Math.round(mine.reduce((a, t) => a + t.secs, 0) / 6) / 10,
        videos: mine.filter(t => !t.isStatic).length, statics: mine.filter(t => t.isStatic).length, alsoOn: [],
        timed: mine.filter(t => !t.isStatic && t.secs > 0).length,
      });
    }
    const tracked = members.filter(x => x.inClickUp && !x.guestFrom);
    const counted = members.filter(x => x.inClickUp);
    const history = Array.from({ length: HISTORY_WEEKS }, (_, i) => addDays(histFrom, 7 * i)).map(w => ({
      week: w,
      done: counted.reduce((s, x) => {
        const id = measured ? idOf(x.key) : null;
        return s + (id ? (byUser.get(id) ?? []).filter(t => t.day >= w && t.day <= addDays(w, 6) && countsOnTeam(x.key, team.id, t.board)).length : 0);
      }, 0),
      target: Math.round(tracked.reduce((s, x) => s + kpiSum(x.role, weekDays(w)), 0)),
    }));
    const sum = (f: (x: CapacityMember) => number) => counted.reduce((s, x) => s + f(x), 0);
    const weekCapacity = Math.round(tracked.reduce((s, x) => s + kpiSum(x.role, weekDays(mondayOf(today))), 0));
    return {
      id: team.id, name: team.name, group: team.group, kpi: team.kpi, workDays, measured, members,
      kpiLabel: (r => (r ? `${Math.round((r.perWeek / r.workdays) * 100) / 100}/day · ${r.perWeek}/week` : 'no KPI'))(ruleFor(rules, team, 'Editor', weekEnd < today ? weekEnd : today)),
      done: sum(x => x.done), target: sum(x => x.target), expected: sum(x => x.expected), remaining: sum(x => x.remaining),
      open: sum(x => x.open), idle: tracked.filter(x => x.open === 0 && !(x.tier === 'lead' && x.target === 0)).length,
      minutes: Math.round(sum(x => x.minutes)), videos: sum(x => x.videos), timed: sum(x => x.timed),
      weekCapacity, backlog: Math.max(0, sum(x => x.open) - weekCapacity), tracked: tracked.length,
      behind: tracked.filter(x => x.pace === 'behind').length, history,
    };
  });

  // Company: each person once (people on two teams have one capacity: the larger of their KPIs)
  // Company: each person once. Their edits are split across their teams (by board), so add those up; capacity is
  // the larger of their teams' KPIs.
  const people = new Map<string, CapacityMember>();
  for (const t of teams) for (const m of t.members) {
    if (!m.inClickUp) continue;
    const prev = people.get(m.key);
    if (!prev) { people.set(m.key, { ...m }); continue; }
    const target = Math.max(prev.target, m.target), expected = Math.max(prev.expected, m.expected), done = prev.done + m.done;
    const pace: Pace = m.tier === 'lead' && !target ? 'lead' : done >= target ? 'met' : done >= expected - 1 ? 'on' : 'behind';
    people.set(m.key, { ...prev, done, target, expected, remaining: Math.max(0, target - done), open: prev.open + m.open, pace,
      videos: prev.videos + m.videos, statics: prev.statics + m.statics, minutes: prev.minutes + m.minutes, timed: prev.timed + m.timed });
  }
  const ppl = [...people.values()];
  const s = (f: (x: CapacityMember) => number) => ppl.reduce((a, x) => a + f(x), 0);
  const mirrorState = await kvGet<{ since: number; page: number }>('tasks_sync');
  const stats = await q<{ n: string }>(`SELECT COUNT(*) n FROM cu_tasks`);
  return {
    mode, week, weekEnd, days, today, timezone: CAPACITY_TZ, current, teams, maxDays: MAX_RANGE_DAYS, kpiRules: describeRules(rules),
    company: {
      editors: ppl.length, done: s(x => x.done), target: s(x => x.target), expected: s(x => x.expected),
      remaining: s(x => x.remaining), open: s(x => x.open), behind: ppl.filter(x => x.pace === 'behind').length,
      minutes: Math.round(s(x => x.minutes)), videos: s(x => x.videos), timed: s(x => x.timed),
    },
    mirror: {
      tasks: Number(stats[0].n),
      lastSync: mirrorState?.since ? new Date(mirrorState.since).toISOString() : null,
      caughtUp: !!mirrorState && mirrorState.page === 0 && mirrorState.since > 0,
    },
  };
}
