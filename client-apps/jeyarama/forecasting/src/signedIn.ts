// Who the signed-in person is on the live org chart (#1438), so each manager's page opens for them: their Person →
// their current Employee rows (Employee.person, as Dash's own pages match it) → today's top-of-chain jobs. Store
// Managers and category heads are matched on the page against the chain's people by the same Employee ids; nobody
// is ever matched by name (two employees share one). Read with the app's own access (baseTables.read).

import { HEAD_RESPONSIBILITIES } from './orgChart'
import { decidesSomewhere, seesChanges, type Job, type Person, type StoreTeamRole } from './shared/can'

type Row = Record<string, unknown>
interface BaseTables {
  list(table: string, args: { fields: string[]; filters?: [string, string, unknown][]; limit_start?: number; limit_page_length?: number; order_by?: string }): Promise<Row[]>
  available?(table: string, columns?: string[]): Promise<boolean>
}

/** The org chart's jobs that review the whole chain as its Chief Executive (RB Review). The Job choices hold no
 *  "Chief Executive": these are the all-store head-office jobs, the same three Dash gives every store (coverage.ts). */
export const CHIEF_EXECUTIVE_JOBS = ['Managing Director', 'Director', 'Chief Operating Officer']

/** Someone holding a Chief Executive job today: their Employee row, their name, and the job as the org chart says it. */
export interface Chief { id: string; name: string; job: string }
export interface SignedIn {
  /** The signed-in person's Person id (ctx.user; under Act as, the person acted as), so a page knows "me" by id and
   *  never by name (#1498). */
  id: string
  /** A System Manager or the Administrator: may view any manager's page as someone else (?as=<Employee id>). */
  admin: boolean
  /** Whether this instance has the org chart to find anyone on (the made-up one has not). */
  orgChart: boolean
  /** The signed-in person's current Employee rows (one person can have one per region). */
  employees: string[]
  /** Today's Chief Executive jobs: the signed-in person's own, or for an administrator everyone's. */
  chiefs: Chief[]
  /** Whether they decide sent changes (Approvals in the sidebar): a Store Manager today, or an administrator. The
   *  settled rule (27-Nov-2026): the Store Manager of the line's store decides; the server checks each decision. */
  decides: boolean
  /** The signed-in person as the rule reads them (shared/can.ts, #1467): their Employee rows and today's jobs. A
   *  page draws a button only when `can(person, action, line)` says yes; the server refuses by the same rule. */
  person: Person
  /** The same person's name(s) on the org chart, as their rows are signed. */
  names: string[]
  /** Whether they see the Changes page: a Store Manager, a head, a Chief Executive today, or an administrator. */
  changes: boolean
  /** Set on the page, never by the server (#1497, shared/viewing.ts): View as is on and only looks, so the page draws
   *  no write action (shared/seat.ts gives it nobody to draw them for). */
  lookOnly?: boolean
}

const day = (v: unknown) => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v == null ? '' : String(v))
  return m ? m[1] : null
}
/** A Job Assignment applies on `today`, its Ends On being its last day. */
const throughEnd = (r: Row, today: string) => (!day(r.starts_on) || day(r.starts_on)! <= today) && (!day(r.ends_on) || day(r.ends_on)! >= today)

async function all(base: BaseTables, table: string, fields: string[], filters: [string, string, unknown][]): Promise<Row[]> {
  const rows: Row[] = []
  for (;;) {
    const page = await base.list(table, { fields, filters, order_by: 'row_id asc', limit_start: rows.length, limit_page_length: 500 })
    rows.push(...page)
    if (page.length < 500) return rows
  }
}

export const isAdmin = (user: string, roles: string[]) => user === 'Administrator' || roles.includes('System Manager')

export async function signedIn(base: BaseTables | undefined, user: string, roles: string[], today: string): Promise<SignedIn> {
  const admin = isAdmin(user, roles)
  // an instance without the org chart (the made-up one) knows no one: an administrator still views any page
  if (!base || !(await (base.available?.('Employee', ['person', 'status']) ?? Promise.resolve(true)))) return { id: user, admin, orgChart: false, employees: [], chiefs: [], decides: admin, person: { employees: [], jobs: [] }, names: [], changes: admin }
  // one read at a time: the platform refuses a handler's base Table reads awaited together
  const mine = await all(base, 'Employee', ['row_id', 'name'], [['person', '=', user], ['status', '=', 'Current']])
  const employees = mine.map(e => String(e.row_id))
  if (!admin && !employees.length) return { id: user, admin, orgChart: true, employees, chiefs: [], decides: false, person: { employees, jobs: [] }, names: [], changes: false }
  const jobs = (await all(base, 'Job Assignment', ['employee', 'job', 'starts_on', 'ends_on'],
    [['job', 'in', CHIEF_EXECUTIVE_JOBS], ...(admin ? [] : [['employee', 'in', employees] as [string, string, unknown]])])).filter(j => throughEnd(j, today) && j.employee)
  const ids = [...new Set(jobs.map(j => String(j.employee)))]
  // a Chief Executive job held by someone who has left is not today's
  const names = new Map((ids.length ? await all(base, 'Employee', ['row_id', 'name'], [['row_id', 'in', ids], ['status', '=', 'Current']]) : [])
    .map(e => [String(e.row_id), String(e.name ?? e.row_id)]))
  const chiefs: Chief[] = []
  for (const j of jobs) {
    const id = String(j.employee)
    if (names.has(id) && !chiefs.some(c => c.id === id)) chiefs.push({ id, name: names.get(id)!, job: String(j.job) })
  }
  // the Managing Director first, then by Employee row, so the page opens on the same person every load
  chiefs.sort((a, b) => CHIEF_EXECUTIVE_JOBS.indexOf(a.job) - CHIEF_EXECUTIVE_JOBS.indexOf(b.job) || a.id.localeCompare(b.id))
  const live = employees.length ? await livePerson(base, user, today) : null
  const person: Person = { employees, jobs: live?.jobs ?? [] }
  return { id: user, admin, orgChart: true, employees, chiefs, decides: admin || decidesSomewhere(person), person, names: live?.names ?? [], changes: admin || seesChanges(person) }
}

/** One job the signed-in person holds today, as the rule reads it (shared/can.ts), with where it is in words
 *  ("LKS · Girls" for a Team Leader, the site for a Store Manager, the region(s) for a head, every store for the
 *  Chief Executive). */
export type LiveJob = Job & { area: string }
/** The signed-in person on the live org chart (#1430): their name(s) and Employee rows, from their Person, and every
 *  job they hold today. Null where the instance has no org chart (the made-up one). */
export interface LivePerson { names: string[]; employees: string[]; jobs: LiveJob[] }

/** A Merchandise Assignment applies on `today`, its Ends On being the first day it no longer applies. */
const beforeEnd = (r: Row, today: string) => (!day(r.starts_on) || day(r.starts_on)! <= today) && (!day(r.ends_on) || day(r.ends_on)! > today)

/** Every job the person holds today (#1467): under a Store Manager, the sections each covers as Dash's org chart
 *  gives them (section staff and a Team Leader their section; a Floor Manager their floor's sections; a Department
 *  Manager the sections of the departments they manage at that store); a Store Manager the store; a head by their
 *  Merchandise Assignments; the Chief Executive jobs every store. */
export async function livePerson(base: BaseTables | undefined, user: string, today: string): Promise<LivePerson | null> {
  if (!base) return null
  for (const [table, columns] of [['Employee', ['person', 'status']], ['Job Assignment', undefined]] as const)
    if (!(await (base.available?.(table, columns as string[] | undefined) ?? Promise.resolve(true)))) return null
  const mine = await all(base, 'Employee', ['row_id', 'name'], [['person', '=', user], ['status', '=', 'Current']])
  const employees = mine.map(e => String(e.row_id)), names = [...new Set(mine.map(e => String(e.name ?? '')).filter(Boolean))]
  if (!employees.length) return { names, employees, jobs: [] }
  const held = (await all(base, 'Job Assignment', ['employee', 'job', 'site', 'floor', 'section', 'starts_on', 'ends_on'], [['employee', 'in', employees]])).filter(j => throughEnd(j, today))
  // the sections a job under the Store Manager covers: open sections of the job's own store, never another's
  const open = (rows: Row[], site: unknown) => rows.filter(s => String(s.status ?? 'Active') !== 'Closed' && String(s.site) === String(site))
  const SECTION = ['row_id', 'name', 'site', 'floor', 'status']
  const departments = held.some(j => j.job === 'Department Manager') && (await (base.available?.('Department') ?? Promise.resolve(true))) && (await (base.available?.('Department Section') ?? Promise.resolve(true)))
  const jobs: LiveJob[] = []
  const team = (role: StoreTeamRole, site: unknown, sections: Row[], where: string) => {
    if (sections.length) jobs.push({ role, store: String(site), sections: sections.map(s => String(s.row_id)), area: `${String(site)} · ${where}` })
  }
  for (const j of held) {
    if ((j.job === 'Team Leader' || j.job === 'Staff') && j.section) {
      const at = open(await all(base, 'Section', SECTION, [['row_id', '=', j.section]]), j.site)
      team(j.job, j.site, at, String(at[0]?.name))
    } else if (j.job === 'Floor Manager' && j.floor) {
      const at = open(await all(base, 'Section', SECTION, [['floor', '=', j.floor]]), j.site)
      team('Floor Manager', j.site, at, at.map(s => String(s.name)).join(', '))
    } else if (j.job === 'Department Manager' && departments) {
      const managed = (await all(base, 'Department', ['row_id', 'store', 'manager', 'starts_on', 'ends_on'], [['manager', 'in', employees], ['store', '=', j.site]])).filter(d => throughEnd(d, today))
      const links = managed.length ? (await all(base, 'Department Section', ['store', 'department', 'section', 'starts_on', 'ends_on'],
        [['department', 'in', managed.map(d => String(d.row_id))], ['store', '=', j.site]])).filter(l => throughEnd(l, today)) : []
      const at = links.length ? open(await all(base, 'Section', SECTION, [['row_id', 'in', [...new Set(links.map(l => String(l.section)))]]]), j.site) : []
      team('Department Manager', j.site, at, at.map(s => String(s.name)).join(', '))
    } else if (j.job === 'Store Manager') jobs.push({ role: 'Store Manager', store: String(j.site), area: String(j.site) })
    else if (CHIEF_EXECUTIVE_JOBS.includes(String(j.job))) jobs.push({ role: 'Chief Executive', area: 'every store' })
  }
  if (await (base.available?.('Merchandise Assignment') ?? Promise.resolve(true))) {
    const heads = (await all(base, 'Merchandise Assignment', ['employee', 'responsibility', 'operating_region', 'starts_on', 'ends_on'],
      [['employee', 'in', employees], ['responsibility', 'in', Object.keys(HEAD_RESPONSIBILITIES)]])).filter(m => beforeEnd(m, today))
    for (const role of new Set(heads.map(m => HEAD_RESPONSIBILITIES[String(m.responsibility)])))
      jobs.push({ role, area: [...new Set(heads.filter(m => HEAD_RESPONSIBILITIES[String(m.responsibility)] === role).map(m => String(m.operating_region ?? '')).filter(Boolean))].join(' and ') || 'their merchandise' })
  }
  return { names, employees, jobs }
}
