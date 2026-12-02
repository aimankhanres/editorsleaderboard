import { NextResponse } from 'next/server';
import { requireScreen } from '@/lib/guard';
import { has } from '@/lib/access';
import { ownsStrategistRow, scopeStrategists } from '@/lib/scope';
import { cfg } from '@/lib/config';
import { isDate, isMonth, monthOf, todayIn } from '@/lib/dates';
import { buildStrategists } from '@/lib/strategists';
import { isView } from '@/lib/channels';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

export async function GET(req: Request) {
  const g = await requireScreen('strategists');
  if (g.res) return g.res;
  const sp = new URL(req.url).searchParams;
  const param = sp.get('month');
  const month = isMonth(param) ? param : monthOf(todayIn(cfg.timezone));
  const ch = sp.get('channel');
  const view = isView(ch) ? ch : 'meta';
  const from = sp.get('from'), to = sp.get('to');
  let range: { from: string; to: string } | null = null;
  if (from || to) {
    if (!isDate(from) || !isDate(to) || from > to) {
      return NextResponse.json({ error: 'from and to must be YYYY-MM-DD dates with from <= to' }, { status: 400 });
    }
    range = { from, to };
  }
  if (!cfg.hasDb) return NextResponse.json({ error: 'DATABASE_URL not set' }, { status: 500 });
  try {
    const adsFor = sp.get('ads');
    const briefsFor = sp.get('briefs');
    if (briefsFor && (!has(g.access, 'downloads') || (g.access.scope !== 'all' && !ownsStrategistRow(briefsFor, g.access.strategistKey))))
      return NextResponse.json({ error: "You don't have access to this download" }, { status: 403 });
    if (adsFor && (!has(g.access, 'downloads') || (g.access.scope !== 'all' && !ownsStrategistRow(adsFor, g.access.strategistKey))))
      return NextResponse.json({ error: "You don't have access to this download" }, { status: 403 });
    const data = await buildStrategists(range ? monthOf(range.to) : month, view, range, { agency: sp.get('agency') === '1' ? true : sp.get('agency') === '0' ? false : undefined, adsFor: adsFor ?? undefined, briefsFor: briefsFor ?? undefined });
    if (briefsFor) {
      // CSV of the ClickUp briefs counted for one strategist row (Briefs / Iterations / Variations), to check in ClickUp
      const row = data.strategists.find(r => r.key === briefsFor);
      const esc = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const kindLabel: Record<string, string> = { brief: 'Brief', iteration: 'Iteration', variation: 'Variation' };
      const lines = [['Counted as', 'Brief ID', 'ClickUp task', 'Created', 'List', 'Strategist(s)', 'Task link'],
        ...(data.briefRows ?? []).sort((a, b) => a.kind.localeCompare(b.kind) || a.created.localeCompare(b.created))
          .map(t => [kindLabel[t.kind] ?? t.kind, t.brief, t.name, t.created, t.list, t.strategists, t.url ?? ''])];
      const period = range ? `${range.from}_to_${range.to}` : month;
      const name = (row?.name ?? 'strategist').replace(/[^a-zA-Z0-9]+/g, '-');
      return new Response(lines.map(l => l.map(esc).join(',')).join('\n'), { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}_briefs_${period}.csv"`, 'Cache-Control': 'no-store' } });
    }
    if (adsFor) {
      // CSV of every ad credited to one strategist row, for cross-checking against Triple Whale
      const row = data.strategists.find(r => r.key === adsFor);
      const esc = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const lines = [['Ad name', 'Ad ID', 'Spend (USD)', 'Source', 'Pod', 'Brief ID', 'ClickUp task', 'Task link'],
        ...(data.ads ?? []).map(a => [a.adName, a.adId.replace(/^g:/, ''), a.spend.toFixed(2), a.via === 'pod' ? 'Pod in ad name' : a.pod != null ? `Original brief's Strategist (ad name has Pod ${a.pod})` : 'ClickUp Strategist field', a.pod ?? '', a.briefId ?? '', a.taskName ?? '', a.taskUrl ?? ''])];
      const period = range ? `${range.from}_to_${range.to}` : month;
      const name = (row?.name ?? 'strategist').replace(/[^a-zA-Z0-9]+/g, '-');
      return new Response(lines.map(l => l.map(esc).join(',')).join('\n'), { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}_ads_${period}.csv"`, 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json(scopeStrategists(data, g.access), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('strategists failed', e);
    return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 500 });
  }
}
