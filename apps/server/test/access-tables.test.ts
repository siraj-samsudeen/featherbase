// #1466: what the list "Access to Tables" reads: every Table (not a Sub-table or a view) with who reaches it, the
// rule its rows are read by and what else narrows them, as names, counts and words. System Managers only, and never
// a row. Every name and row is made up.
import { afterEach, describe, expect } from 'vitest'
import { test } from './pg-test'
import { createUserWithRole, expectRefused, grantRole, makeTable, tableRef } from './fixtures'
import { ANSWER, APP, removeScopedFolders, writeApp } from './scoped-proof-app'
import { discoverPackages } from '../src/runtime-packages'
import { setAppEnabled } from '../src/apps'
import { sql } from '../src/db'
import { invalidateMeta } from '../src/meta'
import type { AccessTableLine } from '../src/access-tables'

const VENDOR = tableRef('At Vendor')
const VISIT = tableRef('At Vendor Visit')
const ITEM = tableRef('At Visit Item')
const URL = '/api/access/tables'
type Admin = Parameters<typeof makeTable>[0]

async function visits(admin: Admin, rule: Record<string, unknown> | null = null) {
  await makeTable(admin, { name: VENDOR.name, id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: ['title'] })
  await makeTable(admin, { name: ITEM.name, kind: 'sub_table', columns: ['what'] })
  await makeTable(admin, { name: VISIT.name, id_pattern: 'prompt', row_rule: rule, columns: [
    { column_name: 'store_code', label: 'Store code', column_type: 'Data' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
    { column_name: 'vendor', label: 'Vendor', column_type: 'Reference', reference_table: VENDOR.name },
    { column_name: 'items', column_type: 'Sub-table', row_table: ITEM.name },
  ] })
}
const lines = async (admin: Admin) => (await admin.get<{ data: AccessTableLine[] }>(URL)).data
const line = async (admin: Admin, table: string) => (await lines(admin)).find((found) => found.table === table)!

afterEach(removeScopedFolders)

describe('#1466 what the list of access to Tables reads', () => {
  test('only a System Manager reads it', async ({ admin, createUser }) => {
    await visits(admin)
    const reader = await createUserWithRole(admin, createUser, { role: 'At Reader', table: VISIT.name, can_read: true })
    await expectRefused(reader.get(URL), 403, 'System Manager')
  })

  test('a Table with no rule and no grant; a Sub-table and a view are not listed', async ({ admin }) => {
    await visits(admin)
    await admin.post('/api/table_def', { name: 'At Recent Visits', kind: 'view', view_of: VISIT.name, view_filters: [['store_code', '=', 'N1']] })
    const all = await lines(admin)
    expect(all.find((found) => found.table === VISIT.name)).toEqual({
      table: VISIT.name, label: VISIT.name, app: null, readers: [], own_readers: [], everyone: false, rule: null, from: 'none', rule_columns: [],
      everyone_reads_whole: false, narrowed: false, data_scope_people: 0, data_scope_tables: [], policy: null,
    })
    expect(all.map((found) => found.table)).not.toContain(ITEM.name)
    expect(all.map((found) => found.table)).not.toContain('At Recent Visits')
    // by the name a person reads, whatever the app
    const labels = all.map((found) => found.label)
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)))
  })

  test('who reaches it: every role with a read grant, own rows only included; the rule\'s columns by their labels', async ({ admin }) => {
    await visits(admin, { kind: 'own', columns: ['host'], whole_for: ['At Lead'] })
    await grantRole(admin, { table: VISIT.name, role: 'At Lead', can_read: true })
    await grantRole(admin, { table: VISIT.name, role: 'At Writer', can_read: false, can_create: true })
    await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'At Clerk' } })
    await admin.post('/api/save_row', { table: 'Permission', row: { ref_table: VISIT.name, role: 'At Clerk', operation: 'read', scope_mode: 'creator', column_rule: 'basic' } })
    expect(await line(admin, VISIT.name)).toMatchObject({
      readers: ['At Clerk', 'At Lead'], own_readers: ['At Clerk'], everyone: false, rule: { kind: 'own', columns: ['host'], whole_for: ['At Lead'] }, from: 'instance',
      rule_columns: ['Host'], everyone_reads_whole: false,
    })
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'through', column: 'vendor' } })
    expect((await line(admin, VISIT.name)).rule_columns).toEqual(['Vendor'])
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'places', columns: { store: 'store_code' } } })
    expect((await line(admin, VISIT.name)).rule_columns).toEqual(['Store code'])
    // a column the rule names that the Table no longer has is said by its name
    await sql`update table_def set row_rule = ${sql.json({ kind: 'own', columns: ['gone'] })} where name = ${VISIT.name}`
    expect((await line(admin, VISIT.name)).rule_columns).toEqual(['gone'])
  })

  test('everyone who signs in: a read grant to All, whole when the rule gives every row', async ({ admin }) => {
    await visits(admin, { kind: 'own' })
    await grantRole(admin, { table: VISIT.name, role: 'All', can_read: true })
    await grantRole(admin, { table: VENDOR.name, role: 'All', can_read: true })
    expect(await line(admin, VISIT.name)).toMatchObject({ readers: ['All'], everyone: true, everyone_reads_whole: false })
    expect(await line(admin, VENDOR.name)).toMatchObject({ readers: ['All'], everyone: true, rule: { kind: 'all' }, everyone_reads_whole: true })
    // whole to everyone too when the rule names a role everyone holds as reading every row
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'own', whole_for: ['All'] } })
    expect(await line(admin, VISIT.name)).toMatchObject({ everyone_reads_whole: true })
    // a grant narrowed to a person's own rows gives no one every row
    await sql`update permission set scope_mode = 'creator' where ref_table = ${VENDOR.name} and role = 'All'`
    expect(await line(admin, VENDOR.name)).toMatchObject({ everyone: true, everyone_reads_whole: false })
    // and it is said, and counted as narrowed: everyone reaches it, each for the rows they created only
    expect(await line(admin, VENDOR.name)).toMatchObject({ own_readers: ['All'], rule: { kind: 'all' }, narrowed: true })
  })

  test('an app\'s Table names its app and takes its rule; a turned-off app\'s Table has none', async ({ admin }) => {
    expect(await discoverPackages([await writeApp()])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    expect(await line(admin, ANSWER)).toMatchObject({
      label: 'answer', app: { name: APP, title: 'Scoped Table proof' }, rule: { kind: 'places', columns: { store: 'store', section: 'section' } }, from: 'app',
      rule_columns: ['Store', 'Section'],
    })
    await admin.put(`${tableRef(ANSWER).defUrl}/row_rule`, { row_rule: { kind: 'all' } })
    expect(await line(admin, ANSWER)).toMatchObject({ rule: { kind: 'all' }, from: 'instance' })
    await admin.put(`${tableRef(ANSWER).defUrl}/row_rule`, { row_rule: null })
    await setAppEnabled(APP, false)
    expect(await line(admin, ANSWER)).toMatchObject({ app: { name: APP, title: 'Scoped Table proof' }, rule: null, from: 'none' })
  })

  test('Data Scope is a count of people, on the Table\'s own rows and through the Tables its rows name; never a row', async ({ admin, createUser }) => {
    await visits(admin, { kind: 'all' })
    expect(await line(admin, VISIT.name)).toMatchObject({ data_scope_people: 0 })
    const [asha, bram, chitra] = [await createUser({}), await createUser({}), await createUser({})]
    await admin.post(VENDOR.url, { row_id: 'v1', title: 'Made-up Mills' })
    for (const row_id of ['s1', 's2']) await admin.post(VISIT.url, { row_id, vendor: 'v1' })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISIT.name, for_value: 's1' } })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISIT.name, for_value: 's2' } })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: bram.user, allow_table: VENDOR.name, for_value: 'v1' } })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: chitra.user, allow_table: 'Role', for_value: 'System Manager' } })
    const all = await lines(admin)
    expect(all.find((found) => found.table === VISIT.name)).toMatchObject({ data_scope_people: 2 })
    expect(all.find((found) => found.table === VENDOR.name)).toMatchObject({ data_scope_people: 1 })
    for (const secret of [asha.user, bram.user, 'Made-up Mills', 's1']) expect(JSON.stringify(all)).not.toContain(secret)
    // the same count the Table's own Access page gives
    expect((await admin.get<{ limits: { data_scope_people: number } }>(`${VISIT.defUrl}/access`)).limits.data_scope_people).toBe(2)
    // a Table that says which of its columns Data Scope reads is narrowed by those only
    await sql`update table_def set scope_on = ${['host']} where name = ${VISIT.name}`
    invalidateMeta(VISIT.name)
    expect(await line(admin, VISIT.name)).toMatchObject({ data_scope_people: 1 })
    expect((await admin.get<{ limits: { data_scope_people: number } }>(`${VISIT.defUrl}/access`)).limits.data_scope_people).toBe(1)
  })

  test('an access policy is said in words: its roles, its shared mark and the row it follows', async ({ admin }) => {
    await visits(admin)
    await makeTable(admin, { name: 'At Private Note', row_rule: { kind: 'all' }, columns: ['body', { column_name: 'is_shared', label: 'Shared', column_type: 'Check' },
      { column_name: 'visit', label: 'Visit', column_type: 'Reference', reference_table: VISIT.name }] })
    const policy = async (value: Record<string, unknown>) => {
      await sql`update table_def set access_policy = ${sql.json({ version: 1, ...value })} where name = 'At Private Note'`
      return (await line(admin, 'At Private Note')).policy
    }
    expect(await policy({ roles: ['At Member', 'At Lead'] })).toEqual({ roles: ['At Member', 'At Lead'], shared: null, follows: null })
    expect(await policy({ roles: ['At Member'], shared_column: 'is_shared', inherit_column: 'visit' })).toEqual({ roles: ['At Member'], shared: 'Shared', follows: 'Visit' })
  })

  test('narrowed: not everyone who reaches the Table reads every row, by its rule, a Data Scope or an app policy', async ({ admin, createUser }) => {
    await visits(admin)
    const narrowed = async (table = VISIT.name) => (await line(admin, table)).narrowed
    // no rule yet is closed, not narrowed; every row is not narrowed
    expect(await narrowed()).toBe(false)
    expect(await narrowed(VENDOR.name)).toBe(false)
    for (const row_rule of [{ kind: 'own' }, { kind: 'places', columns: { store: 'store_code' } }, { kind: 'through', column: 'vendor' }, { kind: 'administrators' }]) {
      await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule })
      expect(await narrowed(), row_rule.kind).toBe(true)
    }
    // a rule that gives every row to a role everyone holds narrows no one
    await grantRole(admin, { table: VISIT.name, role: 'All', can_read: true })
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'own', whole_for: ['All'] } })
    expect(await narrowed()).toBe(false)
    // a Data Scope narrows a Table whose rule gives every row, and says which Tables' Data Scopes those are
    const asha = await createUser({})
    await admin.post(VENDOR.url, { row_id: 'v1', title: 'Made-up Mills' })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VENDOR.name, for_value: 'v1' } })
    expect(await line(admin, VENDOR.name)).toMatchObject({ narrowed: true, data_scope_tables: [VENDOR.name] })
    expect(await line(admin, VISIT.name)).toMatchObject({ narrowed: true, data_scope_tables: [VENDOR.name] })
  })

  test('an app policy narrows: its Table is not one everyone reads whole', async ({ admin }) => {
    await visits(admin, { kind: 'all' })
    await grantRole(admin, { table: VISIT.name, role: 'All', can_read: true })
    expect(await line(admin, VISIT.name)).toMatchObject({ everyone_reads_whole: true, narrowed: false })
    await sql`update table_def set access_policy = ${sql.json({ version: 1, roles: ['At Member'] })} where name = ${VISIT.name}`
    expect(await line(admin, VISIT.name)).toMatchObject({ everyone_reads_whole: false, narrowed: true })
  })
})
