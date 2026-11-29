// #1222: the app the View as tests install. A copy of test-apps/fixtures/bar-proof with `viewAs` declared: the role
// `Bar Tester` may view as someone, and its read `people` finds them. Every person is made up.
import { afterEach, expect } from 'vitest'
import { resolve } from 'node:path'
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { CreateUserFn, TestClient } from 'feather-testing-postgres'
import { discoverPackages } from '../src/runtime-packages'

export const BAR_PROOF = resolve('../..', 'test-apps/fixtures/bar-proof')
export const TESTER = 'Bar Tester'
const tableRead = { policy: { kind: 'table' }, authorization: { kind: 'generic' } }

export const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

/** bar-proof with View as: `Bar Tester` may view as someone, and `people` finds them. */
export async function viewable(viewAs: Record<string, unknown> = { role: TESTER, people: 'people' }, roles = ['Bar Reader', TESTER], records = false) {
  const directory = await mkdtemp(resolve('test/.b5-1222-view-as-'))
  directories.push(directory)
  await cp(BAR_PROOF, directory, { recursive: true })
  const file = resolve(directory, 'featherbase.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  manifest.roles = roles
  manifest.permissions = [...manifest.permissions, { table: 'barproof.note', role: TESTER, can_read: true }]
  manifest.reads.operations = { ...manifest.reads.operations, people: tableRead }
  manifest.viewAs = viewAs
  // #1340: an app that describes its notes, saying whose roles it was asked with.
  if (records) { manifest.reads.operations.describe_notes = tableRead; manifest.records = { 'barproof.note': { describe: 'describe_notes' } } }
  await writeFile(file, JSON.stringify(manifest))
  // People are made up from the payload. Each answer carries an email the picker must never show.
  await appendFile(resolve(directory, 'server.mjs'), `
reads.people = ({ payload, roles, reject }) => {
  if (!roles.includes('${TESTER}')) reject('Only a Bar Tester')
  if (globalThis.__viewAsPeopleFails) throw new Error('down')
  if (globalThis.__viewAsPeopleShape === 'object') return { not: 'a list' }
  if (globalThis.__viewAsPeopleShape === 'junk') return [{ nobody: true }]
  const ids = payload.persons ?? (payload.q ? globalThis.__viewAsPeople ?? [] : [])
  return ids.map(person => ({ person, name: 'Made-up ' + person.slice(-4), code: 'C-' + person.slice(-4), jobs: ['Team Leader · Lakeside'], email: 'secret@example.test' }))
}
${records ? "reads.describe_notes = ({ payload, roles }) => ({ version: 1, rows: Object.fromEntries(payload.rows.map(r => [r, { header: roles.includes('" + TESTER + "') ? 'Asked as the tester' : 'Asked as the person viewed' }])) })" : ''}
`)
  return directory
}

export const json = { 'content-type': 'application/json' }
export const start = (client: TestClient, person: unknown) => client.fetch('/api/view_as/start', { method: 'POST', headers: json, body: JSON.stringify({ person }) })
export const status = async (sent: Promise<Response>) => { const r = await sent; return [r.status, await r.text()] as const }

export async function install(admin: TestClient, createUser: CreateUserFn) {
  const directory = await viewable()
  expect(await discoverPackages([directory])).toEqual([])
  await admin.post('/api/install_app', { name: 'barproof' })
  const tester = await createUser({ email: 'tester@example.test', roles: [TESTER] })
  const person = await createUser({ email: 'person@example.test', roles: ['Bar Reader'] })
  const manager = await createUser({ email: 'manager@example.test', roles: ['System Manager'] })
  return { tester, person, manager, directory }
}

