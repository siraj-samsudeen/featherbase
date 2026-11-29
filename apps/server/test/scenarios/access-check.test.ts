// access-check (#1466), what the check answers: the scenarios that say its count is the person's own list, on every
// kind of row rule, with a Data Scope and an app's policy; a count that takes too long; and who is offered View as.
// The screens' scenarios are in apps/web/test/scenarios/access-check.test.tsx. One example runs through them:
// Ravi, who holds "Store Staff", and "Vendor Visits". Every name and row is made up.
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { CreateUserFn, TestClient } from 'feather-testing-postgres'
import { afterEach, describe, expect, vi } from 'vitest'
import { test } from '../pg-test'
import { scenarioFor, type Example } from '../scenario'
import { grantRole, makeTable, tableRef } from '../fixtures'
import { ANSWER, NORTH_AND_SOUTH_KIDS, installed, removeScopedFolders, withPlaces } from '../scoped-proof-app'
import { CHECK_BUDGET_MS, type AccessCheck } from '../../src/access-check'
import { sql } from '../../src/db'
import { invalidateMeta } from '../../src/meta'
import { discoverPackages } from '../../src/runtime-packages'
import * as counts from '../../src/table-counts'

const scenario = scenarioFor(test, 'access-check')
const VENDORS = tableRef('Vendors')
const VISITS = tableRef('Vendor Visits')
const ROLE = 'Store Staff'

const RULES: Record<string, Record<string, unknown> | null> = {
  'every row': { kind: 'all' },
  'their own rows': { kind: 'own' },
  'their own rows and those naming them': { kind: 'own', columns: ['host'] },
  'the rows of a vendor they can read': { kind: 'through', column: 'vendor' },
  'every row for the role "Store Staff"': { kind: 'own', whole_for: [ROLE] },
  'System Managers only': { kind: 'administrators' },
  'no rule yet': null,
}

/** "Vendor Visits" with 5 visits: Ravi wrote 2 (one at his own vendor), is the Host of 1 more (at his vendor), and
 *  2 are neither his nor name him. He reads the vendors he made only. */
async function visits(admin: TestClient, createUser: CreateUserFn, rule: Record<string, unknown> | null) {
  await makeTable(admin, { name: VENDORS.name, id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: ['title'] })
  await makeTable(admin, { name: VISITS.name, id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: [
    { column_name: 'is_shared', label: 'Shared', column_type: 'Check' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
    { column_name: 'vendor', label: 'Vendor', column_type: 'Reference', reference_table: VENDORS.name },
  ] })
  await grantRole(admin, { role: ROLE, table: [VENDORS.name, VISITS.name], can_read: true, can_create: true })
  const ravi = await createUser({ roles: [ROLE], fullName: 'Ravi' })
  const selvi = await createUser({ roles: [ROLE], fullName: 'Selvi' })
  await ravi.post(VENDORS.url, { row_id: 'mills', title: 'Made-up Mills' })
  await selvi.post(VENDORS.url, { row_id: 'looms', title: 'Invented Looms' })
  await ravi.post(VISITS.url, { row_id: 'visit-1', vendor: 'mills' })
  await ravi.post(VISITS.url, { row_id: 'visit-2', vendor: 'looms' })
  await selvi.post(VISITS.url, { row_id: 'visit-3', vendor: 'mills', host: ravi.user })
  await selvi.post(VISITS.url, { row_id: 'visit-4', vendor: 'looms', is_shared: true })
  await admin.post(VISITS.url, { row_id: 'visit-5' })
  await admin.put(`${VENDORS.defUrl}/row_rule`, { row_rule: { kind: 'own' } })
  await admin.put(`${VISITS.defUrl}/row_rule`, { row_rule: rule })
  return ravi
}
const check = (asker: TestClient, person: TestClient, table = VISITS.name) =>
  asker.get<AccessCheck>(`/api/access/check?person=${encodeURIComponent(person.user!)}&table=${encodeURIComponent(table)}`)
const listed = async (client: TestClient, table = VISITS.name) => (await client.get<{ total: number }>(`/api/table/${encodeURIComponent(table)}?limit_page_length=1`)).total
const left = (answer: AccessCheck, key: string) => answer.steps.find((step) => step.key === key)!.rows

const folders: string[] = []
afterEach(async () => {
  await removeScopedFolders()
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

describe('access-check', () => {
  scenario('The check agrees with the person\'s list', async ({ admin, createUser }, step, example: Example) => {
    let ravi!: TestClient
    let answer!: AccessCheck
    const rows = Number(example.rows)
    await step(/^a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, read by /, async () => {
      expect(Object.keys(RULES)).toContain(example.rule)
      ravi = await visits(admin, createUser, RULES[example.rule!]!)
    })
    await step('"Ravi", who holds "Store Staff", wrote 2 of the visits, is the "Host" of 1 more, and may read the vendor of 2', async () => {
      expect(await listed(ravi, VENDORS.name)).toBe(1)
    })
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { answer = await check(admin, ravi) })
    await step(/^the check says "Ravi" reads \d+ rows$/, () => {
      expect(answer.reads).toBe(rows)
      expect(answer.total).toBe(5)
    })
    await step(/^"Ravi"'s own list of "Vendor Visits" holds \d+ rows$/, async () => { expect(await listed(ravi)).toBe(rows) })
  })

  scenario('Within a person\'s places', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('an app brings the table "answer", read within each person\'s places on the org chart', () => installed(admin))
    await step('"Ravi" reads "answer" and has the places "North" and "South kids"', async () => { ravi = await createUser({ roles: ['Answer Reader'], fullName: 'Ravi' }) })
    await withPlaces(NORTH_AND_SOUTH_KIDS, async () => {
      let answer!: AccessCheck
      await step('a System Manager checks what "Ravi" reads of "answer"', async () => { answer = await check(admin, ravi, ANSWER) })
      await step('the check says "Ravi" reads the rows within those places', () => {
        const rule = answer.steps.find((found) => found.key === 'rule')!
        expect(rule.words.join('')).toContain('North; South kids')
        expect(answer.reads).toBe(3)
        expect(answer.total).toBeGreaterThan(3)
      })
      await step('"Ravi"\'s own list of "answer" holds as many rows', async () => { expect(await listed(ravi, ANSWER)).toBe(answer.reads) })
    })
  })

  scenario('With a Data Scope and an app\'s policy', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let answer!: AccessCheck
    await step('a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff", has a Data Scope on one vendor', () =>
      admin.post('/api/save_row', { table: 'Data Scope', row: { person: ravi.user, allow_table: VENDORS.name, for_value: 'looms' } }))
    await step('the table\'s access policy leaves each person the visits marked "Shared" and their own', async () => {
      await sql`update table_def set access_policy = ${sql.json({ version: 1, roles: [ROLE], shared_column: 'is_shared' })} where name = ${VISITS.name}`
      invalidateMeta(VISITS.name)
    })
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { answer = await check(admin, ravi) })
    await step('the rows left shrink at Data Scope and again at the app\'s policy', () => {
      // 5 by the rule; visit-2, visit-4 and visit-5 (no vendor) within the Data Scope; visit-2 (his) and visit-4 (Shared) by the policy
      expect([left(answer, 'rule'), left(answer, 'data_scope'), left(answer, 'policy')]).toEqual([5, 3, 2])
    })
    await step('"Ravi"\'s own list of "Vendor Visits" holds as many rows as the check says', async () => {
      expect(answer.reads).toBe(2)
      expect(await listed(ravi)).toBe(2)
    })
  })

  scenario('A count that takes too long', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let answer!: AccessCheck
    // the database's own cancelling of a slow count is table-counts' (withinTime); here every count is one of those
    const slow = vi.spyOn(counts, 'withinTime')
    try {
      await step('a table "Vendor Visits" that the role "Store Staff" may read, whose rows take too long to count', async () => {
        ravi = await visits(admin, createUser, { kind: 'own' })
        slow.mockResolvedValue(null)
      })
      await step('"Ravi", who holds "Store Staff"', () => {})
      await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { answer = await check(admin, ravi) })
      await step('each step is shown, with its rows said to be not counted', () => {
        expect(answer.steps.map((found) => found.state)).toEqual(['passes', 'passes', 'passes', 'not_applying', 'not_applying', 'not_applying'])
        for (const found of answer.steps.slice(1)) expect(found).toMatchObject({ rows: null, uncounted: 'slow' })
      })
      await step('the outcome says the rows were not counted in time', () => expect(answer).toMatchObject({ reads: null, total: null, stopped_at: null }))
    } finally { slow.mockRestore() }
  })

  scenario('Slow counts share one short time', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let answer!: AccessCheck
    let took = 0
    const given: number[] = []
    const slow = vi.spyOn(counts, 'withinTime')
    try {
      await step('a table "Vendor Visits" that the role "Store Staff" may read, where every count runs for as long as it is given', async () => {
        ravi = await visits(admin, createUser, { kind: 'own' })
        slow.mockImplementation(async (_query, ms) => {
          given.push(ms)
          await new Promise((done) => setTimeout(done, ms))
          return null
        })
      })
      await step('"Ravi", who holds "Store Staff"', () => {})
      await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => {
        const began = Date.now()
        answer = await check(admin, ravi)
        took = Date.now() - began
      })
      await step('the check answers in about the time one count is given, though it asks for six', () => {
        expect(given).toHaveLength(6)
        expect(Math.max(...given)).toBeLessThanOrEqual(CHECK_BUDGET_MS)
        expect(took).toBeLessThan(CHECK_BUDGET_MS + 1_500)
      })
      await step('each step\'s rows are said to be not counted', () => {
        for (const found of answer.steps.slice(1)) expect(found).toMatchObject({ rows: null, uncounted: 'slow' })
      })
    } finally { slow.mockRestore() }
  })

  scenario('A grant for their own rows is not read as every row', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let answer!: AccessCheck
    await step('a table "Vendor Visits" with 5 visits whose rule gives every row, which the role "Store Staff" may read for the rows they created only', async () => {
      ravi = await visits(admin, createUser, { kind: 'all' })
      await sql`update permission set scope_mode = 'creator' where ref_table = ${VISITS.name} and role = ${ROLE} and operation = 'read'`
    })
    await step('"Ravi", who holds "Store Staff", wrote 2 of the visits', async () => { expect(await listed(ravi)).toBe(2) })
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { answer = await check(admin, ravi) })
    await step('2 rows are left after reaching the table', () => {
      expect(left(answer, 'reaches')).toBe(2)
      expect(answer.reads).toBe(2)
    })
    await step('the row rule says it narrows no further than the rows the grant leaves, not that every row is read', () => {
      const words = answer.steps.find((found) => found.key === 'rule')!.words.join('')
      expect(words).toBe('No further narrowing: every row the grant leaves, which is the rows they created.')
      expect(words).not.toContain('reads every row')
    })
  })

  scenario('Offered to someone who may view as the person', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let tester!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager who may view as "Ravi" checks what "Ravi" reads of "Vendor Visits"', async () => {
      // an app names the role that may view as someone: a copy of the bar-proof fixture, with View as declared
      const folder = await mkdtemp(resolve('test/.b5-1466-check-view-as-'))
      folders.push(folder)
      await cp(resolve('../..', 'test-apps/fixtures/bar-proof'), folder, { recursive: true })
      const file = resolve(folder, 'featherbase.json')
      const manifest = JSON.parse(await readFile(file, 'utf8'))
      manifest.roles = ['Bar Reader', 'Bar Tester']
      manifest.reads.operations.people = { policy: { kind: 'table' }, authorization: { kind: 'generic' } }
      manifest.viewAs = { role: 'Bar Tester', people: 'people' }
      await writeFile(file, JSON.stringify(manifest))
      await appendFile(resolve(folder, 'server.mjs'), '\nreads.people = () => []\n')
      expect(await discoverPackages([folder])).toEqual([])
      await admin.post('/api/install_app', { name: 'barproof' })
      tester = await createUser({ roles: ['System Manager', 'Bar Tester'] })
    })
    await step('the check offers to view as "Ravi"', async () => { expect((await check(tester, ravi)).view_as).toBe(true) })
    await step('a System Manager who may not view as "Ravi" is not offered it', async () => {
      const manager = await createUser({ roles: ['System Manager'] })
      expect((await check(manager, ravi)).view_as).toBe(false)
      // nor is anyone offered to view as a System Manager, who cannot be viewed
      expect((await check(tester, manager)).view_as).toBe(false)
    })
  })
})
