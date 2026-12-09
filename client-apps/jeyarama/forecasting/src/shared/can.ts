// Who may do what on a line of the Run (#1467; the owner's rules, 29-Nov-2026). One rule, read by the pages (a
// button is drawn only when it says yes) and by the server (which refuses by it):
//   - anyone under a store's Store Manager (section staff, Team Leader, Floor Manager, Department Manager) changes
//     the lines of their own sections; the change waits for that store's Store Manager;
//   - a Store Manager changes their own store's lines; a category, subdivision, division or merchandising head the subcategories
//     that are theirs today; RB (a Chief Executive job) every line. Their changes are final at once;
//   - only the line's store's Store Manager approves a waiting change or sends it back;
//   - whoever may change a line may ask about it;
//   - a day is explained by the store's own people (its team and its Store Manager), never from above.
// No React, no fetching, no org chart reads: the caller says who the person is and where the line sits.

import { TOTAL_LEVELS, type TotalLevel } from './totals'

export type Action = 'change' | 'approve' | 'send_back' | 'ask' | 'explain_day'
export const ACTIONS: Action[] = ['change', 'approve', 'send_back', 'ask', 'explain_day']

/** The jobs under a store's Store Manager: each covers some of the store's sections. */
export const STORE_TEAM_ROLES = ['Staff', 'Team Leader', 'Floor Manager', 'Department Manager'] as const
/** The merchandise heads: whose a subcategory is comes from the line (its most specific Merchandise Assignment). */
export const HEAD_ROLES = ['Category Head', 'Subdivision Head', 'Division Head', 'Merchandising Head'] as const
export type StoreTeamRole = typeof STORE_TEAM_ROLES[number]
export type HeadRole = typeof HEAD_ROLES[number]
export type Role = StoreTeamRole | 'Store Manager' | HeadRole | 'Chief Executive'
export const ROLES: Role[] = [...STORE_TEAM_ROLES, 'Store Manager', ...HEAD_ROLES, 'Chief Executive']

/** One job a person holds today. `store` is the site code; `sections` the Section rows the job covers there. */
export type Job =
  | { role: StoreTeamRole; store: string; sections: string[] }
  | { role: 'Store Manager'; store: string }
  | { role: HeadRole }
  | { role: 'Chief Executive' }
/** Someone on the org chart today: their Employee rows (people are never matched by name) and their jobs. */
export interface Person { employees: string[]; jobs: Job[] }
/** Where a line sits today: its store (site code), its Section row (null: placed in none, or a line merged from
 *  several codes) and the Employee row of the head whose subcategory it is (null: nobody's). */
export interface LineAt { store: string; section: string | null; head: string | null; headRole?: HeadRole }
/** The page a button would be drawn on. A section's page is its store's own: only the store's people act there, and
 *  a head or RB, who act from their own review, look. */
export type Page = 'section'

const isTeam = (j: Job): j is Extract<Job, { sections: string[] }> => (STORE_TEAM_ROLES as readonly string[]).includes(j.role)
const isHead = (role: string): role is HeadRole => (HEAD_ROLES as readonly string[]).includes(role)

/** The roles in which the person covers the line, the most senior first. */
export function rolesOn(person: Person, line: LineAt): Role[] {
  const out: Role[] = []
  if (person.jobs.some(j => j.role === 'Chief Executive')) out.push('Chief Executive')
  if (line.head && person.employees.includes(line.head)) out.push(line.headRole ?? 'Category Head')
  if (person.jobs.some(j => j.role === 'Store Manager' && j.store === line.store)) out.push('Store Manager')
  for (const role of [...STORE_TEAM_ROLES].reverse())
    if (person.jobs.some(j => j.role === role && isTeam(j) && j.store === line.store && line.section != null && j.sections.includes(line.section))) out.push(role)
  return out
}

const STORE_SIDE = (role: Role) => role === 'Store Manager' || (STORE_TEAM_ROLES as readonly string[]).includes(role)
/** The roles that may do each action on a line they cover. */
const MAY: Record<Action, (role: Role) => boolean> = {
  change: () => true,
  ask: () => true,
  approve: role => role === 'Store Manager',
  send_back: role => role === 'Store Manager',
  explain_day: STORE_SIDE,
}

/** Whether someone acting in this role may do this at all (on a line the role covers). */
export const roleMay = (role: string, action: Action, page?: Page): role is Role => (ROLES as string[]).includes(role) && MAY[action](role as Role) && (page !== 'section' || STORE_SIDE(role as Role))

/** The role in which the person does this on the line (the most senior that may), or null when they may not. */
export function roleFor(person: Person, action: Action, line: LineAt, page?: Page): Role | null {
  return rolesOn(person, line).find(role => MAY[action](role) && (page !== 'section' || STORE_SIDE(role))) ?? null
}

/** Whether the person may do this on the line. */
export const can = (person: Person | null | undefined, action: Action, line: LineAt, page?: Page): boolean => !!person && roleFor(person, action, line, page) !== null

/** Whether a change made in this role waits for the Store Manager. */
export const waitsForApproval = (role: string): boolean => (STORE_TEAM_ROLES as readonly string[]).includes(role)
/** What becomes of the person's change on the line: final at once, sent to the Store Manager, or not theirs to make. */
export function changeGoes(person: Person | null | undefined, line: LineAt, page?: Page): 'final' | 'waits' | null {
  const role = person ? roleFor(person, 'change', line, page) : null
  return role === null ? null : waitsForApproval(role) ? 'waits' : 'final'
}

/** Whether the person sees the Changes page: the people whose changes are final, who see each other's. */
export const seesChanges = (person: Person | null | undefined): boolean => !!person?.jobs.some(j => j.role === 'Store Manager' || j.role === 'Chief Executive' || isHead(j.role))
/** Whether the person decides waiting changes somewhere (Approvals in the sidebar). */
export const decidesSomewhere = (person: Person | null | undefined): boolean => !!person?.jobs.some(j => j.role === 'Store Manager')

// ---- #1509: changing a total (a store, floor, section or category), spread to its subcategories ------------------
/** The levels each role changes a total at (agreed 02-Dec-2026): a Store Manager their store and its floors and
 *  sections; a category head their category; RB anything. The store's team (RB, 09-Dec-2026) My Section's drill
 *  levels, LOB (Division), Main Category (Subdivision) and Category: only where every line under it is in their own
 *  sections (rolesOn), and like each of their line changes it waits for the Store Manager. */
export function totalLevelsOf(role: Role): readonly TotalLevel[] {
  if (role === 'Chief Executive') return TOTAL_LEVELS
  if (role === 'Store Manager') return ['Store', 'Floor', 'Section']
  if (isHead(role)) return ['Category']
  if ((STORE_TEAM_ROLES as readonly string[]).includes(role)) return ['Division', 'Subdivision', 'Category']
  return []
}
/** The role in which the person changes a total at this level on one of its lines, or null. The server checks each
 *  line of a total change by this. */
export const roleForTotal = (person: Person | null | undefined, level: TotalLevel, line: LineAt): Role | null =>
  (person ? rolesOn(person, line).find(role => totalLevelsOf(role).includes(level)) ?? null : null)
/** Whether the person may change this total: every line under it is one they change it on. */
export const mayChangeTotal = (person: Person | null | undefined, level: TotalLevel, lines: LineAt[]): boolean =>
  lines.length > 0 && lines.every(l => roleForTotal(person, level, l) !== null)
