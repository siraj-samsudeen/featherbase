// access-overview's fenced scenarios (#1466), rendered in jsdom against the real in-process server. Each test is one
// scenario of the access-overview spec, step by step. Every name and row is made up.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { tableHref } from 'shared'
import { sql } from 'server/src/db'
import { invalidateMeta } from 'server/src/meta'
import { discoverPackages } from 'server/src/runtime-packages'
import { createUserWithRole, expectRefused, grantRole, makeTable, tableRef } from 'server/test/fixtures'
import { ANSWER, APP, removeScopedFolders, writeApp } from 'server/test/scoped-proof-app'
import { scenarioFor } from 'server/test/scenario'
import { test, expect, renderSession, byTestId, type Session } from '../pg-test'

const scenario = scenarioFor(test, 'access-overview')

const LIST = '/featherbase/admin/access/tables'
const VISITS = tableRef('Vendor Visits')
const VENDORS = tableRef('Vendors')
const NOTES = tableRef('Member Notes')
const LONG = { timeout: 20_000 }
const pathOf = (router: unknown) => (router as { state: { location: { pathname: string } } }).state.location.pathname

async function visits(admin: TestClient, rule: Record<string, unknown> | null = null) {
  await makeTable(admin, { name: VISITS.name, id_pattern: 'prompt', row_rule: rule, columns: [
    { column_name: 'store_code', label: 'Store code', column_type: 'Data' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
  ] })
}
/** "Member Notes", which an app's access policy keeps to the role "Notes Member". */
async function memberNotes(admin: TestClient) {
  await makeTable(admin, { name: NOTES.name, row_rule: { kind: 'all' }, columns: ['body'] })
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Notes Member' } })
  // an app's migration sets a policy; here it is written as that leaves it
  await sql`update featherbase.table_def set access_policy = ${sql.json({ version: 1, roles: ['Notes Member'] })} where name = ${NOTES.name}`
  invalidateMeta(NOTES.name)
}
/** The list, loaded. A Session is a chain that is awaited, so it is handed back inside an object. */
async function open(client: TestClient) {
  const rendered = await renderSession(LIST, client)
  await screen.findByRole('table', { name: 'Access to Tables' }, LONG)
  return rendered
}
/** One Table's line, by the Table's name. */
const lineOf = (table: string) => byTestId(`access-line-${table}`)
const lineEl = (table: string) => screen.getByTestId(`access-line-${table}`)
const listed = (table: string) => screen.queryByTestId(`access-line-${table}`) !== null
/** A record shown as a link to it, within an element: no verb finds a link by the record it names. */
const recordLink = (within_: HTMLElement, table: string, row: string) => within_.querySelector(`a[data-record-link="link"][data-table="${table}"][data-row="${row}"]`)
/** A filter by the words it starts with: its name ends in its count, which no verb leaves out. */
const chip = (name: RegExp) => within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name })
const pick = (name: RegExp) => userEvent.click(chip(name))

afterEach(removeScopedFolders)

describe('access-overview', () => {
  scenario('One line per table', async ({ admin }, step) => {
    let session!: Session
    let router: unknown
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving each person their own rows and the rows naming them as "Host"', async () => {
      await visits(admin, { kind: 'own', columns: ['host'] })
      await grantRole(admin, { table: VISITS.name, role: 'Store Staff', can_read: true })
    })
    await step('a sub-table "Visit Items" and a view "Recent Visits" of "Vendor Visits"', async () => {
      await makeTable(admin, { name: 'Visit Items', kind: 'sub_table', columns: ['what'] })
      await admin.post('/api/table_def', { name: 'Recent Visits', kind: 'view', view_of: VISITS.name, view_filters: [['store_code', '=', 'N1']] })
    })
    await step('a System Manager opens the list of access to tables', async () => { ;({ session, router } = await open(admin)) })
    await step('"Vendor Visits" is listed with no app, reached by "Store Staff", read as "Their own" by "Host"', async () => {
      await session.assertText('Who reaches each Table, and which of its rows they read.')
      // the columns, in the mockup's order
      expect(within(screen.getByRole('table', { name: 'Access to Tables' })).getAllByRole('columnheader').map((th) => th.textContent))
        .toEqual(['Table', 'App', 'Who reaches it', 'Which rows they read', 'Also narrowed by', 'Action'])
      expect(within(lineEl(VISITS.name)).getByRole('rowheader')).toHaveTextContent('Vendor Visits')
      const cells = within(lineEl(VISITS.name)).getAllByRole('cell').map((cell) => cell.textContent)
      expect(cells).toEqual(['—', 'Store Staff', 'Their ownHost', '', 'Open'])
      // a Table and a role are records: each is a link
      expect(recordLink(lineEl(VISITS.name), 'Table', VISITS.name)).toHaveAttribute('href', `${tableHref(VISITS.name)}/access`)
      expect(recordLink(lineEl(VISITS.name), 'Role', 'Store Staff')).toHaveTextContent('Store Staff')
      expect(lineEl(VISITS.name).querySelector('[data-testid="rule-tag"] [data-chip]')).toHaveAttribute('data-chip', 'green')
    })
    await step('"Visit Items" and "Recent Visits" are not listed', () => {
      expect(listed('Visit Items')).toBe(false)
      expect(listed('Recent Visits')).toBe(false)
    })
    await step('the line leads to the access page of "Vendor Visits"', async () => {
      await session.within(lineOf(VISITS.name), (line) => line.clickLink('Open'))
      await session.assertText('Access to Vendor Visits')
      expect(pathOf(router)).toBe(`${tableHref(VISITS.name)}/access`)
    })
  })

  scenario('An app\'s table names its app', async ({ admin }, step) => {
    await step('an app brings the table "answer"', async () => {
      expect(await discoverPackages([await writeApp()])).toEqual([])
      await admin.post('/api/install_app', { name: APP })
    })
    await step('a System Manager opens the list of access to tables', async () => { await open(admin) })
    await step('"answer" names its app, leading to that app\'s details', () => {
      const app = recordLink(lineEl(ANSWER), 'Installed App', APP)
      expect(app).toHaveTextContent('Scoped Table proof')
      expect(app).toHaveAttribute('href', `/featherbase/admin/apps?app=${APP}`)
    })
  })

  scenario('Someone who is not a System Manager is sent away', async ({ admin, createUser }, step) => {
    let reader!: TestClient
    let router: unknown
    await step('a user who opens the Admin but is not a System Manager', async () => {
      // Person opens the Admin (#410)
      reader = await createUserWithRole(admin, createUser, { role: 'Store Staff', table: 'Person', can_read: true })
    })
    await step('the user opens the list of access to tables', async () => { ;({ router } = await renderSession(LIST, reader)) })
    await step('the user is sent to the Admin\'s home', async () => {
      await waitFor(() => expect(pathOf(router)).not.toBe(LIST), LONG)
      expect(pathOf(router).startsWith('/featherbase/admin')).toBe(true)
      expect(screen.queryByTestId('access-tables')).not.toBeInTheDocument()
    })
    await step('the server refuses them the list', () => expectRefused(reader.get('/api/access/tables'), 403, 'System Manager').then(() => {}))
  })

  scenario('A table with no rule offers to set it up', async ({ admin }, step) => {
    let router: unknown
    await step('a table "Vendor Visits" with no row rule and no grants', () => visits(admin))
    await step('a System Manager opens the list of access to tables', async () => { ;({ router } = await open(admin)) })
    await step('"Vendor Visits" reads "System Managers only" and "Closed · no rule yet"', () => {
      const cells = within(lineEl(VISITS.name)).getAllByRole('cell').map((cell) => cell.textContent)
      expect(cells.slice(1, 3)).toEqual(['System Managers only', 'Closed · no rule yet'])
      expect(lineEl(VISITS.name).querySelector('[data-testid="rule-tag"] [data-chip]')).toHaveAttribute('data-chip', 'red')
    })
    await step('its action is "Set up"', async () => {
      const action = within(lineEl(VISITS.name)).getByTestId('access-action')
      expect(action).toHaveTextContent('Set up')
      expect(action).toHaveAttribute('href', `${tableHref(VISITS.name)}/access`)
      expect(pathOf(router)).toBe(LIST)
    })
  })

  scenario('A table everyone reads whole is a warning', async ({ admin }, step) => {
    await step('a table "Vendor Visits" that everyone who signs in may read, giving every row', async () => {
      await visits(admin, { kind: 'all' })
      await grantRole(admin, { table: VISITS.name, role: 'All', can_read: true })
    })
    await step('a table "Vendors" that the role "Store Staff" may read, giving every row', async () => {
      await makeTable(admin, { name: VENDORS.name, row_rule: { kind: 'all' }, columns: ['title'] })
      await grantRole(admin, { table: VENDORS.name, role: 'Store Staff', can_read: true })
    })
    await step('a System Manager opens the list of access to tables', async () => { await open(admin) })
    const tag = (table: string) => lineEl(table).querySelector('[data-testid="rule-tag"] [data-chip]')!
    await step('"Vendor Visits" reads "Everyone who signs in" and its "Every row" is marked as a warning', () => {
      expect(within(lineEl(VISITS.name)).getAllByRole('cell')[1]).toHaveTextContent('Everyone who signs in')
      expect(tag(VISITS.name)).toHaveTextContent('Every row')
      expect(tag(VISITS.name)).toHaveAttribute('data-chip', 'amber')
    })
    await step('"Vendors" reads "Every row" with no warning', () => {
      expect(tag(VENDORS.name)).toHaveTextContent('Every row')
      expect(tag(VENDORS.name)).toHaveAttribute('data-chip', 'grey')
    })
    await step('the action of each is "Open"', () => {
      for (const table of [VISITS.name, VENDORS.name]) expect(within(lineEl(table)).getByTestId('access-action')).toHaveTextContent('Open')
    })
  })

  scenario('A grant for a person\'s own rows is said, and counts as narrowed', async ({ admin }, step) => {
    await step('a table "Vendor Visits" whose rule gives every row, which everyone who signs in may read for the rows they created only', async () => {
      await visits(admin, { kind: 'all' })
      await grantRole(admin, { table: VISITS.name, role: 'All', can_read: true, own_rows_only: true })
    })
    await step('a System Manager opens the list of access to tables', async () => { await open(admin) })
    await step('"Vendor Visits" reads "Everyone who signs in" and, beneath it, "their own rows only"', () => {
      const who = within(lineEl(VISITS.name)).getAllByRole('cell')[1]!
      expect(who).toHaveTextContent('Everyone who signs in')
      expect(within(who).getByTestId('own-rows-only')).toHaveTextContent('their own rows only')
    })
    await step('its "Every row" is not marked as a warning', () => {
      const tag = lineEl(VISITS.name).querySelector('[data-testid="rule-tag"] [data-chip]')!
      expect(tag).toHaveTextContent('Every row')
      expect(tag).toHaveAttribute('data-chip', 'grey')
    })
    await step('"Vendor Visits" is among the tables under "Narrowed"', async () => {
      await pick(/^Narrowed/)
      expect(listed(VISITS.name)).toBe(true)
      await pick(/^Everyone reads every row/)
      expect(listed(VISITS.name)).toBe(false)
    })
  })

  scenario('Data Scope and an access policy are named', async ({ admin, createUser }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" where one person has a Data Scope', async () => {
      await visits(admin, { kind: 'all' })
      const asha = await createUser({})
      await admin.post(VISITS.url, { row_id: 'visit-1', store_code: 'N1' })
      await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISITS.name, for_value: 'visit-1' } })
    })
    await step('a table "Member Notes" whose access policy admits only the role "Notes Member"', () => memberNotes(admin))
    await step('a System Manager opens the list of access to tables', async () => { ;({ session } = await open(admin)) })
    await step('"Vendor Visits" says Data Scope limits 1 person, leading to the Data Scopes on "Vendor Visits"', async () => {
      await session.within(lineOf(VISITS.name), (line) => line.within(byTestId('also-narrowed'), (cell) => cell.assertText('Data Scope: 1 person')))
      const link = within(lineEl(VISITS.name)).getByRole('link', { name: '1 person' })
      const href = new URL(link.getAttribute('href')!, 'http://made-up.invalid')
      expect(href.pathname).toBe(tableHref('Data Scope'))
      // the address carries the filters as the list reads them: text, which the router quotes once more
      expect(JSON.parse(JSON.parse(href.searchParams.get('filters')!) as string)).toEqual([['allow_table', 'in', [VISITS.name]]])
    })
    await step('"Member Notes" says its app policy admits only "Notes Member"', async () => {
      await session.within(lineOf(NOTES.name), (line) => line.within(byTestId('also-narrowed'), (cell) => cell.assertText('App policy: only Notes Member')))
      expect(recordLink(lineEl(NOTES.name), 'Role', 'Notes Member')).toHaveTextContent('Notes Member')
    })
  })

  scenario('The filters count and narrow', async ({ admin }, step) => {
    let session!: Session
    let all = 0
    await step('a table "Vendor Visits" with no row rule', () => visits(admin))
    await step('a table "Vendors" that everyone who signs in may read, giving every row', async () => {
      await makeTable(admin, { name: VENDORS.name, row_rule: { kind: 'all' }, columns: ['title'] })
      await grantRole(admin, { table: VENDORS.name, role: 'All', can_read: true })
    })
    await step('a table "Member Notes" whose access policy admits only the role "Notes Member"', () => memberNotes(admin))
    await step('a table "Store Notes" that gives each person their own rows', () => makeTable(admin, { name: 'Store Notes', row_rule: { kind: 'own' }, columns: ['body'] }).then(() => {}))
    await step('a System Manager opens the list of access to tables', async () => { ;({ session } = await open(admin)) })
    await step('each filter says how many tables it holds', async () => {
      const lines = (await admin.get<{ data: { rule: { kind: string } | null; everyone_reads_whole: boolean; data_scope_people: number; policy: unknown; own_readers: string[] }[] }>('/api/access/tables')).data
      all = lines.length
      // narrowed: by a grant for their own rows, the rule itself, a Data Scope or an app policy
      const narrowed = lines.filter((l) => l.data_scope_people > 0 || l.policy || l.own_readers.length > 0 || (l.rule && l.rule.kind !== 'all' && !l.everyone_reads_whole))
      const counts = [all, lines.filter((l) => l.everyone_reads_whole).length, lines.filter((l) => !l.rule).length, narrowed.length]
      const chips = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button')
      expect(chips.map((button) => button.textContent)).toEqual([`All ${counts[0]}`, `Everyone reads every row ${counts[1]}`, `Closed, no rule yet ${counts[2]}`, `Narrowed ${counts[3]}`])
      // these three Tables are among them, whatever else the instance holds
      for (const count of counts.slice(1)) expect(count).toBeGreaterThanOrEqual(1)
      expect(chips[0]).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getAllByRole('row')).toHaveLength(all + 1)
    })
    const shows = (yes: string, no: string) => { expect(listed(yes)).toBe(true); expect(listed(no)).toBe(false) }
    await step('"Closed, no rule yet" lists "Vendor Visits" and not "Vendors"', async () => {
      await pick(/^Closed, no rule yet/)
      expect(chip(/^Closed, no rule yet/)).toHaveAttribute('aria-pressed', 'true')
      shows(VISITS.name, VENDORS.name)
    })
    await step('"Everyone reads every row" lists "Vendors" and not "Vendor Visits"', async () => {
      await pick(/^Everyone reads every row/)
      shows(VENDORS.name, VISITS.name)
    })
    await step('"Narrowed" lists "Member Notes" and "Store Notes", and not "Vendors"', async () => {
      await pick(/^Narrowed/)
      shows(NOTES.name, VENDORS.name)
      shows('Store Notes', VISITS.name)
    })
    await step('searching "vendor v" under "All" lists "Vendor Visits" and not "Vendors"', async () => {
      await pick(/^All/)
      await session.fillIn('Search Tables', 'vendor v')
      shows(VISITS.name, VENDORS.name)
      // a search nothing matches says so
      await session.fillIn('Search Tables', 'no such table').assertText('No Table matches “no such table”')
    })
  })

  scenario('The Access group leads to its screens', async ({ admin }, step) => {
    let session!: Session
    let router: unknown
    await step('a System Manager in the Admin', async () => { ;({ session, router } = await renderSession('/featherbase/admin/all-tables', admin)) })
    await step('they look at the sidebar', () => screen.findByTestId('sidebar-group-who-reads', {}, LONG).then(() => {}))
    await step('the group "Access" offers "Tables", "People", "Roles", "Check Access" and "Access Log"', () => {
      const group = within(screen.getByTestId('sidebar-group-who-reads'))
      expect(group.getByRole('heading')).toHaveTextContent('Access')
      expect(group.getAllByRole('link').map((link) => link.textContent)).toEqual(['Tables', 'People', 'Roles', 'Check Access', 'Access Log'])
    })
    await step('"Tables" opens the list of access to tables', async () => {
      await session.within(byTestId('sidebar-group-who-reads'), (group) => group.clickLink('Tables'))
      await screen.findByRole('heading', { name: 'Access to Tables' }, LONG)
      expect(pathOf(router)).toBe(LIST)
      expect(screen.getByTestId('access-tables-link')).toHaveAttribute('aria-current', 'page')
    })
    await step('"People", "Roles" and "Access Log" lead to the lists of those tables', () => {
      const group = within(screen.getByTestId('sidebar-group-who-reads'))
      expect(['People', 'Roles', 'Access Log'].map((name) => group.getByRole('link', { name }).getAttribute('href')))
        .toEqual([tableHref('Person'), tableHref('Role'), tableHref('Access Log')])
    })
    await step('"Check Access" opens the check of one person\'s access', async () => {
      await session.within(byTestId('sidebar-group-who-reads'), (group) => group.clickLink('Check Access'))
      await screen.findByRole('heading', { name: 'Check Access' }, LONG)
      expect(pathOf(router)).toBe('/featherbase/admin/access/check')
      expect(screen.getByTestId('access-check-link')).toHaveAttribute('aria-current', 'page')
    })
  })

  scenario('The group is a System Manager\'s', async ({ admin, createUser }, step) => {
    let reader!: TestClient
    await step('a user who opens the Admin but is not a System Manager', async () => {
      reader = await createUserWithRole(admin, createUser, { role: 'Store Staff', table: 'Person', can_read: true })
    })
    await step('they look at the sidebar', async () => {
      await renderSession('/featherbase/admin/all-tables', reader)
      await screen.findByTestId('sidebar-group-data', {}, LONG)
    })
    await step('there is no group "Access"', () => {
      expect(screen.queryByTestId('sidebar-group-who-reads')).not.toBeInTheDocument()
      expect(screen.queryByTestId('access-tables-link')).not.toBeInTheDocument()
    })
  })
})
