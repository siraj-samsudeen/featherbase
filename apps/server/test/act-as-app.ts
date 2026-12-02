// #1469: the app the Act as tests run against: test-apps/action-proof (a Table that keeps history, another
// that keeps none, three actions) with View as and Act as declared. `Proof Viewer` may view as
// someone, `Proof Actor` may act as them, and `discard` is the action closed to acting.
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect } from 'vitest'
import { makeClient, type CreateUserFn, type TestClient } from 'feather-testing-postgres'
import { discoverPackages } from '../src/runtime-packages'

const ACTION_PROOF = resolve(import.meta.dirname, '../../..', 'test-apps/action-proof')
export const VIEWER = 'Proof Viewer'
export const ACTOR = 'Proof Actor'
export const WORK = 'actionproof.work'
export const VIEW_ONLY = 'View as is read-only'
export const NOT_ACTING = 'This cannot be done while acting as someone'

const directories: string[] = []
export async function removeActAsApps() {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
}

/** The app's folder, with `change` applied to its manifest. */
export async function actAsApp(change: (manifest: Record<string, any>) => void = () => {}) {
  const directory = await mkdtemp(resolve(import.meta.dirname, '.b5-1469-act-as-'))
  directories.push(directory)
  await cp(ACTION_PROOF, directory, { recursive: true })
  const file = resolve(directory, 'featherbase.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  manifest.roles = [VIEWER, ACTOR]
  manifest.reads = { version: 1, tables: [WORK], operations: { people: { policy: { kind: 'table' }, authorization: { kind: 'generic' } } } }
  manifest.viewAs = { role: VIEWER, people: 'people', actRole: ACTOR }
  manifest.actAsActions = ['transform']
  change(manifest)
  await writeFile(file, JSON.stringify(manifest))
  await appendFile(resolve(directory, 'server.mjs'), `
export const reads = { people: ({ payload }) => (payload.persons ?? []).map(person => ({ person, name: '' })) }
// #1498: a row titled "Keep me" refuses to be retired, the way an app's own rule can.
export const validators = { 'actionproof.work': ({ row, old, reject }) => {
  if (row.retired_at && !old?.retired_at && row.title === 'Keep me') reject('A row titled Keep me stays')
} }
`)
  return directory
}

/** A client whose requests name the app's loaded version, as a browser's do. */
export const pinned = (client: TestClient) => makeClient({ request: (path, init) => client.fetch(String(path), {
  ...init, headers: { ...init?.headers, 'X-Featherbase-App-Version': 'actionproof@1.1.0' },
}) }, client.token, client.user)

/** #1496, #1498: the work rows with a grid of lines and a "decided by" that names a person. */
export const LINE = 'actionproof.work_line'
export function withGridAndDecider(manifest: Record<string, any>) {
  // A grid's Table comes before the Table it is a grid of.
  manifest.tables.unshift({ name: LINE, label: 'Work Line', kind: 'sub_table', columns: [{ column_name: 'item', label: 'Item', column_type: 'Data' }] })
  manifest.tables.find((t: { name: string }) => t.name === WORK).columns.push({ column_name: 'lines', label: 'Lines', column_type: 'Sub-table', row_table: LINE },
    { column_name: 'decided_by', label: 'Decided By', column_type: 'Reference', reference_table: 'Person' })
}

/** The app installed, and the made-up people of every scenario: Priya acts, Ravi only views, Meena and Arun are acted as. */
export async function actAsWorld(admin: TestClient, createUser: CreateUserFn, change?: (manifest: Record<string, any>) => void) {
  expect(await discoverPackages([await actAsApp(change)])).toEqual([])
  await admin.post('/api/install_app', { name: 'actionproof' })
  const make = async (fullName: string, roles: string[]) => pinned(await createUser({ email: `${fullName.toLowerCase().replace(/\W+/g, '.')}@example.test`, fullName, roles }))
  return {
    priya: await make('Priya Tester', ['All', ACTOR]),
    ravi: await make('Ravi Viewer', ['All', VIEWER]),
    meena: await make('Meena Leader', ['All']),
    arun: await make('Arun Manager', ['All', 'System Manager']),
  }
}

const json = { 'content-type': 'application/json' }
export const send = (client: TestClient, method: string, path: string, body?: unknown) =>
  client.fetch(path, { method, headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
/** Start (or, with `switching`, switch) viewing or acting as `person`. */
export const start = (client: TestClient, person: string | null | undefined, switching = false) =>
  send(client, 'POST', '/api/view_as/start', { person, ...(switching ? { switch: true } : {}) })
export const exit = (client: TestClient) => send(client, 'POST', '/api/view_as/exit', {})
/** A response's status and, when refused, its message. */
export const answer = async (sent: Promise<Response>) => {
  const res = await sent
  const body = await res.json().catch(() => null) as { error?: { message?: string } } | null
  return [res.status, body?.error?.message ?? ''] as const
}
