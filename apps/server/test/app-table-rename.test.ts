// #1523: an admin renames an app's Table like any other; it stays the app's,
// and another app's links follow it. The access log says who renamed it.
import { describe, expect } from 'vitest'
import { test } from './pg-test'
import { scenarioFor } from './scenario'
import { sql } from '../src/db'
import { provisionApp } from '../src/app-lifecycle'
import { createTable } from '../src/table-engine'
import { renameTable } from '../src/table-rename'

const scenario = scenarioFor(test, 'trusted-runtime-packages')

async function masterAndVisits() {
  await provisionApp('md', () => createTable({ name: 'md.site', label: 'Site', columns: [{ column_name: 'title', column_type: 'Data' }] }, 'md'))
  await provisionApp('visits', () => createTable({ name: 'visits.visit', label: 'Visit',
    columns: [{ column_name: 'site', column_type: 'Reference', reference_table: 'md.site' }] }, 'visits'))
  await sql`insert into md.site (row_id, title) values ('s1', 'Anna Nagar')`
  await sql`insert into visits.visit (row_id, site) values ('v1', 's1')`
  await sql`insert into installed_app (name, tables, enabled) values ('md', ${sql.json(['md.site'])}, true), ('visits', ${sql.json(['visits.visit'])}, true)`
}

describe("an admin renames an app's Table", () => {
  scenario("A renamed master table keeps another app's links", async ({ admin: _admin }, step) => {
    await step("an app with a Site table, and another app whose visits each link to a site", masterAndVisits)
    await step('the user renames Site to Location', () => provisionApp('md', () => renameTable('md.site', 'location', 'admin@example.com')))
    await step('each visit still links to its site, now in Location', async () => {
      expect(await sql`select reference_table from column_def where parent = 'visits.visit' and column_name = 'site'`).toEqual([{ reference_table: 'md.location' }])
      expect(await sql`select v.row_id, s.title from visits.visit v join md.location s on s.row_id = v.site`).toEqual([{ row_id: 'v1', title: 'Anna Nagar' }])
      expect(await sql`select owner_app, physical_schema, physical_relation from table_def where name = 'md.location'`)
        .toEqual([{ owner_app: 'md', physical_schema: 'md', physical_relation: 'location' }])
      expect(await sql`select tables from installed_app where name = 'md'`).toEqual([{ tables: ['md.location'] }])
    })
    await step('the access log records that the user renamed Site to Location', async () => {
      expect(await sql`select "user", ref_table, reference_name from access_log where operation = 'rename_table'`)
        .toEqual([{ user: 'admin@example.com', ref_table: 'md.site', reference_name: 'md.location' }])
    })
  })

  test("a new name in another app's namespace is refused, and the Table keeps its name", async () => {
    await masterAndVisits()
    await expect(provisionApp('md', () => renameTable('md.site', 'visits.site')))
      .rejects.toMatchObject({ type: 'ValidationError', message: "visits.site is not a name for one of md's Tables" })
    expect(await sql`select name from table_def where owner_app = 'md'`).toEqual([{ name: 'md.site' }])
  })

  test('a Table a classic installed app lists keeps its place in that app when renamed', async ({ admin }) => {
    await admin.post('/api/table_def', { name: 'Classic Item', columns: [{ column_name: 'title', column_type: 'Data' }] })
    await sql`insert into installed_app (name, tables, enabled) values ('classic', ${sql.json(['Classic Item'])}, true)`
    await admin.post(`/api/table_def/${encodeURIComponent('Classic Item')}/rename`, { to: 'Classic Thing' })
    expect(await sql`select tables from installed_app where name = 'classic'`).toEqual([{ tables: ['Classic Thing'] }])
  })
})
