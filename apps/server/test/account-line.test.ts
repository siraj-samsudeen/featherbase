// #1473: the facts behind the line under a person's name at the sidebar's foot. Fixture: a copy of
// test-apps/fixtures/bar-proof declaring a describe read whose answers the tests set, as
// person-standing.test.ts does.
import { afterEach, expect } from 'vitest'
import { resolve } from 'node:path'
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { TestClient } from 'feather-testing-postgres'
import { test } from './pg-test'
import { discoverPackages } from '../src/runtime-packages'
import { grantRole } from './fixtures'

const BAR_PROOF = resolve('../..', 'test-apps/fixtures/bar-proof')

declare global {
  // eslint-disable-next-line no-var
  var __accountStanding: Record<string, unknown> | undefined
}

const directories: string[] = []
afterEach(async () => {
  globalThis.__accountStanding = undefined
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

async function installDescriber(admin: TestClient) {
  const directory = await mkdtemp(resolve('test/.b5-1473-account-'))
  directories.push(directory)
  await cp(BAR_PROOF, directory, { recursive: true })
  const file = resolve(directory, 'featherbase.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  manifest.reads.operations = { ...manifest.reads.operations, describe: { policy: { kind: 'table' }, authorization: { kind: 'generic' } } }
  manifest.people = { describe: 'describe' }
  await writeFile(file, JSON.stringify(manifest))
  await appendFile(resolve(directory, 'server.mjs'), `
reads.describe = ({ payload }) => payload.persons.map((person) => globalThis.__accountStanding?.[person] ?? { person, status: 'none' })
`)
  expect(await discoverPackages([directory])).toEqual([])
  await admin.post('/api/install_app', { name: 'barproof' })
}

type Ref = { table: string; id: string; name: string }
type Facts = { job: { role: string; role_record?: Ref; site?: Ref } | null; everyone_roles: string[] }

test('with no app describing people there is no job, and the roles everyone holds are listed', async ({ admin, createUser }) => {
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Al Reader' } })
  await admin.post('/api/save_row', { table: 'System Settings', row: { everyone_roles: 'Al Reader' } })
  const asha = await createUser({ email: 'asha.1473@example.test' })
  expect(await asha.get<Facts>('/api/whoami/account')).toEqual({ job: null, everyone_roles: ['Al Reader'] })
})

test("the top job and its store, as the person reads them; the business role's title wins over the job's words", async ({ admin, createUser }) => {
  await installDescriber(admin)
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Note Reader' } })
  await grantRole(admin, { table: 'barproof.note', role: 'Note Reader', can_read: true })
  const ravi = await createUser({ email: 'ravi.1473@example.test', roles: ['Note Reader'] })
  const store = await admin.post<{ row_id: string }>('/api/save_row', { table: 'barproof.note', row: { row_id: 'XYZ', body: 'Lakeside' } })
  const role = await admin.post<{ row_id: string }>('/api/save_row', { table: 'barproof.note', row: { row_id: 'Store Manager', body: 'role' } })
  globalThis.__accountStanding = { [ravi.user!]: { person: ravi.user, status: 'current', jobs: [
    { job: 'SM', site: { table: 'barproof.note', id: store.row_id, name: 'the app says' }, business_role: { table: 'barproof.note', id: role.row_id, name: 'the app says' } },
    { job: 'Cashier', site: { table: 'barproof.note', id: store.row_id, name: 'XYZ' } },
  ] } }
  expect(await ravi.get<Facts>('/api/whoami/account')).toEqual({ job: {
    role: 'Store Manager',
    role_record: { table: 'barproof.note', id: role.row_id, name: 'Store Manager' },
    site: { table: 'barproof.note', id: store.row_id, name: 'XYZ' },
  }, everyone_roles: [] })
})

test("a store the person may not read is left out; the job's own words stay", async ({ admin, createUser }) => {
  await installDescriber(admin)
  const mia = await createUser({ email: 'mia.1473@example.test' })
  globalThis.__accountStanding = { [mia.user!]: { person: mia.user, status: 'current', jobs: [{ job: 'Team Leader', site: { table: 'barproof.note', id: 'N-1', name: 'Lakeside' } }] } }
  expect((await mia.get<Facts>('/api/whoami/account')).job).toEqual({ role: 'Team Leader' })
})

test('someone who has left, or who holds no job today, has no job line', async ({ admin, createUser }) => {
  await installDescriber(admin)
  const left = await createUser({ email: 'left.1473@example.test' })
  const idle = await createUser({ email: 'idle.1473@example.test' })
  globalThis.__accountStanding = {
    [left.user!]: { person: left.user, status: 'left', jobs: [{ job: 'Team Leader' }] },
    [idle.user!]: { person: idle.user, status: 'current', jobs: [] },
  }
  expect((await left.get<Facts>('/api/whoami/account')).job).toBeNull()
  expect((await idle.get<Facts>('/api/whoami/account')).job).toBeNull()
})
