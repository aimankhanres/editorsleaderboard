/**
 * Who can see what (Aiman, Dec 2026). Pure definitions, safe to import in the browser too.
 *
 * Every signed-in person has a role. A role gives default screens, default components and a data scope; an admin can
 * change any of those per person (`overrides`). The server enforces all of it in the API routes (lib/guard.ts); the UI
 * only hides what the API would refuse anyway.
 */

export const SCREENS = [
  { key: 'editors', label: 'Editors', path: '/' },
  { key: 'strategists', label: 'Strategists', path: '/strategists' },
  { key: 'teams', label: 'Teams', path: '/teams' },
  { key: 'capacity', label: 'Editor capacity', path: '/capacity' },
  { key: 'briefs', label: 'Briefs and pipeline', path: '/briefs' },
  { key: 'bonus', label: 'Bonus', path: '/bonus' },
  { key: 'settings', label: 'KPI rules', path: '/settings' },
  { key: 'users', label: 'Users and access', path: '/users' },
] as const;
export type ScreenKey = (typeof SCREENS)[number]['key'];

export const COMPONENTS = [
  { key: 'needs_review', label: 'Needs review list', hint: 'Ads and tasks that could not be credited, and missing editors' },
  { key: 'downloads', label: 'CSV downloads', hint: 'Download buttons for ads, tasks and editors' },
  { key: 'others_names', label: "Other people's names", hint: 'Off: everyone else shows as "Editor 4" / "Strategist 2"' },
  { key: 'company_totals', label: 'Company totals', hint: 'Total ad spend and the summary cards for everyone' },
  { key: 'row_details', label: 'Open rows (details)', hint: 'Click a row to see its briefs, ads, winners and tasks. Off: rows stay closed (Aiman, Dec 2026: admins only by default)' },
] as const;
export type ComponentKey = (typeof COMPONENTS)[number]['key'];

/** What data rows someone sees: everything, their own team(s), or only their own row */
export type Scope = 'all' | 'team' | 'own';

export const ROLES = [
  { key: 'admin', label: 'Admin', hint: 'Everything, including Bonus, KPI rules and Users and access' },
  { key: 'manager', label: 'Manager', hint: 'Strategists, Capacity and Briefs for everyone' },
  { key: 'team_lead', label: 'Team lead', hint: 'Capacity and Briefs for their own team(s)' },
  { key: 'strategist', label: 'Strategist', hint: 'Strategists screen only: internal strategists see internal strategists, agency strategists see agency strategists, with names' },
  { key: 'editor', label: 'Editor', hint: 'Capacity, only their own row' },
] as const;
export type Role = (typeof ROLES)[number]['key'];

/** Screens only admins ever see, whatever a person's overrides say (Aiman, Dec 7 2026) */
export const ADMIN_ONLY: ScreenKey[] = ['editors', 'teams', 'users', 'bonus', 'settings'];

type Defaults = { screens: ScreenKey[]; components: ComponentKey[]; scope: Scope };
export const ROLE_DEFAULTS: Record<Role, Defaults> = {
  admin: { screens: SCREENS.map(s => s.key), components: COMPONENTS.map(c => c.key), scope: 'all' },
  manager: { screens: ['strategists', 'capacity', 'briefs'], components: ['needs_review', 'downloads', 'others_names', 'company_totals'], scope: 'all' },
  team_lead: { screens: ['capacity', 'briefs'], components: ['others_names'], scope: 'team' },
  // Strategists see every strategist on their side (internal or agency) with real names (Aiman, Dec 7 2026; lib/scope.ts)
  strategist: { screens: ['strategists'], components: ['downloads', 'others_names'], scope: 'all' },
  editor: { screens: ['capacity'], components: [], scope: 'own' },
};

/** Per-person changes on top of the role: true/false per screen or component, and an optional scope */
export type Overrides = { screens?: Partial<Record<ScreenKey, boolean>>; components?: Partial<Record<ComponentKey, boolean>>; scope?: Scope };

export type AppUser = {
  email: string; name: string | null; role: Role; status: 'invited' | 'active' | 'disabled';
  /** team ids from lib/teams.ts (team leads) */
  teams: string[];
  /** strategist row key on the Strategists screen (p:lucas-correia, or u:<ClickUp id> for ClickUp-only people) */
  strategistKey: string | null;
  /** editor key on the Editors / Capacity screens (u:<ClickUp id>) */
  editorKey: string | null;
  overrides: Overrides;
  invitedBy: string | null; createdAt: string | null; lastLoginAt: string | null;
};

/** What the signed-in person may see, after applying role defaults and their overrides */
export type Access = {
  /** false when sign-in isn't configured yet: everything stays open as before */
  enabled: boolean;
  email: string | null; name: string | null; role: Role;
  screens: ScreenKey[]; components: ComponentKey[]; scope: Scope;
  teams: string[]; strategistKey: string | null; editorKey: string | null;
};

export function effectiveAccess(u: Pick<AppUser, 'email' | 'name' | 'role' | 'teams' | 'strategistKey' | 'editorKey' | 'overrides'>): Access {
  const d = ROLE_DEFAULTS[u.role] ?? ROLE_DEFAULTS.editor;
  const o = u.overrides ?? {};
  const screens = SCREENS.map(s => s.key).filter(k => o.screens?.[k] ?? d.screens.includes(k));
  const components = COMPONENTS.map(c => c.key).filter(k => o.components?.[k] ?? d.components.includes(k));
  // Editors, Teams, Users and access, Bonus and KPI rules are for admins only, whatever the overrides say
  const safeScreens = u.role === 'admin' ? screens : screens.filter(k => !ADMIN_ONLY.includes(k));
  return {
    enabled: true, email: u.email, name: u.name, role: u.role,
    screens: safeScreens, components, scope: u.role === 'admin' ? 'all' : (o.scope ?? d.scope),
    teams: u.teams ?? [], strategistKey: u.strategistKey, editorKey: u.editorKey,
  };
}

/** Access when sign-in is switched off (no Google keys yet): everything, as the dashboard worked before */
export const OPEN_ACCESS: Access = {
  enabled: false, email: null, name: null, role: 'admin',
  screens: SCREENS.map(s => s.key).filter(k => k !== 'users'), components: COMPONENTS.map(c => c.key), scope: 'all',
  teams: [], strategistKey: null, editorKey: null,
};

export const canSee = (a: Access, s: ScreenKey) => a.screens.includes(s);
export const has = (a: Access, c: ComponentKey) => a.components.includes(c);
export const screenOfPath = (path: string): ScreenKey | null => {
  const hit = [...SCREENS].sort((x, y) => y.path.length - x.path.length).find(s => (s.path === '/' ? path === '/' : path === s.path || path.startsWith(`${s.path}/`)));
  return hit?.key ?? null;
};
