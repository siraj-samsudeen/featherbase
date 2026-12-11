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

// Reading the grants from the app's Tables.
import { grantHeldBy, grantKey, grantRows, reportsGivenIn, type GrantTables } from '../src/index'

const TABLES: GrantTables = { grants: { table: 'grant', report: 'report', bundle: 'bundle', removed: 'removed', to: { person: { kind: 'person' }, role: { kind: 'role' }, team: { kind: 'group', of: 'team' } } },
  members: { table: 'member', bundle: 'bundle', report: 'report', removed: 'removed' } }

test('grants are read a page at a time, in row order, with only the columns the app named', async () => {
  const asked: unknown[] = []
  const many = Array.from({ length: 501 }, (_, i) => ({ row_id: `g${i}`, report: 'sales', bundle: null, person: 'asha', role: '', team: undefined, removed: i === 0 ? '1' : 0 }))
  const reader = { list: async (table: string, args: { limit_start: number; limit_page_length: number }) => {
    asked.push({ table, ...args })
    return table === 'grant' ? many.slice(args.limit_start, args.limit_start + args.limit_page_length) : [{ bundle: 'b', report: null }]
  } }
  const { grants, members } = await grantRows(reader, TABLES)
  expect(asked).toEqual([
    { table: 'grant', fields: ['row_id', 'report', 'bundle', 'person', 'role', 'team', 'removed'], filters: [], order_by: 'row_id asc', limit_start: 0, limit_page_length: 500 },
    { table: 'grant', fields: ['row_id', 'report', 'bundle', 'person', 'role', 'team', 'removed'], filters: [], order_by: 'row_id asc', limit_start: 500, limit_page_length: 500 },
    { table: 'member', fields: ['row_id', 'bundle', 'report', 'removed'], filters: [], order_by: 'row_id asc', limit_start: 0, limit_page_length: 500 },
  ])
  expect(grants).toHaveLength(500)
  expect(grants[0]).toEqual({ row: 'g1', report: 'sales', bundle: null, to: [{ kind: 'person', name: 'asha' }] })
  expect(members).toEqual([{ bundle: 'b', report: '' }])
})

test('a row naming two receivers is read with both, so the rule gives nothing for it', async () => {
  const reader = { list: async (table: string) => table === 'grant' ? [{ row_id: 7, report: 'sales', person: 'asha', team: 'Night shift' }, { row_id: 8, bundle: 'b', role: 'Analyst' }] : [] }
  expect((await grantRows(reader, TABLES)).grants).toEqual([{ row: '7', report: 'sales', bundle: null, to: [{ kind: 'person', name: 'asha' }, { kind: 'group', of: 'team', name: 'Night shift' }] },
    { row: '8', report: null, bundle: 'b', to: [{ kind: 'role', name: 'Analyst' }] }])
})

test('a clear grant has one key; an unclear one has none', () => {
  expect(grantKey(grant({}))).toBe('report:sales/person:asha')
  expect(grantKey(grant({ report: null, bundle: 'b', to: [to.role] }))).toBe('bundle:b/role:Analyst')
  expect(grantKey(grant({ to: [to.team] }))).toBe('report:sales/team:Night shift')
  expect(grantKey(grant({ bundle: 'b' }))).toBeNull()
  expect(grantKey(grant({ to: [to.person, to.role] }))).toBeNull()
})

test('a receiver is held by the person named, a holder of the role, or a member of the group', () => {
  expect([to.person, to.role, to.team, { kind: 'role', name: 'Buyer' } as const].map(receiver => grantHeldBy(asha, receiver))).toEqual([true, true, true, false])
})

test('read and worked out in one step: the team\'s grant reaches a member, with the groups that see every report', async () => {
  const reader = { list: async (table: string) => table === 'grant' ? [{ row_id: 'g1', report: 'sales', team: 'Night shift' }] : [] }
  const given = await reportsGivenIn(reader, TABLES, asha, { of: 'team', groups: ['Night shift'], reports: ['stock'] })
  expect(Object.fromEntries(given)).toEqual({ sales: [{ ...to.team, bundle: null }], stock: [{ ...to.team, every: true, bundle: null }] })
})
