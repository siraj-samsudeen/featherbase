// #1470: web forms, the portal and web pages are removed, and their two Tables with them.
import { expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { test } from './pg-test'
import { sql } from '../src/db'
import { grantRole } from './fixtures'

const MIGRATION = new URL('../migrations/0189_drop_web_form_and_web_page.sql', import.meta.url)
const TABLES = ['Web Form', 'Web Page']

const storageLeft = async () => (await sql<{ form: string | null; page: string | null }[]>`
  select to_regclass('featherbase.web_form')::text as form, to_regclass('featherbase.web_page')::text as page`)[0]
const tablesLeft = async () => (await sql`select name from table_def where name in ${sql(TABLES)}`).map((r) => r.name)
const columnsLeft = async () => (await sql`select 1 from column_def where parent in ${sql(TABLES)}`).length
const homeLinksLeft = async () => (await sql`select 1 from home_page_link where link_to in ${sql(TABLES)}`).length
const websiteCards = async (page: string) => (await sql`select 1 from home_page_link where parent = ${page} and type = 'Card Break' and label = 'Website'`).length
const homeLink = (page: string, position: number, type: string, label: string, link_to: string | null) => sql`
  insert into home_page_link (row_id, created_by, updated_by, parent, parenttype, parentfield, position, label, type, link_to)
  values (${`dwf-${page}-${position}`}, 'Administrator', 'Administrator', ${page}, 'Home Page', 'links', ${position}, ${label}, ${type}, ${link_to})`

test('a migrated database has no Web Form or Web Page Table, and no home page link or Website card for them', async () => {
  expect(await storageLeft()).toEqual({ form: null, page: null })
  expect(await tablesLeft()).toEqual([])
  expect(await columnsLeft()).toBe(0)
  expect(await homeLinksLeft()).toBe(0)
  expect(await websiteCards('system')).toBe(0)
})

test('what points at the two Tables goes with them, as when a Table is deleted', async ({ admin }) => {
  // A database that still has them: a Table of each name and a grant on one.
  for (const name of TABLES) await admin.post('/api/table_def', { name, columns: [{ column_name: 'title', column_type: 'Data' }] })
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Dwf Reader' } })
  await grantRole(admin, { table: 'Web Form', role: 'Dwf Reader', can_read: true })
  await grantRole(admin, { table: 'Person', role: 'Dwf Reader', can_read: true })
  // Two home pages with a Website card: one holds only the two Tables, the other also a link someone added.
  await sql`insert into home_page (row_id, label) values ('dwf-plain', 'Plain'), ('dwf-added', 'Added')`
  await homeLink('dwf-plain', 1, 'Card Break', 'Website', null)
  await homeLink('dwf-plain', 2, 'Link', 'Web Page', 'Web Page')
  await homeLink('dwf-plain', 3, 'Link', 'Web Form', 'Web Form')
  await homeLink('dwf-plain', 4, 'Card Break', 'People', null)
  await homeLink('dwf-plain', 5, 'Link', 'Person', 'Person')
  await homeLink('dwf-added', 1, 'Card Break', 'Website', null)
  await homeLink('dwf-added', 2, 'Link', 'Web Page', 'Web Page')
  await homeLink('dwf-added', 3, 'Link', 'Person', 'Person')

  await sql.unsafe(readFileSync(MIGRATION, 'utf8'))

  expect(await storageLeft()).toEqual({ form: null, page: null })
  expect(await tablesLeft()).toEqual([])
  expect(await columnsLeft()).toBe(0)
  expect(await homeLinksLeft()).toBe(0)
  // The card left empty goes; the card that still holds a link stays, with that link.
  expect(await sql`select label from home_page_link where parent = 'dwf-plain' order by position`).toEqual([{ label: 'People' }, { label: 'Person' }])
  expect(await sql`select label from home_page_link where parent = 'dwf-added' order by position`).toEqual([{ label: 'Website' }, { label: 'Person' }])
  expect(await sql`select 1 from permission where ref_table in ${sql(TABLES)}`).toHaveLength(0)
  // A grant on another Table is untouched.
  expect((await sql`select 1 from permission where ref_table = 'Person' and role = 'Dwf Reader'`).length).toBeGreaterThan(0)
})
