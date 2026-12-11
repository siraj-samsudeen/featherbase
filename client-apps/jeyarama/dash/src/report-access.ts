// Which reports reach a person, and why (#1046). The platform's one rule decides (#1555, `reportsGiven`):
// access only ever adds up, no row means no report, and a row that isn't exactly one thing given to one
// receiver gives nothing. This module says a row of `dash.report_access` in the platform's words, where a
// job and a business role are each a group Dash answers for, and gives a route back in Dash's words.
import { reportsGiven, type GrantReceiver, type GrantRoute, type ReportGrant } from '@featherbase/app-sdk/reports'

export interface AccessRow {
  report: string | null
  report_bundle: string | null
  person: string | null
  role: string | null
  job: string | null
  /** #1277 (D4): a grant to a business role, read only when business roles decide. */
  business_role?: string | null
}
export interface BundleMember { report_bundle: string; report: string }
/** Who is asking, as read fresh for this request. */
export interface Receiver { person: string; roles: readonly string[]; jobs: readonly string[] }
/** One route by which a report reaches a person. */
export interface Because { kind: 'person' | 'role' | 'job' | 'business_role'; receiver: string; bundle: string | null
  /** #1277: every report, through a business role that views every report. */
  every?: true }

/** A row of `dash.report_access` as the platform's grant. */
export const grantOf = (row: AccessRow): ReportGrant => ({ report: row.report, bundle: row.report_bundle, to: [
  ...(row.person ? [{ kind: 'person', name: row.person } as const] : []), ...(row.role ? [{ kind: 'role', name: row.role } as const] : []),
  ...(row.job ? [{ kind: 'group', of: 'job', name: row.job } as const] : []),
  ...(row.business_role ? [{ kind: 'group', of: 'business_role', name: row.business_role } as const] : []) ] satisfies GrantReceiver[] })
const memberOf = (member: BundleMember) => ({ bundle: member.report_bundle, report: member.report })
const worded = <T>(given: Map<string, GrantRoute[]>, word: (route: GrantRoute) => T) => new Map([...given].map(([report, routes]) => [report, routes.map(word)]))

type Grants = readonly ReportGrant[]
type Members = readonly { bundle: string; report: string }[]

/** Report key to every route that reaches this person under the old rules: given to them, a platform role or a job they hold. */
export function givenByOldRules(who: Receiver, grants: Grants, members: Members): Map<string, Because[]> {
  // #1277: no business role is held here, so a grant to one gives nothing, whatever else the row names.
  return worded(reportsGiven({ person: who.person, roles: who.roles, groups: { job: who.jobs } }, grants, members),
    route => ({ kind: route.kind === 'group' ? 'job' : route.kind, receiver: route.name, bundle: route.bundle }))
}
/** The same, from rows of `dash.report_access`. */
export const reportsReaching = (who: Receiver, rows: readonly AccessRow[], members: readonly BundleMember[]) => givenByOldRules(who, rows.map(grantOf), members.map(memberOf))

// #1277 (D4): the reports business roles give.
export interface NewWhy { role?: string; person?: true; bundle: string | null; every?: true }

/**
 * Report key to why it reaches this person under business roles: given to them, or to a business role they hold. A role
 * they hold that views every report (`everyReport`, business-roles.ts) gives every one of `reports`, the instance's reports.
 * No platform role and no job is held here, so a grant to one gives nothing.
 */
export function givenByBusinessRoles(who: { person: string; roles: readonly string[]; everyReport: readonly string[] }, grants: Grants, members: Members, reports: readonly string[]): Map<string, NewWhy[]> {
  return worded(reportsGiven({ person: who.person, roles: [], groups: { business_role: who.roles } }, grants, members, { of: 'business_role', groups: who.everyReport, reports }),
    route => route.kind === 'person' ? { person: true, bundle: route.bundle } : { role: route.name, ...(route.every ? { every: true as const } : {}), bundle: route.bundle })
}
/** The same, from rows of `dash.report_access`. */
export const businessReportsReaching = (who: { person: string; roles: readonly string[]; everyReport: readonly string[] }, rows: readonly AccessRow[], members: readonly BundleMember[],
  reports: readonly string[]) => givenByBusinessRoles(who, rows.map(grantOf), members.map(memberOf), reports)
