// View as (#1222) by real reads and writes on the platform: a View As Tester sees Dash as another
// person does, and changes nothing while viewing; an Act As Tester (#1469) works as the person, marked.
// Made-up people and stores.
import type { CreateUserFn, TestClient } from '@featherbase/app-test-kit'
import { makeClient } from '@featherbase/app-test-kit'
import { describe, expect } from 'vitest'
import { test as pgTest } from '@featherbase/app-test-kit'
import { sandboxRequest } from '@featherbase/app-test-kit'
import { tableRelation } from '@featherbase/app-test-kit'
import { sql } from '@featherbase/app-test-kit'
import { issueSession } from '@featherbase/app-test-kit'
import { sweepExpiredViewAs } from '@featherbase/app-test-kit'
import { APP_DIR, REPORT_ROWS, createCoreTables, installApp, pinned, saveRow } from './helpers'

const test = pgTest.extend<{ admin: TestClient; createUser: CreateUserFn }>({
  admin: async ({ admin }, use) => use(pinned(admin)),
  createUser: async ({ createUser }, use) => use(async options => pinned(await createUser(options))),
})
process.env.MOTHERDUCK_TOKEN = 'made-up-token'
void APP_DIR

const TESTER = 'View As Tester'
const json = { 'content-type': 'application/json' }
const call = (client: TestClient, kind: 'app_actions' | 'app_reads', name: string, payload: Record<string, unknown>) =>
  client.fetch(`/api/${kind}/dash/${name}`, { method: 'POST', headers: json, body: JSON.stringify(kind === 'app_actions' ? { idempotencyKey: crypto.randomUUID(), payload } : { payload }) })
async function ok<T>(sent: Response | Promise<Response>): Promise<T> {
  const response = await sent
  const body = await response.text()
  expect([response.status, response.status === 200 ? null : body]).toEqual([200, null])
  return JSON.parse(body) as T
}
async function refused(sent: Response | Promise<Response>, says: string) {
  const response = await sent
  const body = await response.text()
  expect([response.status >= 400, body]).toEqual([true, expect.stringContaining(says)])
}
const reports = (client: TestClient) => ok<{ result: { key: string }[] }>(call(client, 'app_reads', 'reports', {})).then(r => r.result.map(x => x.key))
type Person = { person: string; name: string; code: string | null; jobs: string[] }
type State = { may: boolean; mode?: string; viewing?: Person | null; recent?: Person[]; frequent?: Person[] }
const state = (client: TestClient) => ok<State>(client.fetch('/api/view_as'))
const start = (client: TestClient, person: string) => client.fetch('/api/view_as/start', { method: 'POST', headers: json, body: JSON.stringify({ person }) })
const exit = (client: TestClient) => ok<State>(client.fetch('/api/view_as/exit', { method: 'POST', headers: json, body: '{}' }))
const search = (client: TestClient, q: string) => ok<Person[]>(client.fetch(`/api/view_as/people?q=${encodeURIComponent(q)}`))

async function setup(admin: TestClient, createUser: CreateUserFn) {
  await installApp(admin)
  await createCoreTables(admin)
  const save = (table: string, row: Record<string, unknown>) => saveRow(admin, table, row)
  await save('Site', { code: 'LKS', name: 'Lakeside', is_store: true })
  await save('Site', { code: 'HLV', name: 'Hillview', is_store: true })
  await save('Plant', { plant_code: '9901', plant_type: 'Store', site: 'LKS' })
  await save('Plant', { plant_code: '9902', plant_type: 'Store', site: 'HLV' })
  await save('Section', { row_id: 'LKS-S1', name: 'Sarees', site: 'LKS', status: 'Active' })
  await save('Section', { row_id: 'HLV-S1', name: 'Sarees', site: 'HLV', status: 'Active' })
  await save('Subcategory', { row_id: '010101001', subcategory: 'Silk', subcategory_type: 'Merchandise' })
  await save('Section Subcategory', { section_subcategory_id: 'P1', store: 'LKS', subcategory: '010101001', section: 'LKS-S1', starts_on: '2026-01-01' })
  await save('Section Subcategory', { section_subcategory_id: 'P2', store: 'HLV', subcategory: '010101001', section: 'HLV-S1', starts_on: '2026-01-01' })
  for (const row of REPORT_ROWS) await save('dash.report', row)
  await save('dash.report', { report_key: 'open', report_name: 'Company notices', dive_id: 'made-up-open-dive', filter_shape: 'No filter' })
  const person = (name: string, roles = ['Dash Reader']) => createUser({ email: `${name}@example.test`, roles })
  const people = {
    // The tester also manages report access, so a change they make while viewing would show.
    tester: await person('va-tester', [TESTER, 'Report Access Manager']),
    buyer: await person('va-buyer'), other: await person('va-other'), plain: await person('va-plain'),
    boss: await person('va-boss', ['Dash Reader', 'System Manager']),
  }
  await save('Employee', { employee_code: 'B1', name: 'Meena Example', person: people.buyer.user, status: 'Current' })
  await save('Employee', { employee_code: 'O1', name: 'Kavya Example', person: people.other.user, status: 'Current' })
  await save('Employee', { employee_code: 'S1', name: 'Boss Example', person: people.boss.user, status: 'Current' })
  await save('Job Assignment', { assignment_id: 'JA-B1', employee: 'B1', job: 'Team Leader', site: 'LKS', section: 'LKS-S1', starts_on: '2026-01-01' })
  await save('Job Assignment', { assignment_id: 'JA-O1', employee: 'O1', job: 'Team Leader', site: 'HLV', section: 'HLV-S1', starts_on: '2026-01-01' })
  // Kavya also manages Lakeside: Team Leader at one store and Store Manager at another.
  await save('Job Assignment', { assignment_id: 'JA-O2', employee: 'O1', job: 'Store Manager', site: 'LKS', starts_on: '2026-01-01' })
  await save('Job Assignment', { assignment_id: 'JA-S1', employee: 'S1', job: 'Store Manager', site: 'LKS', starts_on: '2026-01-01' })
  const give = (report: string, to: TestClient) => ok(call(people.tester, 'app_actions', 'give_report', { report, person: to.user }))
  // The tester's own Dash: Company notices. Meena's: Sales versus target, for her section at Lakeside.
  await give('open', people.tester)
  await give('sales', people.buyer)
  await give('sales', people.other)
  return people
}

describe('View as: a tester sees what a person sees', () => {
  test('someone without View As Tester is offered nothing and refused', async ({ admin, createUser }) => {
    const { plain, buyer, boss } = await setup(admin, createUser)
    expect(await state(plain)).toEqual({ may: false })
    await refused(start(plain, buyer.user), 'Only a View As Tester')
    // System Manager is not a View As Tester by default.
    expect(await state(boss)).toEqual({ may: false })
    await refused(start(boss, buyer.user), 'Only a View As Tester')
  })

  test('finds people by name, by code, and by job and site, each with who they are', async ({ admin, createUser }) => {
    const { tester, buyer, other } = await setup(admin, createUser)
    const meena = { person: buyer.user, name: 'Meena Example', code: 'B1', jobs: ['Team Leader · Lakeside'] }
    expect(await search(tester, 'Team Leader Lakeside')).toEqual([meena])
    expect(await search(tester, 'meena')).toEqual([meena])
    expect((await search(tester, 'O1')).map(p => p.person)).toEqual([other.user])
    // Both team leaders, and never the System Manager.
    expect((await search(tester, 'example')).map(p => p.name)).toEqual(['Kavya Example', 'Meena Example'])
  })

  test('reads as the person viewed, and Exit returns the tester to their own view', async ({ admin, createUser }) => {
    const { tester, buyer } = await setup(admin, createUser)
    expect(await reports(tester)).toEqual(['open'])
    await ok(start(tester, buyer.user))
    expect(await reports(tester)).toEqual(['sales'])
    expect((await state(tester)).viewing).toMatchObject({ person: buyer.user, name: 'Meena Example', code: 'B1', jobs: ['Team Leader · Lakeside'] })
    expect((await exit(tester)).viewing).toBeNull()
    expect(await reports(tester)).toEqual(['open'])
  })

  // #1469 (ADR 0028): a change while viewing is refused as read-only. Before, it ran as the tester themself.
  test('a change made while viewing is refused as read-only, made as neither', async ({ admin, createUser }) => {
    const { tester, buyer, other } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    // The tester also manages report access: the give is not made, as the tester or as Meena.
    await refused(call(tester, 'app_actions', 'give_report', { report: 'vendor_sales', person: other.user }), 'View as is read-only')
    const access = sql(await tableRelation('dash.report_access'))
    expect(await sql`select created_by from ${access} where report = 'vendor_sales' and person = ${other.user}`).toEqual([])
    expect((await state(tester)).viewing?.person).toBe(buyer.user)
  })

  // #1469: an Act As Tester finds people and reads as them, as a View As Tester does; what gives access
  // (a report, a role) is refused while acting, whoever the tester is. Acting on sections: my-sections.test.ts.
  test('an Act As Tester reads as the person; giving a report is refused while acting', async ({ admin, createUser }) => {
    const { buyer, other } = await setup(admin, createUser)
    const actor = await createUser({ email: 'aa-actor@example.test', roles: ['Act As Tester', 'Report Access Manager'] })
    expect(await state(actor)).toMatchObject({ may: true, mode: 'act' })
    expect((await search(actor, 'Team Leader Lakeside')).map(p => p.person)).toEqual([buyer.user])
    await ok(start(actor, buyer.user))
    expect(await reports(actor)).toEqual(['sales'])
    // The actor manages report access themself; while acting, a give is refused all the same.
    await refused(call(actor, 'app_actions', 'give_report', { report: 'vendor_sales', person: other.user }), 'This cannot be done while acting as someone')
    const access = sql(await tableRelation('dash.report_access'))
    expect(await sql`select 1 from ${access} where report = 'vendor_sales'`).toEqual([])
  })

  test('cannot view yourself, a System Manager, or someone turned off', async ({ admin, createUser }) => {
    const { tester, boss, other } = await setup(admin, createUser)
    await refused(start(tester, tester.user!), 'You are already yourself')
    await refused(start(tester, boss.user!), 'A System Manager or Administrator cannot be viewed')
    await refused(start(tester, 'Administrator'), 'A built-in account cannot be viewed')
    await sql`update person set enabled = false where row_id = ${other.user}`
    await refused(start(tester, other.user!), 'turned off')
  })

  test('ends by itself when its time is up, and when the tester loses the role', async ({ admin, createUser }) => {
    const { tester, buyer } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    await sql`update view_as_session set expires_at = now() - interval '1 second'`
    // The one request that finds it over says so, so an open page reloads; the next is the tester's own.
    await refused(call(tester, 'app_reads', 'reports', {}), 'View as has ended')
    expect(await reports(tester)).toEqual(['open'])
    // Its end is on the record, under the tester.
    expect(await sql`select "user", reference_name, method from access_log where operation = 'view_as_end'`)
      .toEqual([{ user: tester.user, reference_name: buyer.user, method: 'expired' }])
    await ok(start(tester, buyer.user))
    expect(await reports(tester)).toEqual(['sales'])
    await sql`delete from has_role where parent = ${tester.user} and role = ${TESTER}`
    await refused(call(tester, 'app_reads', 'reports', {}), 'View as has ended')
    expect(await reports(tester)).toEqual(['open'])
    expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
    expect(await sql`select method from access_log where operation = 'view_as_end' order by created_at`).toEqual([{ method: 'expired' }, { method: 'no_longer_allowed' }])
  })

  test('a View as nobody comes back to is ended on the record when its time is up', async ({ admin, createUser }) => {
    const { tester, buyer } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    await sql`update view_as_session set expires_at = now() - interval '5 minutes'`
    // No request from the tester: the instance's own sweep ends it.
    await sweepExpiredViewAs(true)
    const [ended] = await sql`select "user", reference_name, method, scope from access_log where operation = 'view_as_end'`
    expect([ended?.user, ended?.reference_name, ended?.method, String(ended?.scope).startsWith('ended ')]).toEqual([tester.user, buyer.user, 'expired', true])
    // The tester's open page is still told, once, then sees their own view; the end is logged once.
    await refused(call(tester, 'app_reads', 'reports', {}), 'View as has ended')
    expect(await reports(tester)).toEqual(['open'])
    expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
    expect(await sql`select count(*)::int as n from access_log where operation = 'view_as_end'`).toEqual([{ n: 1 }])
  })

  test('turning Dash off ends it, and nobody can start one', async ({ admin, createUser }) => {
    const { tester, buyer } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    await admin.post('/api/set_app_enabled', { name: 'dash', enabled: false })
    await refused(tester.fetch('/api/view_as'), 'View as has ended')
    expect(await state(tester)).toEqual({ may: false })
    expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
    await refused(start(tester, buyer.user), 'Only a View As Tester')
  })

  test('signing out ends it, on the record', async ({ admin, createUser }) => {
    const { tester, buyer } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    expect((await tester.fetch('/api/logout', { method: 'POST', headers: json, body: '{}' })).status).toBeLessThan(300)
    expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
    expect(await sql`select "user", reference_name, method from access_log where operation = 'view_as_end'`)
      .toEqual([{ user: tester.user, reference_name: buyer.user, method: 'sign_out' }])
  })

  test('belongs to one session: the same tester signed in elsewhere sees their own view', async ({ admin, createUser }) => {
    const { tester, buyer } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    const elsewhere = pinned(makeClient({ request: sandboxRequest }, (await issueSession(tester.user!)).token, tester.user))
    expect(await reports(elsewhere)).toEqual(['open'])
    expect(await reports(tester)).toEqual(['sales'])
  })

  test('each start, switch and end is logged under the tester; Recent and Frequently used come from that log', async ({ admin, createUser }) => {
    const { tester, buyer, other } = await setup(admin, createUser)
    await ok(start(tester, buyer.user))
    await ok(start(tester, other.user))
    await ok(start(tester, buyer.user))
    const viewed = await exit(tester)
    expect(await sql`select "user", operation, ref_table, reference_name from access_log where operation like 'view_as%' order by created_at, operation`)
      .toEqual([
        { user: tester.user, operation: 'view_as_start', ref_table: 'Person', reference_name: buyer.user },
        { user: tester.user, operation: 'view_as_switch', ref_table: 'Person', reference_name: other.user },
        { user: tester.user, operation: 'view_as_switch', ref_table: 'Person', reference_name: buyer.user },
        { user: tester.user, operation: 'view_as_end', ref_table: 'Person', reference_name: buyer.user },
      ])
    expect(viewed.recent?.map(p => p.person)).toEqual([buyer.user, other.user])
    expect(viewed.frequent?.map(p => p.person)).toEqual([buyer.user])
    expect(viewed.recent?.[0]).toMatchObject({ code: 'B1', jobs: ['Team Leader · Lakeside'] })
  })
})
