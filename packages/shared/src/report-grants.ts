// #1555: who a report was given to (embedded reports, the grants slice). A grant gives one report, or
// one bundle of reports, to one receiver: a person, a platform role, or a group the app answers for
// (a job, a business role, a team: the platform does not know what they are, only that the app says
// who is in them). Access only ever adds up, and no grant means no report. A grant that isn't
// exactly one thing given to one receiver gives nothing, so a bad row can never widen access.
// This file imports nothing.

/** Whom a grant names. A group is named with its kind (`of`), the app's own word for it. */
export type GrantReceiver = { readonly kind: 'person'; readonly name: string } | { readonly kind: 'role'; readonly name: string }
  | { readonly kind: 'group'; readonly of: string; readonly name: string }

export interface ReportGrant {
  readonly report: string | null
  readonly bundle: string | null
  /** Every receiver the row names; it gives only when there is exactly one. */
  readonly to: readonly GrantReceiver[]
}
export interface ReportBundleMember { readonly bundle: string; readonly report: string }

/** Who is asking, read fresh: themself, the platform roles they hold, and the groups the app says they are in, by kind. */
export interface GrantHolder {
  readonly person: string
  readonly roles: readonly string[]
  readonly groups: Readonly<Record<string, readonly string[]>>
}

/** One route by which a report reaches a person. `every`: through a group that sees every report. */
export type GrantRoute = GrantReceiver & { readonly bundle: string | null; readonly every?: true }

/** Groups of one kind that see every report there is, and the reports there are. */
export interface EveryReport { readonly of: string; readonly groups: readonly string[]; readonly reports: readonly string[] }

function holds(who: GrantHolder, receiver: GrantReceiver): boolean {
  if (receiver.kind === 'person') return receiver.name === who.person
  if (receiver.kind === 'role') return who.roles.includes(receiver.name)
  return (who.groups[receiver.of] ?? []).includes(receiver.name)
}

/** Report to every route that gives it to this person: by the grants in order, then by the groups that see every report. */
export function reportsGiven(who: GrantHolder, grants: readonly ReportGrant[], members: readonly ReportBundleMember[], every?: EveryReport): Map<string, GrantRoute[]> {
  const given = new Map<string, GrantRoute[]>()
  const add = (report: string, route: GrantRoute) => given.set(report, [...(given.get(report) ?? []), route])
  for (const grant of grants) {
    if (Boolean(grant.report) === Boolean(grant.bundle) || grant.to.length !== 1) continue
    const receiver = grant.to[0]!
    if (!holds(who, receiver)) continue
    if (grant.report) add(grant.report, { ...receiver, bundle: null })
    else for (const member of members) if (member.bundle === grant.bundle) add(member.report, { ...receiver, bundle: member.bundle })
  }
  if (every) {
    const mine = who.groups[every.of] ?? []
    for (const group of every.groups.filter(group => mine.includes(group)))
      for (const report of every.reports) add(report, { kind: 'group', of: every.of, name: group, every: true, bundle: null })
  }
  return given
}

/** Whether this person is the receiver: themself, a role they hold, or a group the app says they are in. */
export const grantHeldBy = holds

/** What a clear grant is, in one line: the same thing given to the same receiver has the same key. Null for a grant that gives nothing. */
export function grantKey(grant: ReportGrant): string | null {
  if (Boolean(grant.report) === Boolean(grant.bundle) || grant.to.length !== 1) return null
  const to = grant.to[0]!
  return `${grant.report ? `report:${grant.report}` : `bundle:${grant.bundle}`}/${to.kind === 'group' ? `${to.of}:${to.name}` : `${to.kind}:${to.name}`}`
}

/** Where an app keeps its grants: its two Tables and their columns. A receiver column says what it names. */
export interface GrantTables {
  readonly grants: { readonly table: string; readonly report: string; readonly bundle: string; readonly removed: string
    readonly to: Readonly<Record<string, { readonly kind: 'person' } | { readonly kind: 'role' } | { readonly kind: 'group'; readonly of: string }>> }
  readonly members: { readonly table: string; readonly bundle: string; readonly report: string; readonly removed: string }
}
/** The app's own reader of those Tables: the platform reads with it, so it reads exactly what the app may. */
export interface GrantRowsReader {
  list(table: string, args: { fields: string[]; filters: []; order_by: string; limit_start: number; limit_page_length: number }): Promise<Record<string, unknown>[]>
}
/** A grant as read, with the row it came from. */
export type ReadGrant = ReportGrant & { readonly row: string }

const GRANT_PAGE = 500
const said = (value: unknown) => (value == null ? '' : String(value))
const ticked = (value: unknown) => value === 1 || value === true || value === '1'

async function liveRows(reader: GrantRowsReader, table: string, fields: string[], removed: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  for (;;) {
    const page = await reader.list(table, { fields: ['row_id', ...fields, removed], filters: [], order_by: 'row_id asc', limit_start: rows.length, limit_page_length: GRANT_PAGE })
    rows.push(...page)
    if (page.length < GRANT_PAGE) return rows.filter(row => !ticked(row[removed]))
  }
}

/** Every grant and bundle member the app holds now; one marked removed is left out. */
export async function grantRows(reader: GrantRowsReader, tables: GrantTables): Promise<{ grants: ReadGrant[]; members: ReportBundleMember[] }> {
  const { grants: g, members: m } = tables
  const grants = (await liveRows(reader, g.table, [g.report, g.bundle, ...Object.keys(g.to)], g.removed)).map(row => ({
    row: said(row.row_id), report: said(row[g.report]) || null, bundle: said(row[g.bundle]) || null,
    to: Object.entries(g.to).filter(([column]) => said(row[column])).map(([column, what]) => ({ ...what, name: said(row[column]) }) as GrantReceiver),
  }))
  const members = (await liveRows(reader, m.table, [m.bundle, m.report], m.removed)).map(row => ({ bundle: said(row[m.bundle]), report: said(row[m.report]) }))
  return { grants, members }
}

/** Who a report was given to, read fresh from the app's Tables. */
export async function reportsGivenIn(reader: GrantRowsReader, tables: GrantTables, who: GrantHolder, every?: EveryReport): Promise<Map<string, GrantRoute[]>> {
  const { grants, members } = await grantRows(reader, tables)
  return reportsGiven(who, grants, members, every)
}
