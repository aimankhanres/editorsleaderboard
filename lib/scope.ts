/**
 * Cuts each screen's data down to what the signed-in person may see, on the server, before it leaves for the browser
 * (lib/access.ts says what that is). With full access (admins, managers, or sign-in off) the payload passes unchanged.
 */
import { has, type Access } from './access';
import type { LeaderboardPayload, TeamBoard, EditorRow } from './types';
import type { StrategistPayload, StrategistRow } from './strategists';
import type { CapacityMember, CapacityPayload } from './capacity';
import type { PipelinePayload } from './pipeline';
import { TEAMS_OF } from './teams';
import { PEOPLE } from './pods';

const round2 = (n: number) => Math.round(n * 100) / 100;
const full = (a: Access) => a.scope === 'all' && has(a, 'others_names') && has(a, 'needs_review') && has(a, 'company_totals') && has(a, 'row_details');

/** Teams a team lead (or an editor, through their own team) is limited to */
function scopeTeams(a: Access): Set<string> {
  const t = new Set(a.teams);
  if (a.editorKey) for (const id of TEAMS_OF.get(a.editorKey) ?? []) t.add(id);
  return t;
}

/** Someone else's row with the name hidden and the details that would identify them removed */
function anonEditor(e: EditorRow, label: string): EditorRow {
  return { ...e, name: label, avatar: null, briefs: [], winners: e.winners.map(w => ({ ...w, adName: 'Winning brief', briefId: '', taskUrl: null })), boards: undefined, guestFrom: undefined };
}

// ------------------------------------------------------------------------------------------------ Editors / Teams
export function scopeLeaderboard(p: LeaderboardPayload, a: Access): LeaderboardPayload {
  if (full(a)) return p;
  let teams: TeamBoard[] = p.teams;
  let editors = p.editors;
  if (a.scope === 'team') {
    const allowed = scopeTeams(a);
    teams = teams.filter(t => allowed.has(t.id));
    const keys = new Set(teams.flatMap(t => t.editors.map(e => e.key)));
    editors = editors.filter(e => keys.has(e.key));
  } else if (a.scope === 'own') {
    const me = a.editorKey;
    editors = editors.filter(e => e.key === me);
    teams = teams.map(t => ({ ...t, editors: t.editors.filter(e => e.key === me) }))
      .filter(t => t.editors.length)
      .map(t => ({ ...t, spend: round2(t.editors.reduce((s, e) => s + e.spend, 0)), winners: new Set(t.editors.flatMap(e => e.winners.map(w => w.adId))).size }));
  }
  if (!has(a, 'others_names')) {
    const me = a.editorKey;
    teams = teams.map(t => ({ ...t, editors: t.editors.map(e => (e.key === me ? e : anonEditor(e, `Editor ${e.rank}`))) }));
    editors = editors.map(e => (e.key === me ? e : anonEditor(e, `Editor ${e.rank}`)));
  }
  // What they can see: their teams' spend (a person's work on other teams doesn't count), or their own row
  const visible = round2(a.scope === 'own' ? editors.reduce((s, e) => s + e.spend, 0) : teams.reduce((s, t) => s + t.spend, 0));
  const totals = has(a, 'company_totals') && a.scope === 'all';
  return {
    ...p, teams, editors,
    review: has(a, 'needs_review') ? p.review : [],
    // Without company totals, "total" is just what they can see, so shares never reveal the company figure
    total: totals ? p.total : visible,
    attributed: totals ? p.attributed : visible,
    scopeSpend: totals ? p.scopeSpend : {},
  };
}

// ------------------------------------------------------------------------------------------------ Strategists
/** A strategist row belongs to someone when their key is the row's key or part of a joint row ("a+b") */
export const ownsStrategistRow = (rowKey: string, myKey: string | null) => !!myKey && rowKey.split('+').includes(myKey);

export function scopeStrategists(p: StrategistPayload, a: Access): StrategistPayload {
  if (full(a)) return p;
  let rows: StrategistRow[] = p.strategists;
  if (a.scope !== 'all') rows = rows.filter(r => ownsStrategistRow(r.key, a.strategistKey));
  // Strategists see only their side (Aiman, Dec 7 2026): internal (Internal + vibe TV pods) or agency strategists,
  // plus their own row. The side comes from their pod person, else their own row; unknown = own row only.
  if (a.role === 'strategist') {
    const side = (g: string | undefined) => (g === 'Agency' ? 'agency' : g === 'Internal' || g === 'vibe TV' ? 'internal' : null);
    const mine = side(Object.values(PEOPLE).find(x => x.key === a.strategistKey)?.group)
      ?? side(p.strategists.find(r => ownsStrategistRow(r.key, a.strategistKey))?.group);
    rows = rows.filter(r => ownsStrategistRow(r.key, a.strategistKey) || (mine != null && side(r.group) === mine));
  }
  if (!has(a, 'others_names')) {
    rows = rows.map((r, i) => (ownsStrategistRow(r.key, a.strategistKey) ? r : {
      ...r, name: `Strategist ${i + 1}`, pods: [], editors: [], topBriefs: [], topAds: [], clickupAds: [],
      winners: r.winners.map(w => ({ ...w, adName: 'Winning brief', briefId: '', taskUrl: null })),
    }));
  }
  // Rows can't be opened: drop the lists only an open row shows (counts stay)
  if (!has(a, 'row_details')) rows = rows.map(r => ({ ...r, editors: [], topBriefs: [], topAds: [], clickupAds: [] }));
  const totals = has(a, 'company_totals') && a.scope === 'all';
  if (totals) return { ...p, strategists: rows };
  const sum = (f: (r: StrategistRow) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
  const mine = sum(r => r.spend);
  return {
    ...p,
    strategists: rows.map(r => ({ ...r, share: mine ? r.spend / mine : 0 })),
    total: mine, withStrategist: mine, byPod: sum(r => r.podSpend), byClickUp: sum(r => r.clickupSpend), attributed: mine,
    noStrategist: { spend: 0, ads: 0, briefs: 0 }, unknownPods: [], briefLists: undefined,
  };
}

// ------------------------------------------------------------------------------------------------ Capacity
export function scopeCapacity(p: CapacityPayload, a: Access): CapacityPayload {
  if (full(a)) return p;
  let teams = p.teams;
  if (a.scope === 'team') {
    const allowed = scopeTeams(a);
    teams = teams.filter(t => allowed.has(t.id));
  } else if (a.scope === 'own') {
    teams = teams.map(t => ({ ...t, members: t.members.filter(m => m.key === a.editorKey) })).filter(t => t.members.length);
  }
  if (!has(a, 'others_names')) {
    teams = teams.map(t => ({ ...t, members: t.members.map((m, i) => (m.key === a.editorKey ? m : { ...m, name: `Editor ${i + 1}`, tasks: [] })) }));
  }
  // Rows can't be opened: drop each editor's finished-task list (counts stay)
  if (!has(a, 'row_details')) teams = teams.map(t => ({ ...t, members: t.members.map(m => ({ ...m, tasks: [] })) }));
  // Company cards from what they can see (each person once)
  const people = new Map<string, CapacityMember>();
  for (const t of teams) for (const m of t.members) if (m.inClickUp && !people.has(m.key)) people.set(m.key, m);
  const ppl = [...people.values()];
  const s = (f: (x: CapacityMember) => number) => ppl.reduce((acc, x) => acc + f(x), 0);
  return {
    ...p, teams,
    company: {
      editors: ppl.length, done: s(x => x.done), target: s(x => x.target), expected: s(x => x.expected), remaining: s(x => x.remaining),
      open: s(x => x.open), behind: ppl.filter(x => x.pace === 'behind').length, minutes: Math.round(s(x => x.minutes)), videos: s(x => x.videos), timed: s(x => x.timed),
    },
  };
}

// ------------------------------------------------------------------------------------------------ Briefs
export function scopePipeline(p: PipelinePayload, a: Access): PipelinePayload {
  if (a.scope === 'all') return p;
  const allowed = scopeTeams(a);
  const teams = p.teams.filter(t => allowed.has(t.id));
  const s = (f: (t: (typeof teams)[number]) => number) => teams.reduce((acc, t) => acc + f(t), 0);
  // Brief breakdown: only the allowed teams, totals re-added from them
  const bTeams = p.breakdown.teams.filter(t => allowed.has(t.id));
  const keys = ['briefs', 'newBriefs', 'iterations', 'variations', 'tof', 'mof', 'bof', 'noFunnel', 'delivered', 'queued'] as const;
  const bTotals = Object.fromEntries(keys.map(k => [k, bTeams.reduce((acc, t) => acc + t[k], 0)])) as PipelinePayload['breakdown']['totals'];
  return { ...p, teams, totals: { queue: s(t => t.queue), waiting: s(t => t.waiting), withEditor: s(t => t.withEditor), created: s(t => t.createdInPeriod), delivered: s(t => t.deliveredInPeriod) },
    breakdown: { ...p.breakdown, teams: bTeams, totals: bTotals } };
}
