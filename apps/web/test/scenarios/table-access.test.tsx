// table-access' fenced scenarios (#1466), rendered in jsdom against the real in-process server. Each test is one
// scenario of the table-access spec, step by step. Every name, store and row is made up.
import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe } from 'vitest'
import { resolve } from 'node:path'
import type { TestClient } from 'feather-testing-postgres'
import { tableHref } from 'shared'
import { sql } from 'server/src/db'
import { discoverPackages } from 'server/src/runtime-packages'
import { createUserWithRole, grantRole, makeTable, tableRef } from 'server/test/fixtures'
import { ANSWER, APP, removeScopedFolders, writeApp } from 'server/test/scoped-proof-app'
import { scenarioFor } from 'server/test/scenario'
import { clearSession } from '../../src/lib/import-session'
import { test, expect, renderSession, byTestId, onScreen, type Session } from '../pg-test'

const scenario = scenarioFor(test, 'table-access')

const VISITS = tableRef('Vendor Visits')
const VENDORS = tableRef('Vendors')
const ITEMS = tableRef('Visit Items')
const SETTINGS = tableRef('Visit Settings')
const accessPage = (table: string) => `${tableHref(table)}/access`
const LONG = { timeout: 20_000 }
const pathOf = (router: unknown) => (router as { state: { location: { pathname: string } } }).state.location.pathname

/** "Vendor Visits": a store, a host (a person) and the vendor each visit belongs to, holding items. */
async function visits(admin: TestClient, rule: Record<string, unknown> | null = null) {
  await makeTable(admin, { name: VENDORS.name, id_pattern: 'prompt', columns: ['title'] })
  await makeTable(admin, { name: ITEMS.name, kind: 'sub_table', columns: ['what'] })
  await makeTable(admin, { name: VISITS.name, id_pattern: 'prompt', row_rule: rule, columns: [
    { column_name: 'store_code', label: 'Store code', column_type: 'Data' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
    { column_name: 'vendor', label: 'Vendor', column_type: 'Reference', reference_table: VENDORS.name },
    { column_name: 'items', column_type: 'Sub-table', row_table: ITEMS.name },
  ] })
  for (const role of ['Store Staff', 'Store Manager']) await admin.post('/api/save_row', { table: 'Role', row: { row_id: role } })
}

const storedRule = async (table = VISITS.name) => (await sql`select row_rule from featherbase.table_def where name = ${table}`)[0]!.row_rule as unknown
/** The Access page of a Table, as `client`. A Session is a chain that is awaited, so it is handed back inside an object. */
const open = (client: TestClient, table = VISITS.name) => renderSession(accessPage(table), client)
/** A record shown as a link to it: no verb finds a link by the record it names. */
const recordLink = (table: string, row: string) => document.querySelector(`a[data-record-link="link"][data-table="${table}"][data-row="${row}"]`)
/** Save, and wait until the page says it is saved. */
const save = (session: Session) => session.clickButton('Save').within(byTestId('page-header-actions'), (header) => header.assertText('Saved'))

afterEach(removeScopedFolders)

describe('table-access', () => {
  scenario('A new table says it is closed', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" with no row rule', () => visits(admin))
    await step('a System Manager opens the access page of "Vendor Visits"', async () => { ;({ session } = await open(admin)) })
    await step('the page says only System Managers read its rows', () =>
      session.assertText('Access to Vendor Visits').within(byTestId('rule-closed'), (note) => note.assertText('Closed: no rule yet. Only System Managers read its rows.')))
    await step('no row rule is chosen', async () => {
      // the five choices, as the mockup words them and in its order; none is pressed, and there are no words yet
      const cards = within(screen.getByRole('group', { name: 'Which rows they read' })).getAllByRole('button')
      expect(cards.map((card) => card.querySelector('span')!.textContent)).toEqual(['Every row', 'Their own', 'Their places', 'Through another', 'Administrators'])
      for (const card of cards) expect(card).toHaveAttribute('aria-pressed', 'false')
      expect(screen.queryByTestId('rule-words')).not.toBeInTheDocument()
    })
  })

  scenario('Someone who is not a System Manager is told why', async ({ admin, createUser }, step) => {
    let reader!: TestClient
    let session!: Session
    await step('a table "Vendor Visits" with no row rule', () => visits(admin))
    await step('the user may read "Vendor Visits" but is not a System Manager', async () => {
      // Person opens the Admin (#410); reading the Table resolves its address but gives no say over its access
      await grantRole(admin, { table: 'Person', role: 'Store Staff', can_read: true })
      reader = await createUserWithRole(admin, createUser, { role: 'Store Staff', table: VISITS.name, can_read: true })
    })
    await step('the user opens the access page of "Vendor Visits"', async () => { ;({ session } = await open(reader)) })
    await step('the page says a System Manager is needed', () => session.within(byTestId('perm-error'), (error) => error.assertText('System Manager')))
    await step('it shows no grants and no row rule', () => {
      for (const section of ['access-grants', 'access-rule', 'access-limits']) expect(screen.queryByTestId(section)).not.toBeInTheDocument()
    })
  })

  scenario('Another role is given the table', async ({ admin, createUser }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" that the role "Store Staff" may read', async () => {
      await visits(admin, { kind: 'all' })
      await grantRole(admin, { table: VISITS.name, role: 'Store Staff', can_read: true })
      await admin.post(VISITS.url, { row_id: 'visit-1', store_code: 'N1' })
    })
    await step('a System Manager opens the access page of "Vendor Visits"', async () => { ;({ session } = await open(admin)) })
    await step('"Store Staff" is listed and "Store Manager" is not', async () => {
      await session.within(byTestId('access-grants'), (grants) => grants.assertChecked('Store Staff: Read').refuteChecked('Store Staff: Write'))
      // a role is a record: listed, it is a link to it
      expect(recordLink('Role', 'Store Staff')).toHaveTextContent('Store Staff')
      expect(screen.queryByTestId('grant-row-Store Manager')).not.toBeInTheDocument()
    })
    await step('once the System Manager adds "Store Manager" with reading and saves, a Store Manager may read "Vendor Visits"', async () => {
      await session.selectOption('Add a role', 'Store Manager').check('Store Manager: Read')
      await save(session)
      const manager = await createUser({ roles: ['Store Manager'] })
      expect((await manager.get<{ data: { row_id: string }[] }>(VISITS.url)).data.map((row) => row.row_id)).toEqual(['visit-1'])
    })
  })

  scenario('The rule reads in words before it is saved', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" with no row rule and a "Host" naming a person', () => visits(admin))
    await step('a System Manager chooses each person\'s own rows, and the rows naming them as "Host"', async () => {
      ;({ session } = await open(admin))
      await session.clickButton('Their own')
        .within(byTestId('rule-words'), (words) => words.assertText('A person reads the rows they created. System Managers always read every row.'))
        // only the columns that link to Person are offered
        .assertOptions('Add a column', ['Add a column', 'Host'])
        .selectOption('Add a column', 'Host')
    })
    await step('the page says a person reads the rows they created or where they are named in "Host"', () =>
      session.within(byTestId('rule-words'), (words) => words.assertText('In words: A person reads the rows they created, or where they are named in Host. System Managers always read every row.')))
    await step('the table still has no row rule', async () => { expect(await storedRule()).toBeNull() })
    await step('once saved, "Vendor Visits" gives each person their own rows and the rows naming them as "Host"', async () => {
      await save(session)
      expect(await storedRule()).toEqual({ kind: 'own', columns: ['host'] })
    })
    await step('the change is in the Access Log', async () => {
      const logged = await sql`select scope from featherbase.access_log where operation = 'set_row_rule' and ref_table = ${VISITS.name}`
      expect(logged.map((row) => row.scope)).toEqual([JSON.stringify({ kind: 'own', columns: ['host'] })])
    })
  })

  scenario('Some roles are given every row', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" that gives each person their own rows', () => visits(admin, { kind: 'own' }))
    await step('a System Manager names the role "Store Manager" as reading every row, and saves', async () => {
      ;({ session } = await open(admin))
      await session.within(byTestId('access-rule'), (rule) => rule
        .selectOption('Add a role', 'Store Manager')
        .assertText('Those holding Store Manager read every row.'))
      // a role is a record: picked, and in the sentence, it is a link to it
      expect(document.querySelectorAll('[data-testid="access-rule"] a[data-record-link="link"][data-table="Role"][data-row="Store Manager"]')).toHaveLength(2)
      await save(session)
    })
    await step('"Vendor Visits" gives every row to the role "Store Manager"', async () => {
      expect(await storedRule()).toEqual({ kind: 'own', whole_for: ['Store Manager'] })
    })
  })

  scenario('Rows are read through the table they belong to', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" with no row rule, each visit belonging to a row of "Vendors"', () => visits(admin))
    await step('a System Manager chooses the rows of a "Vendors" row a person can read, and saves', async () => {
      ;({ session } = await open(admin))
      await session.clickButton('Through another')
        .within(byTestId('rule-words'), (words) => words.assertText('Choose the column that says which row each row belongs to.'))
        .selectOption('The row each row belongs to', 'Vendor')
        .within(byTestId('rule-words'), (words) => words.assertText('A person reads the rows whose Vendor is a Vendors row they can read.'))
      // the Table the column points at is named as a link to it
      expect(within(screen.getByTestId('through-target')).getByRole('link', { name: 'Vendors' })).toHaveAttribute('href', tableHref('Vendors'))
      await save(session)
    })
    await step('"Vendor Visits" follows "Vendors"', async () => { expect(await storedRule()).toEqual({ kind: 'through', column: 'vendor' }) })
  })

  scenario('Rows are read within a person\'s places', async ({ admin }, step) => {
    let session!: Session
    await step('an org chart that gives people stores and sections', async () => {
      // the place provider, and an app that reads rows by store and by section
      expect(await discoverPackages([await writeApp(), resolve('../..', 'test-apps/fixtures/place-roster')])).toEqual([])
      for (const name of [APP, 'placeroster']) await admin.post('/api/install_app', { name })
    })
    await step('a table "Vendor Visits" with no row rule, each visit naming a store', () => visits(admin))
    await step('a System Manager chooses a person\'s places, with the store read from the visit\'s store, and saves', async () => {
      ;({ session } = await open(admin))
      await session.clickButton('Their places')
        // one picker per kind of place the instance reads rows by, each offering the Table's plain columns
        .assertOptions('Their section is in', ['Not read by section', 'Store code', 'Host', 'Vendor'])
        .selectOption('Their store is in', 'Store code')
        .within(byTestId('rule-words'), (words) => words.assertText('by store (Store code), and the rows they created.'))
      await save(session)
    })
    await step('"Vendor Visits" gives each person the visits at their stores', async () => {
      expect(await storedRule()).toEqual({ kind: 'places', columns: { store: 'store_code' } })
    })
  })

  scenario('Places with nothing to read them from', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" that gives every row to those granted it', () => visits(admin, { kind: 'all' }))
    await step('a System Manager chooses a person\'s places, names no place, and saves', async () => {
      ;({ session } = await open(admin))
      await session.clickButton('Their places').clickButton('Save')
    })
    await step('the reason is shown beside the places choice', () =>
      session.within(byTestId('access-rule'), (rule) => rule.within(byTestId('rule-error'), (error) => error.assertText('Map at least one scope filter to a column')))
        .within(byTestId('page-header-actions'), (header) => header.refuteText('Saved')))
    await step('"Vendor Visits" still gives every row to those granted it', async () => { expect(await storedRule()).toEqual({ kind: 'all' }) })
  })

  scenario('A settings table is read whole or by System Managers', async ({ admin }, step) => {
    let session!: Session
    await step('a settings table "Visit Settings"', () => makeTable(admin, { name: SETTINGS.name, kind: 'settings', columns: ['greeting'] }).then(() => {}))
    await step('a System Manager opens the access page of "Visit Settings"', async () => { ;({ session } = await open(admin, SETTINGS.name)) })
    await step('only every row and System Managers only are offered', async () => {
      await session.within(byTestId('access-rule'), (rule) => rule.assertText('Every row').assertText('Administrators').refuteText('Their own').refuteText('Their places').refuteText('Through another')
        .assertText('A Settings Table has one row'))
    })
  })

  scenario('A sub-table follows the table that holds its rows', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" holding the rows of a sub-table "Visit Items"', () => visits(admin))
    await step('a System Manager opens the access page of "Visit Items"', async () => { ;({ session } = await open(admin, ITEMS.name)) })
    await step('no row rule is offered', async () => {
      await session.assertText('Access to Visit Items')
      expect(screen.queryByRole('group', { name: 'Which rows they read' })).not.toBeInTheDocument()
      expect(screen.queryByTestId('rule-closed')).not.toBeInTheDocument()
    })
    await step('the page says its rows follow "Vendor Visits"', async () => {
      await session.within(byTestId('rule-follows'), (note) => note.assertText('its rows follow the row that holds them'))
      expect(within(screen.getByTestId('rule-follows')).getByRole('link', { name: 'Vendor Visits' })).toHaveAttribute('href', tableHref('Vendor Visits'))
    })
  })

  scenario('The instance\'s rule, and back to the app\'s', async ({ admin }, step) => {
    let session!: Session
    await step('an app brings the table "answer" with a row rule of its own', async () => {
      expect(await discoverPackages([await writeApp(), resolve('../..', 'test-apps/fixtures/place-roster')])).toEqual([])
      for (const name of [APP, 'placeroster']) await admin.post('/api/install_app', { name })
    })
    await step('a System Manager opens the access page of "answer"', async () => { ;({ session } = await open(admin, ANSWER)) })
    await step('the page says the rule is set by the app', async () => {
      await session.within(byTestId('rule-source'), (source) => source.assertText('Set by the Scoped Table proof app.'))
        .within(byTestId('rule-words'), (words) => words.assertText('by store (Store) and section (Section)'))
      // the app is a record: named, it is a link
      expect(recordLink('Installed App', APP)).toHaveTextContent('Scoped Table proof')
      // the app's rule is shown, not offered, until the System Manager asks to change it
      expect(screen.getByRole('button', { name: 'Their places' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Their places' })).toHaveAttribute('aria-pressed', 'true')
    })
    await step('once the System Manager changes it for this instance and saves, the page says it is set on this instance', async () => {
      await session.clickButton('Change for this instance').clickButton('Every row')
      await save(session)
      await session.within(byTestId('rule-source'), (source) => source.assertText('Set on this instance.'))
      expect(await storedRule(ANSWER)).toEqual({ kind: 'all' })
    })
    await step('once they return to the app\'s rule, the page says it is set by the app again', async () => {
      await session.clickButton('Return to the app’s rule').within(byTestId('rule-source'), (source) => source.assertText('Set by the Scoped Table proof app.'))
      expect(await storedRule(ANSWER)).toBeNull()
    })
  })

  scenario('A limited person and a shared row are counted', async ({ admin, createUser }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" where one person has a Data Scope and one visit is shared with another person', async () => {
      await visits(admin, { kind: 'own' })
      const [asha, bram] = [await createUser({}), await createUser({})]
      await admin.post(VISITS.url, { row_id: 'visit-1', store_code: 'N1' })
      await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISITS.name, for_value: 'visit-1' } })
      await admin.post('/api/save_row', { table: 'Share', row: { share_table: VISITS.name, share_name: 'visit-1', person: bram.user, read: true } })
    })
    await step('a System Manager opens the access page of "Vendor Visits"', async () => { ;({ session } = await open(admin)) })
    await step('the page says Data Scope limits 1 person', () => session.within(byTestId('limit-scope'), (line) => line.assertText('Data Scope: limits 1 person on this Table.')))
    await step('it says 1 row is shared with 1 person', () => session.within(byTestId('limit-shares'), (line) => line.assertText('Shares: 1 row shared with 1 person.')))
    await step('it says the table has no access policy', () => session.within(byTestId('limit-policy'), (line) => line.assertText('App policy: none.')))
  })

  scenario('A built table says it is closed', async ({ admin }, step) => {
    let session!: Session
    let router: unknown
    await step('a System Manager builds a table "Vendor Visits"', async () => {
      ;({ session, router } = await renderSession('/featherbase/admin/new-table', admin))
      await screen.findByTestId('table-builder', {}, LONG)
      // Typed and pasted as a person does; the builder's boxes are found by their test ids, as its own tests do.
      const user = userEvent.setup()
      await user.type(screen.getByTestId('dt-name'), 'Vendor Visits')
      await user.click(screen.getByTestId('dt-paste-open'))
      await user.click(screen.getByTestId('dt-paste-text'))
      await user.paste('Store code, Visited on')
      await user.click(screen.getByTestId('dt-paste-build'))
    })
    await step('the table is created', async () => {
      await userEvent.click(screen.getByTestId('dt-create'))
      await screen.findByTestId('list-view', {}, LONG)
      expect(await storedRule()).toBeNull()
    })
    await step('the result says "Vendor Visits" is closed until it has a row rule', () =>
      session.within(byTestId('closed-table-note'), (note) => note.assertText('Vendor Visits is closed: only System Managers read its rows until it has a row rule.')))
    await step('it leads to the access page of "Vendor Visits"', async () => {
      await session.clickLink('Set who reads it').assertText('Access to Vendor Visits')
      expect(pathOf(router)).toBe(accessPage('Vendor Visits'))
    })
  })

  scenario('An imported table says it is closed', async ({ admin }, step) => {
    let router: unknown
    await step('a System Manager imports a file into a new table "Vendor Visits"', async () => {
      clearSession()
      ;({ router } = await renderSession('/featherbase/admin/import', admin))
      await screen.findByTestId('import-wizard', {}, LONG)
      // A file is chosen through the file box, which no verb fills from memory.
      const bytes = new TextEncoder().encode('Store code,Visited on\nN1,2026-11-02\nS1,2026-11-03\n').buffer
      const file = new File([bytes], 'Vendor Visits.csv', { type: 'text/csv' })
      Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes })
      fireEvent.change(screen.getByTestId('iw-file-input'), { target: { files: [file] } })
      await screen.findByTestId('iw-new-name-0', {}, LONG)
      expect(screen.getByTestId('iw-new-name-0')).toHaveValue('Vendor Visits')
    })
    await step('the import finishes', async () => {
      await userEvent.click(screen.getByTestId('iw-import'))
      // a lone sheet's import lands on the new Table's list
      await screen.findByTestId('list-view', {}, LONG)
      expect(await storedRule()).toBeNull()
    })
    await step('the result says "Vendor Visits" is closed until it has a row rule', () =>
      onScreen().within(byTestId('closed-table-note'), (note) => note.assertText('Vendor Visits is closed: only System Managers read its rows until it has a row rule.')))
    await step('it leads to the access page of "Vendor Visits"', async () => {
      await onScreen().clickLink('Set who reads it').assertText('Access to Vendor Visits')
      expect(pathOf(router)).toBe(accessPage('Vendor Visits'))
      clearSession()
    })
  })
})
