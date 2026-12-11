// #1566: when an app takes over a plainly named Table (#1524), the other apps
// that read it keep reading it as before. The instance's linked Tables setting
// and the reader's declaration decide, never who owns the Table. Found by
// rehearsing #1524 on a copy of a real instance: reads were refused, and a
// scope provider silently found the Table "not available" and gave nothing.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, describe, expect } from 'vitest'
import { makeClient, type TestClient } from 'feather-testing-postgres'
import { test } from './pg-test'
import { scenarioFor } from './scenario'
import { sql } from '../src/db'
import { discoverPackages } from '../src/runtime-packages'
import { tableDefSchema, updateTable, type TableDef } from '../src/table-engine'
import { resolvePersonScope, type ScopeProviderBinding } from '../src/person-scope'

const packages = scenarioFor(test, 'trusted-runtime-packages')
const health = scenarioFor(test, 'instance-health')

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

/** The made-up app that reads Placement as a linked base Table. */
const READER = resolve('../..', 'test-apps/proposal-proof')

/** A packaged app with no code that declares one plainly named Table. */
async function declaring(name: string, table: string, columns: string[]) {
  const directory = await mkdtemp(resolve('test/.readers-'))
  dirs.push(directory)
  await writeFile(resolve(directory, 'package.json'), JSON.stringify({ name: `@readers-proof/${name}`, version: '0.1.0', files: ['featherbase.json'] }))
  await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify({
    manifestVersion: 1, platformVersion: '2026-10', name, title: name, entryTable: table, permissions: [],
    tables: [{ name: table, label: table, module: 'Places', id_pattern: 'prompt',
      columns: columns.map((column_name) => ({ column_name, label: column_name, column_type: 'Data' })) }],
  }))
  return directory
}

/** A hand-made Placement with one row, read by proposalproof as a linked base Table. */
async function placementReadByProposalproof(admin: TestClient) {
  expect(await discoverPackages([READER])).toEqual([])
  await admin.post('/api/install_app', { name: 'proposalproof' })
  await admin.post('/api/table_def', { name: 'Placement', id_pattern: 'field:placement_id', columns: [
    { column_name: 'placement_id', column_type: 'Data', reqd: true },
    { column_name: 'label', column_type: 'Data' }, { column_name: 'site', column_type: 'Data' },
    { column_name: 'starts_on', column_type: 'Date' }, { column_name: 'ends_on', column_type: 'Date' },
  ] })
  await admin.post('/api/save_row', { table: 'App Setting', row: { row_id: 'proposalproof.linked_tables', value: JSON.stringify(['Placement']) } })
  await admin.post('/api/save_row', { table: 'Placement', row: { placement_id: 'P-1', label: 'Sarees', site: 'North' } })
}

/** A read sends the version of the app its page was loaded from. */
const readPlacement = async (client: TestClient) =>
  (await makeClient({ request: (path, init) => client.fetch(String(path), {
    ...init, headers: { ...init?.headers, 'X-Featherbase-App-Version': 'proposalproof@1.0.0' },
  }) }, client.token, client.user).post<{ result: { rows: unknown[] } }>('/api/app_reads/proposalproof/look', { payload: { table: 'Placement', args: { fields: ['label', 'site'] } } })).result.rows

describe('other apps keep reading a Table an app takes over', () => {
  packages('A base-Table read answers the same after another app takes the Table over', async ({ admin, createUser }, step) => {
    let before: unknown[] = []
    let person!: TestClient
    await step('a hand-made Placement Table with one row, which an installed app reads as a linked base Table', async () => {
      await placementReadByProposalproof(admin)
      person = await createUser({ email: 'placement-reader@example.test' })
      // The app opens only to someone with a working way in.
      await sql`update person set password_hash = 'made-up' where row_id = ${person.user!}`
      before = await readPlacement(person)
      expect(before).toEqual([expect.objectContaining({ label: 'Sarees', site: 'North' })])
    })
    await step('another app that declares Placement is installed and takes it over', async () => {
      await discoverPackages([READER, await declaring('places', 'Placement', ['label'])])
      await admin.post('/api/install_app', { name: 'places' })
      expect(await sql`select owner_app from table_def where name = 'Placement'`).toEqual([{ owner_app: 'places' }])
    })
    await step("the first app's read returns the same row as before", async () => {
      expect(await readPlacement(person)).toEqual(before)
    })
  })

  packages("A scope provider's unmarked Table stays available after another app takes it over", async ({ admin, createUser }, step) => {
    const { user } = await createUser({})
    await admin.post('/api/table_def', { name: 'Buyer Desk', id_pattern: 'prompt', columns: [{ column_name: 'store', column_type: 'Data' }] })
    await admin.post('/api/save_row', { table: 'Buyer Desk', row: { row_id: 'D1', store: 'N2' } })
    const seen: boolean[] = []
    const binding: ScopeProviderBinding = {
      app: 'readproof', title: 'Read proof', version: '1.0.0', tables: ['Buyer Desk'], unmarkedTables: ['Buyer Desk'], identifiers: [],
      provide: async ({ documents }) => {
        seen.push(await documents.available('Buyer Desk'))
        const rows = await documents.list('Buyer Desk', { fields: ['store'] })
        return [{ label: 'Desk', filters: { store: rows.map((r) => String(r.store)) } }]
      },
    }
    let before: unknown
    await step('a scope provider that names a hand-made Table as read unmarked', async () => {
      before = await resolvePersonScope(user!, binding).catch((e) => ({ refused: e.reason }))
      expect(before).toEqual([{ label: 'Desk', filters: { store: ['N2'] } }])
    })
    await step('another app takes that Table over', async () => {
      await discoverPackages([await declaring('desks', 'Buyer Desk', ['store'])])
      await admin.post('/api/install_app', { name: 'desks' })
      expect(await sql`select owner_app from table_def where name = 'Buyer Desk'`).toEqual([{ owner_app: 'desks' }])
    })
    await step("the Table is still available to the provider and the person's scope is the same as before", async () => {
      expect(await resolvePersonScope(user!, binding).catch((e) => ({ refused: e.reason }))).toEqual(before)
      expect(seen).toEqual([true, true])
    })
  })

  test("a scope provider's own Table read unmarked is still refused", async ({ admin, createUser }) => {
    const { user } = await createUser({})
    await discoverPackages([await declaring('desks', 'Buyer Desk', ['store'])])
    await admin.post('/api/install_app', { name: 'desks' })
    const seen: boolean[] = []
    const binding: ScopeProviderBinding = {
      app: 'desks', title: 'Desks', version: '0.1.0', tables: ['Buyer Desk'], unmarkedTables: ['Buyer Desk'], identifiers: [],
      provide: async ({ documents }) => { seen.push(await documents.available('Buyer Desk')); return [{ label: 'Desk', filters: { store: ['N2'] } }] },
    }
    await resolvePersonScope(user!, binding)
    expect(seen).toEqual([false])
  })

  packages('The preview names the apps that read a Table it would take over', async ({ admin }, step) => {
    await step('an installed app that reads Placement as a linked base Table', () => placementReadByProposalproof(admin))
    await step('the catalog lists an app not yet installed that declares Placement', async () => {
      await discoverPackages([READER, await declaring('places', 'Placement', ['label'])])
    })
    await step("that app's catalog entry shows Placement as taken over and names the installed app that reads it", async () => {
      const { catalog } = await admin.get<{ catalog: { name: string; adoption?: { table: string; readBy?: string[] }[] }[] }>('/api/apps')
      expect(catalog.find((entry) => entry.name === 'places')!.adoption).toEqual([
        expect.objectContaining({ table: 'Placement', readBy: ['proposalproof'] }),
      ])
    })
  })
})

describe('instance health: every Table an app links can be read by it', () => {
  type Check = { key: string; ok: boolean; title: string; message: string; severity: string }
  const linkedCheck = async (admin: TestClient) =>
    (await admin.get<{ checks: Check[] }>('/api/instance-health')).checks.find((c) => c.key === 'linked-tables-readable:proposalproof')

  /** Placement's columns changed as the Admin changes them. */
  async function setPlacementColumns(change: (columns: TableDef['columns']) => TableDef['columns'], remove: string[] = []) {
    const [table] = await sql`select * from table_def where name = 'Placement'`
    const columns = await sql`select * from column_def where parent = 'Placement' order by position`
    const current = tableDefSchema.parse({ ...table, access_policy: table.access_policy ?? undefined, columns })
    await updateTable('Placement', { ...current, columns: change(current.columns) }, { remove_columns: remove })
  }

  health('A linked Table that lost a column the app reads', async ({ admin }, step) => {
    await step('an app that reads Placement\'s "label" as a linked base Table', async () => {
      await placementReadByProposalproof(admin)
      expect(await linkedCheck(admin)).toMatchObject({ ok: true, severity: 'warning', title: 'Linked Tables can be read: proposalproof' })
    })
    await step('the instance removes that column', async () => {
      await setPlacementColumns((columns) => columns.filter((c) => c.column_name !== 'label'), ['label'])
    })
    await step('the app\'s "Linked Tables can be read" check warns, naming Placement and "label"', async () => {
      const check = await linkedCheck(admin)
      expect(check).toMatchObject({ ok: false, severity: 'warning' })
      expect(check!.message).toContain('Placement')
      expect(check!.message).toContain('label')
    })
    await step('once the column is back the check passes', async () => {
      await setPlacementColumns((columns) => [...columns, { column_name: 'label', column_type: 'Data' }])
      expect(await linkedCheck(admin)).toMatchObject({ ok: true })
    })
  })
})
