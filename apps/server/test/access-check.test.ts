// #1466: "Check access" answers, for one person and one Table, how many rows are left after each step the server
// applies (a grant, the row rule, Data Scope, the app's access policy) and how many more are shared with them. These
// pin that its answer is what the person's own list gives, on every kind of rule, and that it carries counts and
// reasons but never a row. Every name, store and row is made up.
import type { CreateUserFn, TestClient } from 'feather-testing-postgres'
import { afterEach, describe, expect, vi } from 'vitest'
import { test } from './pg-test'
import { createUserWithRole, expectRefused, grantRole, makeTable, tableRef } from './fixtures'
import { ANSWER, NORTH_AND_SOUTH_KIDS, installed, removeScopedFolders, withPlaces } from './scoped-proof-app'
import { CHECK_BUDGET_MS, CHECK_STEPS, PREVIEW_PEOPLE, checkAccess, counterWithin, previewAccess, type AccessCheck, type AccessPreview, type CheckStep } from '../src/access-check'
import { sql } from '../src/db'
import { invalidateMeta } from '../src/meta'
import * as counts from '../src/table-counts'

const VENDOR = tableRef('Ck Vendor')
const VISIT = tableRef('Ck Visit')
const ROLE = 'Ck Staff'
type Rule = Record<string, unknown> | null

/** Vendors v1 (the reader's) and v2 (the other person's); visits s1 and s2 the reader wrote (s1 at v1, s2 at v2),
 *  s3 and s4 the other person wrote (s3 naming the reader as host, at v1), s5 the administrator's. */
async function world(admin: TestClient, createUser: CreateUserFn, rule: Rule, grant: Record<string, unknown> = {}) {
  await makeTable(admin, { name: VENDOR.name, id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: ['title', { column_name: 'is_shared', label: 'Shared', column_type: 'Check' }] })
  await makeTable(admin, { name: VISIT.name, id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: [
    { column_name: 'note', label: 'Note', column_type: 'Data' },
    { column_name: 'is_shared', label: 'Shared', column_type: 'Check' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
    { column_name: 'vendor_contact', label: 'Vendor contact', column_type: 'Reference', reference_table: 'Person' },
    { column_name: 'vendor', label: 'Vendor', column_type: 'Reference', reference_table: VENDOR.name },
  ] })
  const reader = await createUserWithRole(admin, createUser, { role: ROLE, table: [VENDOR.name, VISIT.name], can_read: true, can_create: true, ...grant }, { fullName: 'Ravi Made-Up' })
  const other = await createUser({ roles: [ROLE], fullName: 'Selvi Made-Up' })
  await reader.post(VENDOR.url, { row_id: 'v1', title: 'Made-up Mills' })
  await other.post(VENDOR.url, { row_id: 'v2', title: 'Invented Looms' })
  await reader.post(VISIT.url, { row_id: 's1', note: 'secret-note-one', vendor: 'v1' })
  await reader.post(VISIT.url, { row_id: 's2', note: 'secret-note-two', vendor: 'v2' })
  await other.post(VISIT.url, { row_id: 's3', note: 'secret-note-three', vendor: 'v1', host: reader.user })
  await other.post(VISIT.url, { row_id: 's4', note: 'secret-note-four', vendor: 'v2', is_shared: true })
  await admin.post(VISIT.url, { row_id: 's5', note: 'secret-note-five' })
  await admin.put(`${VENDOR.defUrl}/row_rule`, { row_rule: { kind: 'own' } })
  await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: rule })
  return { reader, other }
}

const check = (admin: TestClient, person: TestClient | string, table = VISIT.name) =>
  admin.get<AccessCheck>(`/api/access/check?person=${encodeURIComponent(typeof person === 'string' ? person : person.user!)}&table=${encodeURIComponent(table)}`)
/** What the person's own list gives: the rows a list counts for them. */
const listed = async (client: TestClient, table = VISIT) => (await client.get<{ total: number }>(table.listUrl({ limit_page_length: 1 }))).total
const stepOf = (answer: AccessCheck, key: CheckStep['key']) => answer.steps.find((found) => found.key === key)!
const states = (answer: AccessCheck) => Object.fromEntries(answer.steps.map((found) => [found.key, found.state]))
const rows = (answer: AccessCheck) => Object.fromEntries(answer.steps.map((found) => [found.key, found.rows]))
const text = (words: CheckStep['words']) => words.map((word) => (typeof word === 'string' ? word : word.record.name)).join('')

afterEach(removeScopedFolders)

describe('#1466 Check access: who may ask, and what the answer carries', () => {
  test('only a System Manager is answered, for a person and a Table that exist', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    await expectRefused(reader.get(`/api/access/check?person=${reader.user}&table=${encodeURIComponent(VISIT.name)}`), 403, 'System Manager')
    await expectRefused(admin.get('/api/access/check?table=Role'), 417, 'Choose a person')
    await expectRefused(admin.get(`/api/access/check?person=${reader.user}`), 417, 'Choose a Table')
    await expectRefused(check(admin, 'psn_nobody'), 404, 'No person')
    await expectRefused(check(admin, reader, 'Ck No Such Table'), 404)
  })

  test('the steps come in the order the server applies them, with counts and reasons and never a row', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    const answer = await check(admin, reader)
    expect(answer.steps.map((found) => found.key)).toEqual([...CHECK_STEPS])
    expect(answer.steps.map((found) => found.title)).toEqual(['Signed in', 'Reaches the Table', 'Row rule: every row', 'Data Scope', 'App policy', 'Shared with them'])
    expect(answer).toMatchObject({ person: { id: reader.user, name: 'Ravi Made-Up' }, table: { name: VISIT.name, label: VISIT.name, app: null }, total: 5, reads: 5, shared: 0, stopped_at: null,
      can: { change: false, create: true, delete: false }, view_as: false })
    expect(states(answer)).toEqual({ signed_in: 'passes', reaches: 'passes', rule: 'passes', data_scope: 'not_applying', policy: 'not_applying', shared: 'not_applying' })
    expect(rows(answer)).toEqual({ signed_in: null, reaches: 5, rule: 5, data_scope: 5, policy: 5, shared: 0 })
    expect(text(stepOf(answer, 'reaches').words)).toBe(`Reads through ${ROLE}. Can create. Cannot change or delete.`)
    // where the role comes from: who gave it, and when
    expect(text(stepOf(answer, 'reaches').source)).toMatch(new RegExp(`^${ROLE}: given by .+, \\d{2}-[A-Z][a-z]{2}-\\d{4}\\.$`))
    expect(stepOf(answer, 'reaches').words).toContainEqual({ record: { table: 'Role', row: ROLE, name: ROLE } })
    // who set the rule: the Access Log's last entry for it
    expect(text(stepOf(answer, 'rule').source)).toMatch(/^Set on this instance by .+, \d{2}-[A-Z][a-z]{2}-\d{4}\.$/)
    for (const secret of ['secret-note', 'Made-up Mills', 's1', 'v1']) expect(JSON.stringify(answer)).not.toContain(secret)
    expect(await listed(reader)).toBe(5)
  })

  test('a viewer who may view as the person is told so', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    expect((await checkAccess(reader.user, VISIT.name, admin.user!, async () => true)).view_as).toBe(true)
    // the administrator is no View As Tester here
    expect((await check(admin, reader)).view_as).toBe(false)
  })
})

describe('#1466 Check access: the answer is what the person\'s list gives, on every kind of rule', () => {
  test.for<[string, Rule, number, string]>([
    ['own', { kind: 'own' }, 2, 'The rows they created.'],
    ['own, and named in a column', { kind: 'own', columns: ['host'] }, 3, 'The rows they created, and those naming them in Host.'],
    ['through another Table', { kind: 'through', column: 'vendor' }, 2, `The rows whose Vendor is a ${VENDOR.name} row they can read.`],
    ['a role that reads every row', { kind: 'own', whole_for: [ROLE] }, 5, `Every row: they hold ${ROLE}, which this rule gives every row.`],
  ])('%s', async ([, rule, expected, words], { admin, createUser }) => {
    const { reader } = await world(admin, createUser, rule)
    const answer = await check(admin, reader)
    expect(answer.reads).toBe(expected)
    expect(answer.reads).toBe(await listed(reader))
    expect(rows(answer)).toMatchObject({ reaches: 5, rule: expected, data_scope: expected, policy: expected })
    expect(text(stepOf(answer, 'rule').words)).toBe(words)
    expect(answer).toMatchObject({ total: 5, stopped_at: null })
  })

  test.for<[string, Rule, string]>([
    ['no rule yet', null, 'Closed: no rule yet. Only System Managers read its rows.'],
    ['administrators', { kind: 'administrators' }, 'Only System Managers read its rows.'],
  ])('%s stops the person at the rule, and the steps after it are not counted', async ([, rule, words], { admin, createUser }) => {
    const { reader } = await world(admin, createUser, rule)
    const answer = await check(admin, reader)
    expect(answer).toMatchObject({ reads: 0, stopped_at: 'rule', total: 5 })
    expect(await listed(reader)).toBe(0)
    expect(states(answer)).toEqual({ signed_in: 'passes', reaches: 'passes', rule: 'stops', data_scope: 'not_reached', policy: 'not_reached', shared: 'not_applying' })
    expect(rows(answer)).toMatchObject({ reaches: 5, rule: null, data_scope: null, policy: null })
    expect(text(stepOf(answer, 'rule').words)).toBe(words)
  })

  test('their places: the rows within the places the org chart gives them', async ({ admin, createUser }) => {
    await installed(admin)
    const reader = await createUser({ roles: ['Answer Reader'] })
    await withPlaces(NORTH_AND_SOUTH_KIDS, async () => {
      const answer = await check(admin, reader, ANSWER)
      const mine = (await reader.get<{ total: number }>(`/api/table/${encodeURIComponent(ANSWER)}?limit_page_length=1`)).total
      expect(answer.reads).toBe(3)
      expect(answer.reads).toBe(mine)
      expect(stepOf(answer, 'rule')).toMatchObject({ title: 'Row rule: their places', state: 'passes', rows: 3 })
      expect(text(stepOf(answer, 'rule').words)).toBe('Their places on the org chart: North; South kids. Also the rows they created.')
      expect(text(stepOf(answer, 'rule').source)).toBe('Set by the Scoped Table proof app.')
      expect(answer.table.app).toEqual({ name: 'scopedproof', title: 'Scoped Table proof' })
    })
    await withPlaces([], async () => {
      const answer = await check(admin, reader, ANSWER)
      expect(answer.reads).toBe(0)
      expect(text(stepOf(answer, 'rule').words)).toBe('The org chart gives them no place this Table is read by, so only the rows they created.')
    })
  })

  test('a grant for the rows they created only narrows at the grant', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' }, { own_rows_only: true })
    const answer = await check(admin, reader)
    expect(answer.reads).toBe(2)
    expect(answer.reads).toBe(await listed(reader))
    expect(rows(answer)).toMatchObject({ reaches: 2, rule: 2 })
    expect(text(stepOf(answer, 'reaches').words)).toBe(`Reads through ${ROLE}, a grant for the rows they created only. Can create. Cannot change or delete.`)
    // the rule gives every row, but of the rows the grant left: it does not read as every row of the Table
    expect(text(stepOf(answer, 'rule').words)).toBe('No further narrowing: every row the grant leaves, which is the rows they created.')
    // so too a rule that gives their role every row
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'own', columns: ['host'], whole_for: [ROLE] } })
    const whole = await check(admin, reader)
    expect(whole.reads).toBe(2)
    expect(text(stepOf(whole, 'rule').words)).toBe(`No further narrowing: they hold ${ROLE}, which this rule gives every row, so every row the grant leaves: the rows they created.`)
  })

  test('their places name the rows they are, as links, where the Table\'s column links to a Table', async ({ admin, createUser }) => {
    await installed(admin)
    await makeTable(admin, { name: 'Ck Store', id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: ['title'] })
    await admin.post('/api/save_row', { table: 'Ck Store', row: { row_id: 'N1', title: 'Made-up North Store' } })
    await makeTable(admin, { name: 'Ck Shelf', id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: ['title', { column_name: 'store', label: 'Store', column_type: 'Reference', reference_table: 'Ck Store' }] })
    await admin.put(`${tableRef('Ck Shelf').defUrl}/row_rule`, { row_rule: { kind: 'places', columns: { store: 'store' } } })
    const reader = await createUserWithRole(admin, createUser, { role: ROLE, table: 'Ck Shelf', can_read: true })
    await withPlaces([{ label: 'North', filters: { store: ['N1'] } }, { label: 'Elsewhere', filters: { store: ['no-such-store'] } }], async () => {
      const words = stepOf(await check(admin, reader, 'Ck Shelf'), 'rule').words
      expect(text(words)).toBe('Their places on the org chart: North (Made-up North Store); Elsewhere. Also the rows they created.')
      expect(words).toContainEqual({ record: { table: 'Ck Store', row: 'N1', name: 'Made-up North Store' } })
    })
  })

  test('no grant stops the person at the Table', async ({ admin, createUser }) => {
    await world(admin, createUser, { kind: 'all' })
    const stranger = await createUser({})
    const answer = await check(admin, stranger)
    expect(answer).toMatchObject({ reads: 0, stopped_at: 'reaches', total: 5, can: { change: false, create: false, delete: false } })
    expect(states(answer)).toEqual({ signed_in: 'passes', reaches: 'stops', rule: 'not_reached', data_scope: 'not_reached', policy: 'not_reached', shared: 'not_applying' })
    expect(text(stepOf(answer, 'reaches').words)).toBe('No role they hold has a read grant on this Table.')
    await expectRefused(stranger.get(VISIT.url), 403)
  })

  test('a person who is turned off stops at signing in', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    await sql`update person set enabled = false where row_id = ${reader.user!}`
    const answer = await check(admin, reader)
    expect(answer).toMatchObject({ reads: 0, stopped_at: 'signed_in', total: 5 })
    expect(states(answer)).toMatchObject({ signed_in: 'stops', reaches: 'not_reached', shared: 'not_reached' })
    expect(text(stepOf(answer, 'signed_in').words)).toBe('Turned off: this person cannot sign in.')
  })

  test('a System Manager reads every row: no rule or Data Scope narrows them', async ({ admin, createUser }) => {
    await world(admin, createUser, { kind: 'own' })
    const manager = await createUser({ roles: ['System Manager'] })
    const answer = await check(admin, manager)
    expect(answer).toMatchObject({ reads: 5, total: 5, can: { change: true, create: true, delete: true } })
    expect(answer.reads).toBe(await listed(manager))
    expect(states(answer)).toMatchObject({ reaches: 'passes', rule: 'not_applying', data_scope: 'not_applying' })
    expect(text(stepOf(answer, 'reaches').words)).toBe('A System Manager reaches every Table. Can change, create and delete.')
  })
})

describe('#1466 Check access: Data Scope, an app policy and shares', () => {
  test('a Data Scope narrows on top of the rule, and says who set it', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'own', columns: ['host'] })
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: reader.user, allow_table: VENDOR.name, for_value: 'v1' } })
    const answer = await check(admin, reader)
    // s1 and s3 are at v1; s2 is at v2, which the limit keeps from them although they wrote it
    expect(answer.reads).toBe(2)
    expect(answer.reads).toBe(await listed(reader))
    expect(rows(answer)).toMatchObject({ rule: 3, data_scope: 2, policy: 2 })
    expect(stepOf(answer, 'data_scope').state).toBe('passes')
    expect(text(stepOf(answer, 'data_scope').words)).toBe('Limited to rows whose Vendor is one of 1 row they are limited to. It applies on top of the rule, to rows that name them too.')
    expect(text(stepOf(answer, 'data_scope').source)).toMatch(/^Set by .+\.$/)
    // whoever set the limit and whoever gave the role are records, not words
    expect(stepOf(answer, 'data_scope').source).toContainEqual({ record: { table: 'Person', row: 'Administrator', name: 'Administrator' } })
    expect(stepOf(answer, 'reaches').source).toContainEqual({ record: { table: 'Person', row: 'Administrator', name: 'Administrator' } })
    expect(stepOf(answer, 'rule').source).toContainEqual({ record: { table: 'Person', row: 'Administrator', name: 'Administrator' } })
    // a limit a service account set names it as a link to its record; one nobody is recorded as setting is the system's
    const account = await admin.post<{ row_id: string }>('/api/service_accounts', { label: 'ck-importer', roles: [] })
    await sql`update data_scope set created_by = ${account.row_id} where person = ${reader.user!}`
    const byAccount = stepOf(await check(admin, reader), 'data_scope').source
    expect(text(byAccount)).toBe('Set by Automation (ck importer).')
    expect(byAccount).toContainEqual({ record: { table: 'Service Account', row: account.row_id, name: 'Automation (ck importer)' } })
    await sql`update data_scope set created_by = 'psn_nobodyatall' where person = ${reader.user!}`
    expect(text(stepOf(await check(admin, reader), 'data_scope').source)).toBe('Set by the system.')
    await sql`update data_scope set created_by = 'Administrator' where person = ${reader.user!}`
    // a limit on the Table's own rows
    await admin.post('/api/save_row', { table: 'Data Scope', row: { person: reader.user, allow_table: VISIT.name, for_value: 's1' } })
    const own = await check(admin, reader)
    expect(own.reads).toBe(1)
    expect(own.reads).toBe(await listed(reader))
    expect(text(stepOf(own, 'data_scope').words)).toContain('1 row of this Table and rows whose Vendor')
  })

  test('a Table read only within a Data Scope gives no rows to someone with none', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    await sql`update table_def set scope_on = ${['vendor']}, scope_required = true where name = ${VISIT.name}`
    invalidateMeta(VISIT.name)
    const answer = await check(admin, reader)
    expect(answer.reads).toBe(0)
    expect(answer.reads).toBe(await listed(reader))
    expect(text(stepOf(answer, 'data_scope').words)).toBe(`This Table is read only within a Data Scope, and they have none on ${VENDOR.name}.`)
  })

  test('an app policy lets in its roles only, and leaves them the rows it says', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    const policy = async (value: Record<string, unknown>) => {
      await sql`update table_def set access_policy = ${sql.json({ version: 1, ...value })} where name = ${VISIT.name}`
      invalidateMeta(VISIT.name)
    }
    await policy({ roles: ['Ck Member'] })
    const out = await check(admin, reader)
    expect(out).toMatchObject({ reads: 0, stopped_at: 'reaches' })
    expect(text(stepOf(out, 'reaches').words)).toBe('The app’s access policy lets in only those holding Ck Member, and they hold none of them.')
    await expectRefused(reader.get(VISIT.url), 403)

    await policy({ roles: [ROLE] })
    const whole = await check(admin, reader)
    expect(whole.reads).toBe(5)
    expect(text(stepOf(whole, 'policy').words)).toBe(`Lets them in: they hold ${ROLE}. It keeps no row from those it lets in.`)

    await policy({ roles: [ROLE], shared_column: 'is_shared' })
    const narrowed = await check(admin, reader)
    // their own s1 and s2, and s4, which is marked Shared
    expect(narrowed.reads).toBe(3)
    expect(narrowed.reads).toBe(await listed(reader))
    expect(rows(narrowed)).toMatchObject({ reaches: 5, rule: 5, data_scope: 5, policy: 3 })
    expect(text(stepOf(narrowed, 'policy').words)).toBe(`Lets them in: they hold ${ROLE}. It leaves them the rows marked Shared and the rows they created.`)
  })

  test('a row shared with them is counted apart: it opens by its link, and is not in their list', async ({ admin, createUser }) => {
    // the rule names a column that is empty on s5: a row the rule says nothing of is still one they do not read
    const { reader } = await world(admin, createUser, { kind: 'own', columns: ['vendor_contact'] })
    // s5 is not theirs by the rule; s1 is, so sharing it adds nothing
    for (const share_name of ['s5', 's1']) await admin.post('/api/save_row', { table: 'Share', row: { share_table: VISIT.name, share_name, person: reader.user, read: true } })
    const answer = await check(admin, reader)
    expect(answer).toMatchObject({ reads: 2, shared: 1 })
    expect(answer.reads).toBe(await listed(reader))
    expect(stepOf(answer, 'shared')).toMatchObject({ state: 'passes', rows: 1 })
    expect(text(stepOf(answer, 'shared').words)).toBe('1 more row shared with them directly: they open by their link, and are not in the list.')
    expect(await reader.get(VISIT.rowUrl('s5'))).toMatchObject({ row_id: 's5' })
    // a share reaches past a closed Table and a missing grant too
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: null })
    expect(await check(admin, reader)).toMatchObject({ reads: 0, shared: 2, stopped_at: 'rule' })
    expect(await reader.get(VISIT.rowUrl('s5'))).toMatchObject({ row_id: 's5' })
    const stranger = await createUser({})
    await admin.post('/api/save_row', { table: 'Share', row: { share_table: VISIT.name, share_name: 's5', person: stranger.user, read: true } })
    const outside = await check(admin, stranger)
    expect(outside).toMatchObject({ reads: 0, shared: 1, stopped_at: 'reaches' })
    expect(stepOf(outside, 'shared')).toMatchObject({ state: 'passes', rows: 1 })
    expect(await stranger.get(VISIT.rowUrl('s5'))).toMatchObject({ row_id: 's5' })
  })
})

describe('#1466 Check access: where each step comes from', () => {
  test('a role given to everyone, a second role, and an app\'s role that comes with one of theirs', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    // a second role with a read grant, which System Settings gives everyone who signs in
    await grantRole(admin, { table: VISIT.name, role: 'Ck Everyone', can_read: true })
    await sql`insert into single_value (table_name, field, value) values ('System Settings', 'everyone_roles', 'Ck Everyone')
      on conflict (table_name, field) do update set value = excluded.value`
    const answer = await check(admin, reader)
    expect(text(stepOf(answer, 'reaches').words)).toBe(`Reads through Ck Everyone and ${ROLE}. Can create. Cannot change or delete.`)
    expect(text(stepOf(answer, 'reaches').source)).toMatch(new RegExp(`^${ROLE}: given by .+\\. Ck Everyone: given to everyone who signs in\\.$`))
    // an app's role bound to a role of theirs
    await installed(admin)
    await admin.post('/api/save_row', { table: 'App Role Binding', row: { app: 'scopedproof', app_role: 'Answer Reader', bound_role: ROLE } })
    await withPlaces([], async () => {
      const bound = await check(admin, reader, ANSWER)
      expect(text(stepOf(bound, 'reaches').words)).toMatch(/^Reads through Answer Reader\./)
      expect(text(stepOf(bound, 'reaches').source)).toBe(`Answer Reader: an app role that comes with their role ${ROLE}.`)
    })
  })

  test('a rule no one is recorded as setting says only that it is this instance\'s', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    await sql`delete from access_log where operation = 'set_row_rule' and ref_table = ${VISIT.name}`
    expect(text(stepOf(await check(admin, reader), 'rule').source)).toBe('Set on this instance.')
  })

  test('a policy that reads a row as another row is read says so', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'all' })
    await admin.put(`${VENDOR.defUrl}/row_rule`, { row_rule: { kind: 'all' } })
    await sql`update table_def set access_policy = ${sql.json({ version: 1, roles: [ROLE], shared_column: 'is_shared' })} where name = ${VENDOR.name}`
    await sql`update table_def set access_policy = ${sql.json({ version: 1, roles: [ROLE], inherit_column: 'vendor' })} where name = ${VISIT.name}`
    for (const name of [VENDOR.name, VISIT.name]) invalidateMeta(name)
    const answer = await check(admin, reader)
    expect(text(stepOf(answer, 'policy').words)).toBe(`Lets them in: they hold ${ROLE}. Under it, a row is read as its Vendor is.`)
    expect(answer.reads).toBe(await listed(reader))
  })
})

describe('#1466 Check access: Tables whose rows are not counted', () => {
  test('a count that takes too long says so instead of holding the answer', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'own' })
    const slow = vi.spyOn(counts, 'withinTime').mockResolvedValue(null)
    try {
      const answer = await checkAccess(reader.user, VISIT.name, admin.user!, async () => false)
      expect(answer).toMatchObject({ total: null, reads: null, shared: null, stopped_at: null })
      for (const key of ['reaches', 'rule', 'data_scope', 'policy', 'shared'] as const) expect(stepOf(answer, key)).toMatchObject({ rows: null, uncounted: 'slow' })
      expect(text(stepOf(answer, 'shared').words)).toBe('Shares were not counted.')
    } finally { slow.mockRestore() }
  })

  test('all the counts of a check share one length of time: six slow counts take the time of one', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'own' })
    // every count is slow: it runs for as long as it is given, and is then cancelled
    const given: number[] = []
    const slow = vi.spyOn(counts, 'withinTime').mockImplementation(async (_query, ms) => {
      given.push(ms)
      await new Promise((done) => setTimeout(done, ms))
      return null
    })
    try {
      const began = Date.now()
      const answer = await checkAccess(reader.user, VISIT.name, admin.user!, async () => false)
      const took = Date.now() - began
      // total, after the grant, the rule, Data Scope, the whole, and shares
      expect(given).toHaveLength(6)
      for (const ms of given) expect(ms).toBeLessThanOrEqual(CHECK_BUDGET_MS)
      expect(took).toBeGreaterThanOrEqual(CHECK_BUDGET_MS - 600)
      expect(took).toBeLessThan(CHECK_BUDGET_MS + 1_000)
      expect(answer).toMatchObject({ total: null, reads: null, stopped_at: null })
      for (const key of ['reaches', 'rule', 'data_scope', 'policy'] as const) expect(stepOf(answer, key)).toMatchObject({ rows: null, uncounted: 'slow' })
    } finally { slow.mockRestore() }
  })

  test('one slow count does not keep the others from being counted', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'own', columns: ['host'] })
    const real = counts.withinTime
    let asked = 0
    // the first count asked for (every row of the Table) is the slow one
    const slow = vi.spyOn(counts, 'withinTime').mockImplementation(async (query, ms) => {
      if (asked++ > 0) return real(query, ms)
      await new Promise((done) => setTimeout(done, 300))
      return null
    })
    try {
      const answer = await checkAccess(reader.user, VISIT.name, admin.user!, async () => false)
      // whichever count that was is not counted; every other is
      const counted = [answer.total, ...(['reaches', 'rule', 'data_scope', 'policy', 'shared'] as const).map((key) => stepOf(answer, key).rows)]
      expect(counted.filter((n) => n === null)).toHaveLength(1)
      expect(counted.filter((n) => n !== null).every((n) => [5, 3, 0].includes(n!))).toBe(true)
    } finally { slow.mockRestore() }
  })

  test('a check or a preview that fails leaves no count running behind it', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'own' })
    let begun = 0
    let ended = 0
    // the first count asked for fails at once; the others are still running then
    const broken = vi.spyOn(counts, 'withinTime').mockImplementation(async () => {
      if (begun++ === 0) throw new Error('the database went away')
      await new Promise((done) => setTimeout(done, 150))
      ended++
      return null
    })
    try {
      await expect(checkAccess(reader.user, VISIT.name, admin.user!, async () => false)).rejects.toThrow('the database went away')
      expect(begun).toBe(6)
      expect(ended).toBe(5)
      begun = ended = 0
      await expect(previewAccess(VISIT.name, {}, admin.user!)).rejects.toThrow('the database went away')
      // the Table's total, and the rows of each of the two people who reach it
      expect(begun).toBe(3)
      expect(ended).toBe(2)
    } finally { broken.mockRestore() }
  })

  test('a count asked for after the time is spent is not run', async () => {
    const slow = vi.spyOn(counts, 'withinTime')
    try {
      const count = counterWithin(0)
      expect(await count('person', sql`true`)).toBeNull()
      expect(slow).not.toHaveBeenCalled()
    } finally { slow.mockRestore() }
  })

  test('a Settings Table has one row: read whole or not at all', async ({ admin, createUser }) => {
    const SETTINGS = tableRef('Ck Settings')
    await makeTable(admin, { name: SETTINGS.name, kind: 'settings', row_rule: { kind: 'all' }, columns: ['opening_hour'] })
    const reader = await createUserWithRole(admin, createUser, { role: ROLE, table: SETTINGS.name, can_read: true })
    const open = await check(admin, reader, SETTINGS.name)
    expect(open).toMatchObject({ total: null, reads: null, stopped_at: null })
    expect(stepOf(open, 'reaches')).toMatchObject({ state: 'passes', rows: null, uncounted: 'outside' })
    expect(states(open)).toMatchObject({ rule: 'passes', data_scope: 'not_applying', policy: 'not_applying', shared: 'not_applying' })
    expect(text(stepOf(open, 'data_scope').words)).toBe('A Settings Table has one row.')
    await admin.put(`${SETTINGS.defUrl}/row_rule`, { row_rule: { kind: 'administrators' } })
    const closed = await check(admin, reader, SETTINGS.name)
    expect(closed).toMatchObject({ reads: 0, stopped_at: 'rule' })
    expect(states(closed)).toMatchObject({ rule: 'stops', data_scope: 'not_reached' })
    await admin.put(`${SETTINGS.defUrl}/row_rule`, { row_rule: null })
    expect(text(stepOf(await check(admin, reader, SETTINGS.name), 'rule').words)).toBe('Closed: no rule yet. Only System Managers read its rows.')
    // a System Manager is not narrowed
    const manager = await createUser({ roles: ['System Manager'] })
    expect(states(await check(admin, manager, SETTINGS.name))).toMatchObject({ reaches: 'passes', rule: 'not_applying' })
    // no grant: stopped at the Table, with no row of its own to share
    const stranger = await createUser({})
    expect(await check(admin, stranger, SETTINGS.name)).toMatchObject({ stopped_at: 'reaches', shared: null })
  })

  test('a view is checked as its base, and a Sub-table is not checked on its own', async ({ admin, createUser }) => {
    const { reader } = await world(admin, createUser, { kind: 'own' })
    await admin.post('/api/table_def', { name: 'Ck Recent Visits', kind: 'view', view_of: VISIT.name, view_filters: [['note', '!=', 'x']] })
    expect(await check(admin, reader, 'Ck Recent Visits')).toMatchObject({ table: { name: VISIT.name }, reads: 2 })
    await makeTable(admin, { name: 'Ck Visit Item', kind: 'sub_table', columns: ['what'] })
    await expectRefused(check(admin, reader, 'Ck Visit Item'), 417, 'is a Sub-table')
  })
})

describe('#1466 what a rule gives, before it is saved', () => {
  const preview = (admin: TestClient, rule?: unknown, table = VISIT) =>
    admin.get<AccessPreview>(`${table.defUrl}/access/preview${rule === undefined ? '' : `?row_rule=${encodeURIComponent(JSON.stringify(rule))}`}`)

  test('each person who reaches the Table, with the rows the rule as chosen would give them; nothing is stored', async ({ admin, createUser }) => {
    const { reader, other } = await world(admin, createUser, { kind: 'all' })
    await expectRefused(reader.get(`${VISIT.defUrl}/access/preview`), 403, 'System Manager')
    const saved = await preview(admin)
    expect(saved).toEqual({ problem: null, total: 5, more: false, people: [
      { id: reader.user, name: 'Ravi Made-Up', detail: null, through: [ROLE], rows: 5 }, { id: other.user, name: 'Selvi Made-Up', detail: null, through: [ROLE], rows: 5 }] })
    const tried = await preview(admin, { kind: 'own', columns: ['host'] })
    expect(tried.people.map((person) => person.rows)).toEqual([3, 2])
    expect((await preview(admin, null)).people.map((person) => person.rows)).toEqual([0, 0])
    // the rule as saved is untouched, and the reader still reads every row
    expect((await sql`select row_rule from table_def where name = ${VISIT.name}`)[0]!.row_rule).toEqual({ kind: 'all' })
    expect(await listed(reader)).toBe(5)
    // once saved, each person's list gives what the preview said
    await admin.put(`${VISIT.defUrl}/row_rule`, { row_rule: { kind: 'own', columns: ['host'] } })
    expect([await listed(reader), await listed(other)]).toEqual([3, 2])
    for (const secret of ['secret-note', 's1']) expect(JSON.stringify(tried)).not.toContain(secret)
  })

  test('two people of one name are told apart, as the person picker tells them apart', async ({ admin, createUser }) => {
    await world(admin, createUser, { kind: 'all' })
    const first = await createUser({ roles: [ROLE], fullName: 'Kumar', email: 'kumar.one@example.test' })
    const second = await createUser({ roles: [ROLE], fullName: 'Kumar', email: 'kumar.two@example.test' })
    const picked = async (id: string) => (await admin.get<{ people: { row_id: string; label: string }[] }>(`/api/people/pick?ids=${id}`)).people
    const kumars = (await preview(admin)).people.filter((person) => person.name === 'Kumar')
    expect(kumars.map((person) => person.id).sort()).toEqual([first.user, second.user].sort())
    expect(new Set(kumars.map((person) => person.detail)).size).toBe(2)
    // the same words the picker offers each by, and the check names them by
    for (const kumar of kumars) {
      expect(await picked(kumar.id)).toEqual([{ row_id: kumar.id, label: `Kumar · ${kumar.detail}` }])
      expect((await check(admin, kumar.id)).person).toEqual({ id: kumar.id, name: 'Kumar', detail: kumar.detail })
    }
    // someone whose name is theirs alone is named by it and nothing more
    const { reader } = { reader: (await preview(admin)).people.find((person) => person.name === 'Ravi Made-Up')! }
    expect(await picked(reader.id)).toEqual([{ row_id: reader.id, label: 'Ravi Made-Up' }])
    expect((await check(admin, reader.id)).person.detail).toBeNull()
    // someone the picker never offers is not answered for
    expect(await picked('Administrator')).toEqual([])
    // and a person is read as the viewer: someone who may not read Person is told nothing
    const outsider = await createUser({})
    await expectRefused(outsider.get(`/api/people/pick?ids=${first.user}`), 403)
  })

  test('a rule the Table cannot take is said, not counted', async ({ admin, createUser }) => {
    await world(admin, createUser, { kind: 'all' })
    expect(await preview(admin, { kind: 'own', columns: ['note'] })).toMatchObject({ problem: expect.stringContaining('note'), people: [] })
    expect(await preview(admin, { kind: 'no such kind' })).toMatchObject({ problem: expect.any(String), people: [] })
    await expectRefused(admin.get(`${VISIT.defUrl}/access/preview?row_rule=%7Bnot-json`), 417, 'row_rule must be JSON')
  })

  test('a few people only; a role everyone holds, an app\'s Table and a Table with no grant', async ({ admin, createUser }) => {
    await world(admin, createUser, { kind: 'all' })
    for (let i = 0; i < PREVIEW_PEOPLE; i++) await createUser({ roles: [ROLE], fullName: `Made-Up Person ${i}` })
    const many = await preview(admin)
    expect(many.people).toHaveLength(PREVIEW_PEOPLE)
    expect(many.more).toBe(true)
    // a System Manager is not listed: no rule narrows them
    const manager = await createUser({ roles: ['System Manager', ROLE], fullName: 'Aaa Made-Up Manager' })
    expect((await preview(admin)).people.map((person) => person.id)).not.toContain(manager.user)
    // someone who holds the role but whom the app's policy keeps out does not reach the Table
    await sql`update table_def set access_policy = ${sql.json({ version: 1, roles: ['Ck Member'] })} where name = ${VISIT.name}`
    invalidateMeta(VISIT.name)
    expect((await preview(admin)).people).toEqual([])
    // no grant: no one to count for
    await makeTable(admin, { name: 'Ck Bare', row_rule: { kind: 'all' }, columns: ['title'] })
    expect(await preview(admin, undefined, tableRef('Ck Bare'))).toEqual({ problem: null, total: 0, people: [], more: false })
    // a grant to everyone who signs in: people are taken as they come
    await grantRole(admin, { table: 'Ck Bare', role: 'All', can_read: true })
    expect((await preview(admin, undefined, tableRef('Ck Bare'))).people.length).toBeGreaterThan(0)
    // a Settings Table has no rows to count
    await makeTable(admin, { name: 'Ck Settings', kind: 'settings', row_rule: { kind: 'all' }, columns: ['opening_hour'] })
    expect(await preview(admin, undefined, tableRef('Ck Settings'))).toEqual({ problem: null, total: null, people: [], more: false })
  })
})
