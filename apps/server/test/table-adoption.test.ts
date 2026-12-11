// #1524: an app that declares a Table by a plain name takes over a same-named
// Table that belongs to no app. Nothing is refused for a difference and no row
// is touched: a declared column the Table lacks is added, a column only the
// Table has is kept, and a property both state differently keeps the
// instance's value and is listed (catalog, activity log, instance health).
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, describe, expect, vi } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { test } from './pg-test'
import { discoverPackages } from '../src/runtime-packages'
import { validateScopedTables } from '../src/app-scoped-tables'
import { validateAppJobs } from '../src/app-jobs'
import { isAppsOwnTable, registerAppTables } from '../src/app-own-tables'
import { loadInstalledApps } from '../src/apps'
import { createTable } from '../src/table-engine'
import { sql } from '../src/db'
import { grantRole } from './fixtures'
import { replayForward } from '../src/runtime-migrations'
import { captureIO } from './command-io'
import { renameTable } from '../src/table-rename'
import { appTableDifferences } from '../src/app-differences'

const dirs: string[] = []

/** A packaged app with no code: its package.json and featherbase.json. */
async function appPackage(name: string, version: string, tables: unknown[], extra: Record<string, unknown> = {}) {
  const directory = await mkdtemp(resolve('test/.adopt-'))
  dirs.push(directory)
  const first = (tables[0] as { name: string }).name
  await writeFile(resolve(directory, 'package.json'), JSON.stringify({ name: `@adoption-proof/${name}`, version, files: ['featherbase.json'] }))
  await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify({
    manifestVersion: 1, platformVersion: '2026-10', name, title: name, entryTable: first, tables, permissions: [], ...extra,
  }))
  return directory
}

const declaredSite = {
  name: 'Site', label: 'Site', module: 'Places', id_pattern: 'prompt',
  columns: [
    { column_name: 'site_name', label: 'Name', column_type: 'Data' },
    { column_name: 'opened_on', label: 'Opened on', column_type: 'Date' },
  ],
}

/** The instance as it stands before the app: a hand-made Site with three rows,
 *  a column of its own, an Employee linking to it, and a grant on it. */
async function handMadeSite(admin: TestClient) {
  await createTable({ name: 'Site', module: 'Organisation', id_pattern: 'prompt', columns: [
    { column_name: 'site_name', label: 'Site Name', column_type: 'Data' },
    { column_name: 'region', label: 'Region', column_type: 'Data' },
  ] })
  await createTable({ name: 'Employee', module: 'Organisation', id_pattern: 'prompt', columns: [
    { column_name: 'full_name', label: 'Full name', column_type: 'Data' },
    { column_name: 'site', label: 'Site', column_type: 'Reference', reference_table: 'Site' },
  ] })
  for (const [id, region] of [['S1', 'North'], ['S2', 'South'], ['S3', 'East']])
    await admin.post('/api/save_row', { table: 'Site', row: { row_id: id, site_name: `Store ${id}`, region } })
  await admin.post('/api/save_row', { table: 'Employee', row: { row_id: 'E1', full_name: 'Asha', site: 'S2' } })
  await grantRole(admin, { role: 'Site Reader', table: 'Site', can_read: true })
}

async function install(admin: TestClient, directory: string, name: string) {
  await discoverPackages([directory])
  return admin.post<{ tables: string[]; adopted?: unknown[] }>('/api/install_app', { name })
}

describe('an app takes over an existing Table that belongs to no app', () => {
  afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

  test('a hand-made Site becomes the app\'s, keeping its rows, its own column, its link and its grant', async ({ admin, createUser }) => {
    await handMadeSite(admin)
    const before = await sql`select row_id, site_name, region from featherbase.site order by row_id`
    const result = await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')

    const [table] = await sql`select owner_app, module, label from table_def where name = 'Site'`
    expect(table).toMatchObject({ owner_app: 'places', module: 'Organisation' })
    // No row changed, moved or deleted.
    expect(await sql`select row_id, site_name, region from featherbase.site order by row_id`).toEqual(before)
    const columns = await sql`select column_name, label from column_def where parent = 'Site' order by position`
    expect(columns.map((c) => c.column_name)).toEqual(['site_name', 'region', 'opened_on'])
    // A shared column keeps the instance's definition.
    expect(columns.find((c) => c.column_name === 'site_name')!.label).toBe('Site Name')
    // The link from Employee and the grant on Site still work.
    await grantRole(admin, { role: 'Employee Reader', table: 'Employee', can_read: true })
    const reader = await createUser({ roles: ['Site Reader', 'Employee Reader'] })
    expect(await reader.get('/api/table/Site/S2')).toMatchObject({ site_name: 'Store S2', region: 'South' })
    expect(await reader.get('/api/table/Employee/E1')).toMatchObject({ site: 'S2' })
    // The install says what it took over, and the activity log keeps it.
    expect(result.adopted).toEqual([{
      table: 'Site', addedColumns: ['opened_on'], instanceColumns: ['region'],
      differences: [
        { property: 'module', instance: 'Organisation', app: 'Places' },
        { column: 'site_name', property: 'label', instance: 'Site Name', app: 'Name' },
      ],
    }])
    const log = await sql`select operation from activity_log where operation like 'app_table_adopted places@%' order by created_at`
    expect(log.map((l) => l.operation)).toEqual([
      'app_table_adopted places@0.1.0: Site; added opened_on; kept the instance\'s region; 2 differences',
    ])
  })

  test('a Table only the instance names keeps working when it was not there before: the app creates it', async ({ admin }) => {
    const result = await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')
    expect(result.adopted).toEqual([])
    const [table] = await sql`select owner_app, module from table_def where name = 'Site'`
    expect(table).toMatchObject({ owner_app: 'places', module: 'Places' })
    await admin.post('/api/save_row', { table: 'Site', row: { row_id: 'S9', site_name: 'Nine' } })
    expect(await sql`select site_name from featherbase.site where row_id = 'S9'`).toEqual([{ site_name: 'Nine' }])
  })

  test('a Table another app holds is refused, and the install leaves nothing behind', async ({ admin }) => {
    await handMadeSite(admin)
    await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')
    const other = await appPackage('stores', '0.1.0', [{ ...declaredSite, label: 'Store site' }])
    await discoverPackages([other])
    await expect(admin.post('/api/install_app', { name: 'stores' })).rejects.toMatchObject({
      message: expect.stringContaining('Site belongs to the app places'),
    })
    expect(await sql`select 1 from installed_app where name = 'stores'`).toEqual([])
    expect((await sql`select owner_app from table_def where name = 'Site'`)[0].owner_app).toBe('places')
  })

  test('a platform Table and a view are refused', async ({ admin }) => {
    const role = await appPackage('roles', '0.1.0', [{ name: 'Role', label: 'Role', columns: [{ column_name: 'note', label: 'Note', column_type: 'Data' }] }])
    await discoverPackages([role])
    await expect(admin.post('/api/install_app', { name: 'roles' })).rejects.toMatchObject({
      message: expect.stringContaining('Role is one of Featherbase\'s own Tables'),
    })
    await handMadeSite(admin)
    await admin.post('/api/table_def', { name: 'Northern Sites', kind: 'view', view_of: 'Site', view_filters: [['region', '=', 'North']] })
    const view = await appPackage('northern', '0.1.0', [{ name: 'Northern Sites', label: 'Northern Sites', columns: [{ column_name: 'site_name', label: 'Name', column_type: 'Data' }] }])
    await discoverPackages([view])
    await expect(admin.post('/api/install_app', { name: 'northern' })).rejects.toMatchObject({
      message: expect.stringContaining('Northern Sites is a view'),
    })
  })

  test('before the install, the app\'s catalog entry says what it would take over', async ({ admin }) => {
    await handMadeSite(admin)
    await discoverPackages([await appPackage('places', '0.1.0', [declaredSite])])
    const { catalog } = await admin.get<{ catalog: { name: string; adoption?: unknown }[] }>('/api/apps')
    expect(catalog.find((c) => c.name === 'places')!.adoption).toEqual([{
      table: 'Site', addedColumns: ['opened_on'], instanceColumns: ['region'],
      differences: [
        { property: 'module', instance: 'Organisation', app: 'Places' },
        { column: 'site_name', property: 'label', instance: 'Site Name', app: 'Name' },
      ],
      // #1566: no installed app reads it.
      readBy: [],
    }])
  })

  test('installing again changes nothing: the app is already there', async ({ admin }) => {
    await handMadeSite(admin)
    const directory = await appPackage('places', '0.1.0', [declaredSite])
    await install(admin, directory, 'places')
    const before = await sql`select * from column_def where parent = 'Site' order by position`
    await expect(admin.post('/api/install_app', { name: 'places' })).rejects.toMatchObject({ message: expect.stringContaining('already installed') })
    expect(await sql`select * from column_def where parent = 'Site' order by position`).toEqual(before)
  })

  test('instance health shows where the adopted Tables differ from the app', async ({ admin }) => {
    await handMadeSite(admin)
    await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')
    const health = await admin.get<{ checks: { key: string; ok: boolean; title: string; message: string; severity: string }[] }>('/api/instance-health')
    const check = health.checks.find((c) => c.key === 'app-tables-match:places')!
    expect(check).toMatchObject({ ok: false, severity: 'warning', title: 'Tables match the app: places' })
    expect(check.message).toBe('Site: region is the instance\'s own column; module is Organisation here, Places in the app; site_name label is Site Name here, Name in the app.')
  })

  test('an upgrade that adds a plainly named Table takes over the hand-made one, shown in its preview', async ({ admin }) => {
    const v1 = await appPackage('places', '0.1.0', [{ name: 'places.zone', label: 'Zone', columns: [{ column_name: 'zone_name', label: 'Zone', column_type: 'Data' }] }])
    await install(admin, v1, 'places')
    await handMadeSite(admin)
    const v2 = await appPackage('places', '0.2.0', [
      { name: 'places.zone', label: 'Zone', columns: [{ column_name: 'zone_name', label: 'Zone', column_type: 'Data' }] }, declaredSite,
    ], { migrations: [{ id: 'take_site', fromVersion: '0.1.0', toVersion: '0.2.0', operations: [{ kind: 'addTable', table: declaredSite }] }] })
    await discoverPackages([v1, v2])
    await loadInstalledApps()
    const plan = await admin.post<{ planId: string; adoption: unknown[] }>('/api/preview_app_upgrade', { name: 'places', version: '0.2.0' })
    expect(plan.adoption).toEqual([expect.objectContaining({ table: 'Site', addedColumns: ['opened_on'], instanceColumns: ['region'] })])
    await admin.post('/api/upgrade_app', { name: 'places', version: '0.2.0', planId: plan.planId })
    expect((await sql`select owner_app from table_def where name = 'Site'`)[0].owner_app).toBe('places')
    expect(await sql`select count(*)::int as n from featherbase.site`).toEqual([{ n: 3 }])
    expect((await sql`select operation from activity_log where operation like 'app_table_adopted places@%'`).map((l) => l.operation))
      .toEqual(['app_table_adopted places@0.2.0: Site; added opened_on; kept the instance\'s region; 2 differences'])
  })
})

describe('what counts as a difference, and what is refused', () => {
  test('an empty value however spelled, or the same choices spaced differently, is no difference; a value the instance lacks is', async ({ admin }) => {
    await createTable({ name: 'Site', module: 'Places', id_pattern: 'prompt', columns: [
      { column_name: 'site_name', label: 'Name', column_type: 'Data' },
      { column_name: 'kind', label: 'Kind', column_type: 'Choice', choices: 'Store\nWarehouse' },
    ] })
    const site = { ...declaredSite, description: 'Where we trade', scope_on: [], search_columns: ['site_name'], columns: [
      { column_name: 'site_name', label: 'Name', column_type: 'Data', reqd: false },
      { column_name: 'kind', label: 'Kind', column_type: 'Choice', choices: ' Store \n\nWarehouse' },
    ] }
    const result = await install(admin, await appPackage('places', '0.1.0', [site]), 'places')
    expect(result.adopted).toEqual([{ table: 'Site', addedColumns: [], instanceColumns: [], differences: [
      { property: 'description', instance: null, app: 'Where we trade' },
      { property: 'search_columns', instance: null, app: ['site_name'] },
    ] }])
    const health = await admin.get<{ checks: { key: string; message: string }[] }>('/api/instance-health')
    expect(health.checks.find((c) => c.key === 'app-tables-match:places')!.message)
      .toBe('Site: description is (none) here, Where we trade in the app; search_columns is (none) here, ["site_name"] in the app.')
  })

  test('a Table of another kind is refused, and the catalog says so before the install', async ({ admin }) => {
    await createTable({ name: 'Site', kind: 'settings', columns: [{ column_name: 'site_name', label: 'Name', column_type: 'Data' }] })
    await discoverPackages([await appPackage('places', '0.1.0', [declaredSite])])
    const why = 'App places declares Site, but Site is a Settings Table here, and the app declares a Table'
    const { catalog } = await admin.get<{ catalog: { name: string; adoption?: unknown }[] }>('/api/apps')
    expect(catalog.find((c) => c.name === 'places')!.adoption).toEqual([{ table: 'Site', refused: why }])
    await expect(admin.post('/api/install_app', { name: 'places' })).rejects.toMatchObject({ message: expect.stringContaining(why) })
  })

  test('an upgrade adding a column the taken-over Table already has leaves the instance\'s column as it is', async ({ admin }) => {
    await handMadeSite(admin)
    const v1 = await appPackage('places', '0.1.0', [declaredSite])
    await install(admin, v1, 'places')
    const region = { column_name: 'region', label: 'Area', column_type: 'Data' }
    const v2 = await appPackage('places', '0.2.0', [{ ...declaredSite, columns: [...declaredSite.columns, region] }],
      { migrations: [{ id: 'add_region', fromVersion: '0.1.0', toVersion: '0.2.0', operations: [{ kind: 'addColumn', table: 'Site', column: region }] }] })
    await discoverPackages([v1, v2])
    await loadInstalledApps()
    const plan = await admin.post<{ planId: string }>('/api/preview_app_upgrade', { name: 'places', version: '0.2.0' })
    await admin.post('/api/upgrade_app', { name: 'places', version: '0.2.0', planId: plan.planId })
    expect(await sql`select label from column_def where parent = 'Site' and column_name = 'region'`).toEqual([{ label: 'Region' }])
    expect(await sql`select region from featherbase.site where row_id = 'S2'`).toEqual([{ region: 'South' }])
  })

  test('a rename keeps a Table\'s prefix, or its plain name', () => {
    const zone = { name: 'places.zone', label: 'Zone', columns: [{ column_name: 'zone_name', label: 'Zone', column_type: 'Data' as const }] }
    expect(() => replayForward('places', [zone], [{ kind: 'renameTable', from: 'places.zone', to: 'Zone' }]))
      .toThrow('renameTable places.zone: a Table keeps its prefix, or its plain name')
  })

  test('cli install-app says what it took over', async ({ admin }) => {
    await handMadeSite(admin)
    const directory = await appPackage('places', '0.1.0', [declaredSite])
    vi.stubEnv('FEATHERBASE_APP_PATHS', JSON.stringify([directory]))
    try {
      const out = captureIO()
      const { main } = await import('../src/cli')
      expect(await main(['install-app', 'places'], out.io)).toBe(0)
      expect(out.stdout()).toContain('places took over Site: added opened_on; kept the instance\'s region; module is Organisation here, Places in the app; site_name label is Site Name here, Name in the app.')
    } finally { vi.unstubAllEnvs() }
  })
})

// #1524: an app's own Tables are the ones it declares, prefixed or plain; the
// checks read that, never the name's prefix.
describe('a plainly named Table counts as the app\'s own', () => {
  const site = { name: 'Site', columns: [{ column_name: 'region', column_type: 'Data' }] }

  test('it may be one of the app\'s Tables about places', () => {
    expect(() => validateScopedTables('places', [site], [{ table: 'Site', keys: [], filters: { region: 'region' } }])).not.toThrow()
    expect(() => validateScopedTables('places', [site], [{ table: 'Person', keys: [], filters: { region: 'region' } }]))
      .toThrow('The scoped Table Person is not one of the app\'s own Tables')
  })


  test('a job may read every row of it', () => {
    const manifest = { server: 'server.mjs', tables: [site], jobs: [{ name: 'count_sites', cadence: '1 day', description: 'Counts sites', readsAllRows: ['Site'] }] }
    expect(() => validateAppJobs('places', manifest as unknown as Parameters<typeof validateAppJobs>[1], new Set())).not.toThrow()
  })

  test('app code may name it as its own Table', () => {
    registerAppTables('places', ['Site', 'places.zone'])
    expect(isAppsOwnTable('places', 'Site')).toBe(true)
    expect(isAppsOwnTable('places', 'places.zone')).toBe(true)
    expect(isAppsOwnTable('places', 'Comment')).toBe(false)
    expect(isAppsOwnTable('other', 'Site')).toBe(false)
  })
})

// #1523 after #1524: an app's plainly named Table is renamed like any Table
// the instance made: its new name stays plain, and it stays the app's.
describe("renaming an app's plainly named Table", () => {
  test('keeps the name plain, the app as owner, the rows, the link to it and the app\'s ledger', async ({ admin }) => {
    await handMadeSite(admin)
    await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')
    await admin.post(`/api/table_def/Site/rename`, { to: 'Location' })

    expect(await sql`select name, owner_app, physical_relation from table_def where name in ('Site', 'Location', 'places.Location')`)
      .toEqual([{ name: 'Location', owner_app: 'places', physical_relation: 'location' }])
    expect(await sql`select row_id, region from featherbase.location order by row_id`).toHaveLength(3)
    expect(await sql`select reference_table from column_def where parent = 'Employee' and column_name = 'site'`).toEqual([{ reference_table: 'Location' }])
    expect(await sql`select tables from installed_app where name = 'places'`).toEqual([{ tables: ['Location'] }])
  })

  test('refuses a new name with an app prefix', async ({ admin }) => {
    await handMadeSite(admin)
    await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')
    await expect(renameTable('Site', 'places.location')).rejects.toMatchObject({ type: 'ValidationError' })
    expect(await sql`select name from table_def where owner_app = 'places'`).toEqual([{ name: 'Site' }])
  })
})

describe("the differences from what an app declares cover a Table it took over", () => {
  test("the instance's own column on Site is listed", async ({ admin }) => {
    await handMadeSite(admin)
    await install(admin, await appPackage('places', '0.1.0', [declaredSite]), 'places')
    expect(await appTableDifferences('places', [declaredSite])).toEqual(['Site.region is a column the app does not declare'])
  })
})
