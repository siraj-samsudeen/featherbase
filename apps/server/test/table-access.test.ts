// #1466: what the Access page of one Table reads: its row rule and where the rule comes from, the rules and columns
// the Table can take, the kinds of place the instance knows, and the further limits on its rows as counts and
// words. System Managers only, and never a row. Every name and row is made up.
import { resolve } from 'node:path'
import { afterAll, afterEach, describe, expect } from 'vitest'
import { test } from './pg-test'
import { createUserWithRole, expectRefused, makeTable, tableRef } from './fixtures'
import { dropExploreSource, EXPLORE_FLOOR, exploreSource } from './explore-source'
import { ANSWER, APP, REASON, removeScopedFolders, writeApp } from './scoped-proof-app'
import { discoverPackages } from '../src/runtime-packages'
import { setAppEnabled } from '../src/apps'
import { sql } from '../src/db'
import type { TableAccess } from '../src/table-access'

const VENDOR = tableRef('Ta Vendor')
const VISIT = tableRef('Ta Vendor Visit')
const ITEM = tableRef('Ta Visit Item')
const access = (table: { defUrl: string }) => `${table.defUrl}/access`

async function visits(admin: Parameters<typeof makeTable>[0]) {
  await makeTable(admin, { name: VENDOR.name, id_pattern: 'prompt', columns: ['title'] })
  await makeTable(admin, { name: ITEM.name, kind: 'sub_table', columns: ['what'] })
  await makeTable(admin, { name: VISIT.name, id_pattern: 'prompt', row_rule: null, columns: [
    { column_name: 'store_code', label: 'Store code', column_type: 'Data' },
    { column_name: 'visited_on', label: 'Visited on', column_type: 'Date' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
    { column_name: 'vendor', label: 'Vendor', column_type: 'Reference', reference_table: VENDOR.name },
    { column_name: 'follows', column_type: 'Reference', reference_table: VISIT.name },
    { column_name: 'items', column_type: 'Sub-table', row_table: ITEM.name },
  ] })
}

afterEach(removeScopedFolders)

describe('#1466 what one Table\'s Access page reads', () => {
  test('only a System Manager reads it', async ({ admin, createUser }) => {
    await visits(admin)
    const reader = await createUserWithRole(admin, createUser, { role: 'Ta Reader', table: VISIT.name, can_read: true })
    await expectRefused(reader.get(access(VISIT)), 403, 'System Manager')
  })

  test('a Table with no rule: the five kinds, and the columns each can name', async ({ admin }) => {
    await visits(admin)
    const read = await admin.get<TableAccess>(access(VISIT))
    expect(read).toMatchObject({
      table: VISIT.name, label: VISIT.name, kind: 'table', connected: false, app: null, follows: [],
      rule: null, from: 'none', app_rule: null, kinds: ['all', 'own', 'places', 'through', 'administrators'],
      person_columns: [{ name: 'host', label: 'Host' }],
      // not `follows`: a row cannot be read through its own Table
      through_columns: [{ name: 'host', label: 'Host', table: 'Person', table_label: 'Person' }, { name: 'vendor', label: 'Vendor', table: VENDOR.name, table_label: VENDOR.name }],
      module: 'Core', can_open: true, limits: { data_scope_people: 0, data_scope_tables: [], shared_rows: 0, shared_people: 0, policy: null },
    })
    // a date is no place: its text differs between SQL and code
    // nor is a person: no kind of place is read from a column that links to Person
    expect(read.place_columns.map((column) => column.name)).toEqual(['store_code', 'vendor', 'follows'])
    expect(read.place_columns[0]).toEqual({ name: 'store_code', label: 'Store code' })
  })

  test('the rule a System Manager set is the instance\'s; a stored rule this version cannot read is no rule', async ({ admin }) => {
    await visits(admin)
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'own', columns: ['host'] } })
    expect(await admin.get<TableAccess>(access(VISIT))).toMatchObject({ rule: { kind: 'own', columns: ['host'] }, from: 'instance', app_rule: null })
    await sql`update table_def set row_rule = ${sql.json({ kind: 'everybody' })} where name = ${VISIT.name}`
    const { invalidateMeta } = await import('../src/meta')
    invalidateMeta(VISIT.name)
    expect(await admin.get<TableAccess>(access(VISIT))).toMatchObject({ rule: null, from: 'instance' })
  })

  test('a Sub-table and a view take no rule and say which Table they follow', async ({ admin }) => {
    await visits(admin)
    await admin.post('/api/table_def', { name: 'Ta Recent Visits', label: 'Recent Visits', kind: 'view', view_of: VISIT.name, view_filters: [['store_code', '=', 'N1']] })
    expect(await admin.get<TableAccess>(access(ITEM))).toMatchObject({
      kind: 'sub_table', kinds: [], rule: null, from: 'none', follows: [{ table: VISIT.name, label: VISIT.name }],
      person_columns: [], through_columns: [], place_columns: [],
    })
    expect(await admin.get<TableAccess>(access(tableRef('Ta Recent Visits')))).toMatchObject({
      kind: 'view', label: 'Recent Visits', kinds: [], rule: null, follows: [{ table: VISIT.name, label: VISIT.name }],
    })
  })

  test('a Settings Table is read whole or by System Managers only', async ({ admin }) => {
    await makeTable(admin, { name: 'Ta Visit Settings', kind: 'settings', row_rule: { kind: 'administrators' },
      columns: ['greeting', { column_name: 'host', column_type: 'Reference', reference_table: 'Person' }] })
    expect(await admin.get<TableAccess>(access(tableRef('Ta Visit Settings')))).toMatchObject({
      kind: 'settings', kinds: ['all', 'administrators'], rule: { kind: 'administrators' }, from: 'instance',
      person_columns: [], through_columns: [], place_columns: [],
    })
  })

  describe('a connected Table', () => {
    const SCHEMA = 'ta_access_source'
    afterAll(() => dropExploreSource(SCHEMA))
    test('is read whole or by System Managers only', async ({ admin }) => {
      await exploreSource(admin, SCHEMA)
      expect(await admin.get<TableAccess>(access(tableRef(EXPLORE_FLOOR)))).toMatchObject({
        connected: true, kinds: ['all', 'administrators'], rule: { kind: 'all' }, from: 'instance', through_columns: [], place_columns: [],
      })
    })
  })

  test('an app\'s Table says the app\'s rule, the instance\'s when one is set, and the kinds of place the instance knows', async ({ admin }) => {
    // the app with a Table about places, and one whose datasets map scope filters
    expect(await discoverPackages([await writeApp(), resolve('../..', 'test-apps/fixtures/dataset-proof')])).toEqual([])
    for (const name of [APP, 'datasetproof']) await admin.post('/api/install_app', { name })
    await visits(admin)
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'places', columns: { zone: 'store_code' } } })
    const appRule = { kind: 'places', columns: { store: 'store', section: 'section' } }
    const answer = tableRef(ANSWER)
    const before = await admin.get<TableAccess>(access(answer))
    expect(before).toMatchObject({ app: { name: APP, title: 'Scoped Table proof' }, rule: appRule, from: 'app', app_rule: appRule })
    // the app's rules (store, section), its datasets' filters (account) and the instance's own rules (zone)
    expect(before.place_kinds).toEqual(['account', 'section', 'store', 'zone'])
    await admin.put(`${answer.defUrl}/row_rule`, { row_rule: { kind: 'all' } })
    expect(await admin.get<TableAccess>(access(answer))).toMatchObject({ rule: { kind: 'all' }, from: 'instance', app_rule: appRule })
    await admin.put(`${answer.defUrl}/row_rule`, { row_rule: null })
    expect(await admin.get<TableAccess>(access(answer))).toMatchObject({ rule: appRule, from: 'app' })
    // an app's Sub-table follows the app's Table that holds it
    expect(await admin.get<TableAccess>(access(tableRef(REASON)))).toMatchObject({ follows: [{ table: ANSWER, label: 'answer' }] })
    // an app that is turned off gives no kinds of place
    await setAppEnabled('datasetproof', false)
    expect((await admin.get<TableAccess>(access(VISIT))).place_kinds).toEqual(['section', 'store', 'zone'])
  })

  test('further limits are counts and words, never a row', async ({ admin, createUser }) => {
    await visits(admin)
    const [asha, bram, chitra] = [await createUser({}), await createUser({}), await createUser({})]
    await admin.post(VENDOR.url, { row_id: 'v1', title: 'Made-up Mills' })
    for (const row_id of ['s1', 's2']) await admin.post(VISIT.url, { row_id, vendor: 'v1' })
    // Asha is limited on the Table's own rows, Bram through the vendor its rows name; Chitra on another Table
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISIT.name, for_value: 's1' } })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISIT.name, for_value: 's2' } })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: bram.user, allow_table: VENDOR.name, for_value: 'v1' } })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: chitra.user, allow_table: 'Role', for_value: 'System Manager' } })
    for (const [share_name, person] of [['s1', bram.user], ['s1', chitra.user], ['s2', chitra.user]])
      await admin.post('/api/save_row', { table: 'Share', row: { share_table: VISIT.name, share_name, person, read: true } })
    await admin.post('/api/save_row', { table: 'Share', row: { share_table: VENDOR.name, share_name: 'v1', person: asha.user, read: true } })
    const read = await admin.get<TableAccess>(access(VISIT))
    // the Tables whose Data Scopes narrow it: its own, and the vendor its rows name
    expect(read.limits).toEqual({ data_scope_people: 2, data_scope_tables: [VISIT.name, VENDOR.name], shared_rows: 2, shared_people: 2, policy: null })
    expect(JSON.stringify(read)).not.toContain(asha.user)
    expect((await admin.get<TableAccess>(access(VENDOR))).limits).toEqual({ data_scope_people: 1, data_scope_tables: [VENDOR.name], shared_rows: 1, shared_people: 1, policy: null })
  })

  test('an access policy is said in words: its roles, its shared mark and the row it follows', async ({ admin }) => {
    await visits(admin)
    await makeTable(admin, { name: 'Ta Private Note', columns: ['body', { column_name: 'is_shared', label: 'Shared', column_type: 'Check' },
      { column_name: 'visit', label: 'Visit', column_type: 'Reference', reference_table: VISIT.name }] })
    const note = tableRef('Ta Private Note')
    const policy = async (value: Record<string, unknown>) => {
      await sql`update table_def set access_policy = ${sql.json({ version: 1, ...value })} where name = ${note.name}`
      const { invalidateMeta } = await import('../src/meta')
      invalidateMeta(note.name)
      return (await admin.get<TableAccess>(access(note))).limits.policy
    }
    expect(await policy({ roles: ['Ta Member', 'Ta Lead'] })).toEqual({ roles: ['Ta Member', 'Ta Lead'], shared: null, follows: null })
    expect(await policy({ roles: ['Ta Member'], shared_column: 'is_shared', inherit_column: 'visit' }))
      .toEqual({ roles: ['Ta Member'], shared: 'Shared', follows: 'Visit' })
  })

  // A3: the Access page reads a Table's definition and settings, never its rows, so the policy that keeps a System
  // Manager from the rows does not keep them from the page.
  test('a System Manager reads and saves the access of a Table whose access policy does not admit them', async ({ admin }) => {
    await makeTable(admin, { name: 'Ta Members Only', row_rule: { kind: 'all' }, columns: ['body'] })
    const members = tableRef('Ta Members Only')
    await sql`update table_def set access_policy = ${sql.json({ version: 1, roles: ['Ta Member'] })} where name = ${members.name}`
    const { invalidateMeta } = await import('../src/meta')
    invalidateMeta(members.name)
    await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Ta Member' } })
    // the policy keeps the Administrator from the Table itself
    await expectRefused(admin.get(members.url), 403)
    expect(await admin.get<TableAccess>(access(members))).toMatchObject({ table: members.name, can_open: false, rule: { kind: 'all' }, limits: { policy: { roles: ['Ta Member'] } } })
    await admin.put(access(members), { grants: [{ role: 'Ta Member', can_read: true }], row_rule: { kind: 'own' } })
    expect(await admin.get<TableAccess>(access(members))).toMatchObject({ rule: { kind: 'own' } })
    expect((await admin.get<{ perms: { role: string; can_read: boolean }[] }>(`/api/permissions/${encodeURIComponent(members.name)}`)).perms
      .filter((line) => line.can_read).map((line) => line.role)).toEqual(['Ta Member'])
  })
})

describe('#1466 a Table\'s access is saved whole or not at all', () => {
  const grantsOf = async (admin: Parameters<typeof makeTable>[0], table: string) =>
    (await admin.get<{ perms: ({ role: string } & Record<string, boolean>)[] }>(`/api/permissions/${encodeURIComponent(table)}`)).perms
      .filter((line) => Object.entries(line).some(([key, value]) => key !== 'role' && value === true))
  const storedRule = async (table: string) => (await sql`select row_rule from table_def where name = ${table}`)[0]!.row_rule as unknown
  const roles = async (admin: Parameters<typeof makeTable>[0]) => {
    for (const row_id of ['Ta Clerk', 'Ta Lead']) await admin.post('/api/save_row', { table: 'Role', row: { row_id } })
  }

  test('grants and the row rule are saved in one request, each in the Access Log', async ({ admin }) => {
    await visits(admin)
    await roles(admin)
    await admin.put(access(VISIT), { grants: [{ role: 'Ta Clerk', can_read: true, can_create: true }, { role: 'Ta Lead', can_read: true }], row_rule: { kind: 'own', columns: ['host'] } })
    expect(await grantsOf(admin, VISIT.name)).toEqual([
      expect.objectContaining({ role: 'Ta Clerk', can_read: true, can_create: true, can_write: false }),
      expect.objectContaining({ role: 'Ta Lead', can_read: true, can_create: false }),
    ])
    expect(await storedRule(VISIT.name)).toEqual({ kind: 'own', columns: ['host'] })
    expect((await sql`select operation from access_log where ref_table = ${VISIT.name} and operation = 'set_row_rule'`).length).toBe(1)
  })

  test('a refused rule saves no grant either', async ({ admin }) => {
    await visits(admin)
    await roles(admin)
    await admin.put(access(VISIT), { grants: [{ role: 'Ta Clerk', can_read: true }], row_rule: { kind: 'all' } })
    const refused = await expectRefused(admin.put(access(VISIT), { grants: [{ role: 'Ta Clerk', can_read: false }, { role: 'Ta Lead', can_read: true }], row_rule: { kind: 'places', columns: {} } }), 417)
    expect(refused.fields).toEqual({ row_rule: 'Choose a column for at least one kind of place' })
    expect((await grantsOf(admin, VISIT.name)).map((line) => line.role)).toEqual(['Ta Clerk'])
    expect(await storedRule(VISIT.name)).toEqual({ kind: 'all' })
  })

  test('a refused grant saves no rule either', async ({ admin }) => {
    await visits(admin)
    await roles(admin)
    // a grant narrowed to a person's own rows is not the simple grid's to clear
    await admin.post('/api/save_row', { table: 'Permission', row: { ref_table: VISIT.name, role: 'Ta Clerk', operation: 'read', scope_mode: 'creator', column_rule: 'basic' } })
    await expectRefused(admin.put(access(VISIT), { grants: [{ role: 'Ta Clerk', can_read: false }], row_rule: { kind: 'all' } }), 417, 'Edit the individual Permission Rows')
    expect(await storedRule(VISIT.name)).toBeNull()
  })

  test('one column cannot serve two kinds of place', async ({ admin }) => {
    await visits(admin)
    const refused = await expectRefused(admin.put(access(VISIT), { row_rule: { kind: 'places', columns: { store: 'store_code', section: 'store_code' } } }), 417)
    expect(refused.fields).toEqual({ row_rule: 'Store code is chosen for two kinds of place. Choose a different column for each kind.' })
    expect(await storedRule(VISIT.name)).toBeNull()
  })

  test('the rule is left alone when none is sent, and taken away by null', async ({ admin }) => {
    await visits(admin)
    await roles(admin)
    await admin.put(access(VISIT), { row_rule: { kind: 'all' } })
    await admin.put(access(VISIT), { grants: [{ role: 'Ta Lead', can_read: true }] })
    expect(await storedRule(VISIT.name)).toEqual({ kind: 'all' })
    await admin.put(access(VISIT), { row_rule: null })
    expect(await storedRule(VISIT.name)).toBeNull()
    expect((await grantsOf(admin, VISIT.name)).map((line) => line.role)).toEqual(['Ta Lead'])
  })

  test('only a System Manager saves it, and only in its shape', async ({ admin, createUser }) => {
    await visits(admin)
    const reader = await createUserWithRole(admin, createUser, { role: 'Ta Reader', table: VISIT.name, can_read: true })
    await expectRefused(reader.put(access(VISIT), { row_rule: { kind: 'all' } }), 403, 'System Manager')
    await expectRefused(admin.put(access(VISIT), { grants: [{ can_read: true }] }), 417, 'Expected { grants: [{ role, … }], row_rule }')
    await expectRefused(admin.put(access(VISIT), { grants: 'Ta Reader' }), 417, 'Expected { grants: [{ role, … }], row_rule }')
  })
})
