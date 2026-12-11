// #1555: who a report was given to, beyond the spec's scenarios (apps/server/test/scenarios/embedded-reports.test.ts).
// Made-up people, roles and teams.
import { expect, test } from 'vitest'
import { reportsGiven, type GrantHolder, type ReportGrant } from '../src/index'

const asha: GrantHolder = { person: 'asha', roles: ['Analyst'], groups: { team: ['Night shift'] } }
const to = { person: { kind: 'person', name: 'asha' }, role: { kind: 'role', name: 'Analyst' }, team: { kind: 'group', of: 'team', name: 'Night shift' } } as const
const grant = (over: Partial<ReportGrant>): ReportGrant => ({ report: 'sales', bundle: null, to: [to.person], ...over })

test('a grant gives nothing when it names no report or bundle, both, or no receiver', () => {
  expect(reportsGiven(asha, [grant({ report: null }), grant({ bundle: 'b' }), grant({ report: '', bundle: '' }), grant({ to: [] })], [{ bundle: 'b', report: 'stock' }]).size).toBe(0)
})

test('someone else\'s grant, a role not held and a group of another kind give nothing', () => {
  const others: ReportGrant[] = [grant({ to: [{ kind: 'person', name: 'ravi' }] }), grant({ to: [{ kind: 'role', name: 'Buyer' }] }),
    grant({ to: [{ kind: 'group', of: 'job', name: 'Night shift' }] })]
  expect(reportsGiven(asha, others, []).size).toBe(0)
})

test('every route that gives a report is kept, in the grants\' order, then the groups that see every report', () => {
  const given = reportsGiven(asha, [grant({ to: [to.team] }), grant({}), grant({ report: null, bundle: 'b', to: [to.role] })], [{ bundle: 'other', report: 'audit' }, { bundle: 'b', report: 'sales' }],
    { of: 'team', groups: ['Night shift'], reports: ['sales'] })
  expect(given.get('sales')).toEqual([{ ...to.team, bundle: null }, { ...to.person, bundle: null }, { ...to.role, bundle: 'b' }, { ...to.team, every: true, bundle: null }])
})

test('a group that sees every report gives nothing to someone not in it, or in no group of that kind', () => {
  expect(reportsGiven(asha, [], [], { of: 'team', groups: ['Directors'], reports: ['sales'] }).size).toBe(0)
  expect(reportsGiven(asha, [], [], { of: 'job', groups: ['Night shift'], reports: ['sales'] }).size).toBe(0)
})
