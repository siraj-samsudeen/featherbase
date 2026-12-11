// A source-bound deployment is reproducible from a manifest: the app
// declares WHICH sources to connect and WHICH relations to reflect, install
// materializes both, uninstall removes exactly what it created.
//
// Verified against LOCAL fixture schemas — never the real Railway/MotherDuck
// stores. A developer machine carries the production credentials in
// apps/server/.env, so a test that "just checks it parses" by installing the
// real manifest would dial production; that mistake was made once already.
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest'
import postgres from 'postgres'
import { test } from './pg-test'
import { EXTERNAL_DATABASE_URL } from './external-database'
import { sql } from '../src/db'
import { invalidateSources } from '../src/sources/registry'
import { expectStatus } from './fixtures'

const ENV_VAR = 'APPSRC_FIXTURE_URL'
process.env[ENV_VAR] = EXTERNAL_DATABASE_URL

let cli: ReturnType<typeof postgres>

beforeAll(async () => {
  cli = postgres(EXTERNAL_DATABASE_URL, { max: 2 })
  await cli.unsafe(`drop schema if exists appsrc cascade`)
  await cli.unsafe(`create schema appsrc`)
  await cli.unsafe(`
    create table appsrc.lease (
      extractor text primary key,
      holder text,
      updated_at timestamptz not null default now()
    )`)
  await cli.unsafe(`
    create table appsrc.run (
      run_id text primary key,
      phase text,
      updated_at timestamptz not null default now()
    )`)
})

beforeEach(async () => {
  await cli.unsafe(`truncate appsrc.lease, appsrc.run`)
  await cli.unsafe(`insert into appsrc.lease (extractor, holder) values ('sap', 'box-1')`)
  await cli.unsafe(`insert into appsrc.run (run_id, phase) values ('R-1', 'done')`)
})

afterAll(async () => {
  invalidateSources()
  await cli.unsafe(`drop schema if exists appsrc cascade`)
  await cli.end({ timeout: 2 })
})

const MANIFEST = {
  name: 'appsrc-demo',
  sources: [
    {
      name: 'appsrc-fixture',
      engine: 'postgres' as const,
      url_env: ENV_VAR,
      default_schema: 'appsrc',
      access: 'read_only' as const,
      reflect: {
        schema: 'appsrc',
        prefix: 'Demo',
        module: 'Demo Sources',
        tables: ['appsrc.lease', 'appsrc.run'],
      },
    },
  ],
}

describe('app manifests can declare Data Sources and reflections', () => {
  test('install materializes the source and its reflected Tables', async ({ admin }) => {
    invalidateSources()
    const res = await admin.post<{ tables: string[]; sources: string[] }>('/api/install_app', {
      manifest: MANIFEST,
    })
    expect(res.sources).toEqual(['appsrc-fixture'])
    expect(res.tables.sort()).toEqual(['Demo Lease', 'Demo Run'])

    // The bound Tables actually read from the fixture schema.
    const meta = (await admin.get('/api/table/Demo%20Lease:meta')) as Record<string, unknown>
    expect(meta.data_source).toBe('appsrc-fixture')
    expect(meta.external_table).toBe('lease')
    expect(meta.source_writable).toBe(false) // read_only source
    const list = (await admin.get(
      `/api/table/Demo%20Lease?fields=${encodeURIComponent('["row_id","holder"]')}`,
    )) as { data: { row_id: string; holder: string }[]; total: number }
    expect(list.total).toBe(1)
    expect(list.data[0]).toMatchObject({ row_id: 'sap', holder: 'box-1' })
  })

  test('uninstall removes the reflected Tables and the source it created', async ({ admin }) => {
    invalidateSources()
    await admin.post('/api/install_app', { manifest: MANIFEST })
    await admin.post('/api/uninstall_app', { name: 'appsrc-demo' })

    const tables = await sql`
      select name from table_def where name in ('Demo Lease', 'Demo Run')`
    expect(tables).toHaveLength(0)
    const [src] = await sql`select 1 from data_source where row_id = 'appsrc-fixture'`
    expect(src).toBeUndefined()
    // The foreign schema is untouched — uninstall never issues DDL upstream.
    const rows = await cli`select extractor from appsrc.lease`
    expect(rows).toHaveLength(1)
  })

  test('a pre-existing source is ADOPTED, not recreated, and survives uninstall', async ({
    admin,
  }) => {
    invalidateSources()
    // The operator created the source by hand first.
    await admin.post('/api/table/Data%20Source', {
      row_id: 'appsrc-fixture',
      engine: 'postgres',
      url_env: ENV_VAR,
      default_schema: 'appsrc',
      access: 'read_only',
    })
    const res = await admin.post<{ sources: string[] }>('/api/install_app', { manifest: MANIFEST })
    expect(res.sources).toEqual([]) // adopted, so not recorded
    await admin.post('/api/uninstall_app', { name: 'appsrc-demo' })
    const [src] = await sql`select 1 from data_source where row_id = 'appsrc-fixture'`
    expect(src).toEqual({ '?column?': 1 }) // predated the app — never removed
  })

  test('uninstall tolerates an already deleted owned source without removing an adopted source', async ({ admin }) => {
    const name = 'appsrc-unbound'
    const owned = 'appsrc-owned'
    const adopted = 'appsrc-adopted'
    await admin.post('/api/table/Data%20Source', {
      row_id: adopted,
      engine: 'postgres',
      url_env: ENV_VAR,
      default_schema: 'appsrc',
      access: 'read_write',
    })
    const before = await sql`select * from data_source where row_id = ${adopted}`
    const manifest = {
      name,
      sources: [owned, adopted].map(source => ({
        name: source,
        engine: 'postgres',
        url_env: ENV_VAR,
        default_schema: 'appsrc',
        access: 'read_only',
      })),
    }
    const installed = await admin.fetch('/api/install_app', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ manifest }),
    })
    await expectStatus(installed, 201)
    expect(await installed.json()).toEqual({
      name, tables: [], roles: [], perms: [], fixtures: [], sources: [owned], adopted: [],
    })
    expect(await sql`select tables, sources from installed_app where name = ${name}`)
      .toEqual([{ tables: [], sources: [owned] }])
    expect(await sql`select row_id, access from data_source where row_id = ${owned}`)
      .toEqual([{ row_id: owned, access: 'read_only' }])
    expect(await sql`select * from data_source where row_id = ${adopted}`).toEqual(before)
    expect(await sql`select name from table_def where data_source in (${owned}, ${adopted})`).toEqual([])

    const deleted = await admin.fetch(`/api/table/Data%20Source/${owned}`, { method: 'DELETE' })
    await expectStatus(deleted, 200)
    expect(await deleted.json()).toEqual({ ok: true })
    expect(await sql`select row_id from data_source where row_id = ${owned}`).toEqual([])
    // Ordinary source deletion leaves the app's genuine ownership record intact.
    expect(await sql`select tables, sources from installed_app where name = ${name}`)
      .toEqual([{ tables: [], sources: [owned] }])

    const uninstalled = await admin.fetch('/api/uninstall_app', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    await expectStatus(uninstalled, 200)
    expect(await uninstalled.json()).toEqual({ name, removed: [] })
    expect(await sql`select name from installed_app where name = ${name}`).toEqual([])
    expect(await sql`select row_id from data_source where row_id = ${owned}`).toEqual([])
    expect(await sql`select * from data_source where row_id = ${adopted}`).toEqual(before)
    expect(await cli`select extractor, holder from appsrc.lease`).toEqual([{ extractor: 'sap', holder: 'box-1' }])
  })

  test('a relation the source does not have fails the install loudly', async ({ admin }) => {
    invalidateSources()
    await expect(
      admin.post('/api/install_app', {
        manifest: {
          ...MANIFEST,
          name: 'appsrc-bad',
          sources: [
            {
              ...MANIFEST.sources[0],
              reflect: { ...MANIFEST.sources[0].reflect, tables: ['appsrc.nope'] },
            },
          ],
        },
      }),
    ).rejects.toMatchObject({ status: 417 })
  })

  test('a CSV folder source names its folder and no variable', async ({ admin }) => {
    const res = await admin.post<{ sources: string[] }>('/api/install_app', {
      manifest: { name: 'appsrc-csv', sources: [{ name: 'appsrc-csv-folder', engine: 'csv-folder', root_path: 'appsrc-folder' }] },
    })
    expect(res.sources).toEqual(['appsrc-csv-folder'])
    const [src] = await sql`select url_env, root_path from data_source where row_id = 'appsrc-csv-folder'`
    expect(src).toEqual({ url_env: null, root_path: 'appsrc-folder' })
  })

  test('a manifest may not carry a connection string, only an env var name', async ({ admin }) => {
    await expect(
      admin.post('/api/install_app', {
        manifest: {
          name: 'appsrc-secret',
          sources: [
            {
              name: 'appsrc-secret-src',
              engine: 'postgres',
              url_env: 'postgres://user:pw@host/db',
            },
          ],
        },
      }),
    ).rejects.toMatchObject({ status: 417 })
  })
})

// NOTE: the Rama instance manifest deliberately does NOT live in this repo —
// it is Rama-specific config and lives beside the pipelines it points at, in
// rama_dw/featherbase/manifest.json. What belongs here is the MECHANISM, and
// the guard below is the rule that manifest depends on: a manifest may never
// carry a credential, only the NAME of an environment variable.
describe('a manifest never carries a credential', () => {
  test('every source shape that looks like a connection string is refused', async ({ admin }) => {
    for (const url_env of [
      'postgres://user:pw@host/db',
      'md:?motherduck_token=abc',
      '/var/secrets/token',
    ]) {
      await expect(
        admin.post('/api/install_app', {
          manifest: {
            name: `appsrc-secret-${url_env.length}`,
            sources: [{ row_id: 'appsrc-secret-src', engine: 'postgres', url_env }],
          },
        }),
      ).rejects.toMatchObject({ status: 417 })
    }
  })
})
