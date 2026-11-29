// #1468: the app the Request Log's tests use. A copy of test-apps/fixtures/bar-proof whose notes a Bar Reader may
// save, with a rule that refuses one saying "over the cap", a read `yes`, and View as for a Bar Tester.
// Every person is made up.
import { resolve } from 'node:path'
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { expect } from 'vitest'
import type { CreateUserFn, TestClient } from 'feather-testing-postgres'
import { discoverPackages } from '../src/runtime-packages'
import { sql } from '../src/db'

export const NOTE = 'barproof.note'
export const REFUSAL = 'This note is over the cap'
export const TESTER = 'Bar Tester'
const APP_VERSION = { 'content-type': 'application/json', 'X-Featherbase-App-Version': 'barproof@1.0.0' }
const tableRead = { policy: { kind: 'table' }, authorization: { kind: 'generic' } }

const directories: string[] = []
export async function removeLogProof(): Promise<void> {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
}

/** Install the app; answers a Team Leader who may use it and a tester who may view as them. */
export async function installed(admin: TestClient, createUser: CreateUserFn) {
  const directory = await mkdtemp(resolve('test/.b5-1468-request-log-'))
  directories.push(directory)
  await cp(resolve('../..', 'test-apps/fixtures/bar-proof'), directory, { recursive: true })
  const file = resolve(directory, 'featherbase.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  manifest.roles = ['Bar Reader', TESTER]
  manifest.permissions = [
    { table: NOTE, role: 'Bar Reader', can_read: true, can_create: true, can_write: true },
    { table: NOTE, role: TESTER, can_read: true },
  ]
  manifest.reads.operations = { ...manifest.reads.operations, yes: tableRead, people: tableRead }
  manifest.viewAs = { role: TESTER, people: 'people' }
  await writeFile(file, JSON.stringify(manifest))
  await appendFile(resolve(directory, 'server.mjs'), `
reads.yes = () => true
reads.people = ({ payload }) => (payload.persons ?? []).map(person => ({ person, name: 'Made-up Team Leader', code: 'C-1468', jobs: ['Team Leader · Lakeside'] }))
export const validators = { '${NOTE}': ctx => { if (ctx.row.body === 'over the cap') ctx.reject('${REFUSAL}') } }
`)
  expect(await discoverPackages([directory])).toEqual([])
  await admin.post('/api/install_app', { name: 'barproof' })
  const leader = await createUser({ email: 'leader-1468@example.test', fullName: 'Made-up Team Leader', roles: ['Bar Reader'] })
  const tester = await createUser({ email: 'tester-1468@example.test', fullName: 'Made-up Tester', roles: [TESTER] })
  return { leader, tester }
}

/** The app's page asking for one of its reads, as a page sends it. */
export const askRead = (client: TestClient, read: string, headers: Record<string, string> = {}) =>
  client.fetch(`/api/app_reads/barproof/${read}`, { method: 'POST', headers: { ...APP_VERSION, ...headers }, body: JSON.stringify({ payload: {} }) })

/** The app's page saving a note. */
export const saveNote = (client: TestClient, id: string, body: string, headers: Record<string, string> = {}) =>
  client.fetch('/api/save_row', { method: 'POST', headers: { ...APP_VERSION, ...headers }, body: JSON.stringify({ table: NOTE, row: { row_id: id, body } }) })

export type LogRow = Record<string, string | number | null>
/** A person's records, oldest first. */
export async function recordsOf(person: string): Promise<LogRow[]> {
  return await sql<LogRow[]>`
    select row_id, person, person_name, viewing_as, viewing_as_name, key_label, kind, outcome, ref_table, ref_row, operation, message,
      error_type, http_status, method, path, started_from, started_by, started_label, page
    from request_log where person = ${person} order by started_at, created_at, row_id`
}
