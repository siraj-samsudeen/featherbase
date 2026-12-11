// #1555: the platform's one grant rule gives exactly what Dash's two rules give (report-access.ts): the old
// rules (person, platform role, job) and business roles (person, business role, roles that view every report).
// A job and a business role are both "a group the app answers for". Every access row over a small made-up
// world is tried alone, and all of them together. Dash's server switches to the platform's rule when its
// server can import it (the app SDK, #1538); the mapping here is the adapter it will use.
import { describe, expect, it } from 'vitest'
import { businessReportsReaching, reportsReaching, type AccessRow, type Because, type BundleMember, type NewWhy } from './report-access'
import { reportsGiven, type GrantReceiver, type GrantRoute, type ReportGrant } from '../../../../packages/shared/src/report-grants.ts'

const grantOf = (row: AccessRow): ReportGrant => ({ report: row.report, bundle: row.report_bundle, to: [
  ...(row.person ? [{ kind: 'person', name: row.person } as const] : []), ...(row.role ? [{ kind: 'role', name: row.role } as const] : []),
  ...(row.job ? [{ kind: 'group', of: 'job', name: row.job } as const] : []),
  ...(row.business_role ? [{ kind: 'group', of: 'business_role', name: row.business_role } as const] : []) ] satisfies GrantReceiver[] })
const memberOf = (member: BundleMember) => ({ bundle: member.report_bundle, report: member.report })

/** A platform route in the old rules' words. */
const because = (route: GrantRoute): Because => ({ kind: route.kind === 'group' ? 'job' : route.kind, receiver: route.name, bundle: route.bundle })
/** A platform route in the business roles' words. */
const why = (route: GrantRoute): NewWhy => route.kind === 'person' ? { person: true, bundle: route.bundle }
  : { role: route.name, ...(route.every ? { every: true as const } : {}), bundle: route.bundle }

const VALUES = { report: [null, 'sales', ''], report_bundle: [null, 'month-end'], person: [null, 'asha', 'ravi'], role: [null, 'Reader', 'Buyer'],
  job: [null, 'Store Manager', 'Cashier'], business_role: [null, 'br-head', 'br-other'] }
const ROWS: AccessRow[] = VALUES.report.flatMap(report => VALUES.report_bundle.flatMap(report_bundle => VALUES.person.flatMap(person =>
  VALUES.role.flatMap(role => VALUES.job.flatMap(job => VALUES.business_role.map(business_role => ({ report, report_bundle, person, role, job, business_role })))))))
const MEMBERS: BundleMember[] = [{ report_bundle: 'month-end', report: 'sales' }, { report_bundle: 'month-end', report: 'stock' }, { report_bundle: 'year-end', report: 'audit' }]
const REPORTS = ['audit', 'sales', 'stock']

describe('the platform\'s grant rule against Dash\'s own', () => {
  const old = { person: 'asha', roles: ['Reader'], jobs: ['Store Manager'] }
  const givenOld = (rows: AccessRow[]) => new Map([...reportsGiven({ person: old.person, roles: old.roles, groups: { job: old.jobs } }, rows.map(grantOf), MEMBERS.map(memberOf))]
    .map(([report, routes]) => [report, routes.map(because)]))

  it(`gives what the old rules give, for each of ${ROWS.length} rows alone and for all together`, () => {
    for (const row of ROWS) expect(givenOld([row]), JSON.stringify(row)).toEqual(reportsReaching(old, [row], MEMBERS))
    expect(givenOld(ROWS)).toEqual(reportsReaching(old, ROWS, MEMBERS))
    expect(reportsReaching(old, ROWS, MEMBERS).size).toBeGreaterThan(0)
  })

  for (const everyReport of [[], ['br-head'], ['br-other'], ['br-head', 'br-other']]) {
    const business = { person: 'asha', roles: ['br-head'], everyReport }
    const givenNew = (rows: AccessRow[]) => new Map([...reportsGiven({ person: business.person, roles: [], groups: { business_role: business.roles } }, rows.map(grantOf), MEMBERS.map(memberOf),
      { of: 'business_role', groups: everyReport, reports: REPORTS })].map(([report, routes]) => [report, routes.map(why)]))

    it(`gives what business roles give, with ${everyReport.length ? everyReport.join(' and ') : 'no role'} viewing every report`, () => {
      for (const row of ROWS) expect(givenNew([row]), JSON.stringify(row)).toEqual(businessReportsReaching(business, [row], MEMBERS, REPORTS))
      expect(givenNew(ROWS)).toEqual(businessReportsReaching(business, ROWS, MEMBERS, REPORTS))
      expect(givenNew([])).toEqual(businessReportsReaching(business, [], MEMBERS, REPORTS))
    })
  }
})
