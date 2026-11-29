// table-access' fenced scenarios (#1466), rendered in jsdom against the real in-process server. Each test is one
// scenario of the table-access spec, step by step. Every name, store and row is made up.
import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe } from 'vitest'
import postgres from 'postgres'
import { resolve } from 'node:path'
import type { TestClient } from 'feather-testing-postgres'
import { tableHref } from 'shared'
import { sql } from 'server/src/db'
import { discoverPackages } from 'server/src/runtime-packages'
import { invalidateMeta } from 'server/src/meta'
import { invalidateSources } from 'server/src/sources/registry'
import { EXTERNAL_DATABASE_URL } from 'server/test/external-database'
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

/** The roles that hold a grant on a Table, as the grid stores them. */
const granted = async (admin: TestClient, table = VISITS.name) =>
  (await admin.get<{ perms: ({ role: string } & Record<string, boolean>)[] }>(`/api/permissions/${encodeURIComponent(table)}`)).perms
    .filter((line) => Object.entries(line).some(([key, value]) => key !== 'role' && value === true)).map((line) => line.role)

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

  scenario('A table whose access policy keeps the System Manager out', async ({ admin }, step) => {
    const NOTES = tableRef('Member Notes')
    let session!: Session
    await step('a table "Member Notes" whose access policy admits only the role "Notes Member"', async () => {
      await makeTable(admin, { name: NOTES.name, row_rule: { kind: 'all' }, columns: ['body'] })
      await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Notes Member' } })
      // an app's migration sets a policy; here it is written as that leaves it
      await sql`update featherbase.table_def set access_policy = ${sql.json({ version: 1, roles: ['Notes Member'] })} where name = ${NOTES.name}`
      invalidateMeta(NOTES.name)
    })
    await step('the System Manager does not hold "Notes Member"', async () => {
      const refused = await admin.get(NOTES.url).then(() => null, (error: { status: number }) => error.status)
      expect(refused).toBe(403)
    })
    await step('the System Manager opens the access page of "Member Notes"', async () => { ;({ session } = await open(admin, NOTES.name)) })
    await step('the page shows its grants and its row rule', async () => {
      await session.assertText('Access to Member Notes').within(byTestId('access-grants'), (grants) => grants.assertText('No role holds a grant on this Table yet.'))
      expect(screen.getByRole('button', { name: 'Every row' })).toHaveAttribute('aria-pressed', 'true')
    })
    await step('it says a grant reaches only those who also hold "Notes Member"', async () => {
      await session.within(byTestId('grants-policy'), (line) => line.assertText('A grant here reaches only those who also hold Notes Member: the app’s access policy lets in no one else, not even a System Manager.'))
        .within(byTestId('limit-policy'), (line) => line.assertText('App policy: only those holding Notes Member reach this Table. A System Manager needs one of these roles too.'))
      expect(recordLink('Role', 'Notes Member')).toHaveTextContent('Notes Member')
    })
    await step('"Member Notes" is named without a link to its rows', () => {
      const named = within(screen.getByTestId('page-header-breadcrumb')).getByText('Member Notes').closest('[data-record-link]')
      expect(named).toHaveAttribute('data-record-link', 'text')
    })
  })

  scenario('A policy that admits System Managers does not say it keeps them out', async ({ admin }, step) => {
    const NOTES = tableRef('Member Notes')
    let session!: Session
    await step('a table "Member Notes" whose access policy admits the roles "Notes Member" and "System Manager"', async () => {
      await makeTable(admin, { name: NOTES.name, row_rule: { kind: 'all' }, columns: ['body'] })
      await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Notes Member' } })
      await sql`update featherbase.table_def set access_policy = ${sql.json({ version: 1, roles: ['Notes Member', 'System Manager'] })} where name = ${NOTES.name}`
      invalidateMeta(NOTES.name)
    })
    await step('a System Manager opens the access page of "Member Notes"', async () => { ;({ session } = await open(admin, NOTES.name)) })
    await step('it says a grant reaches only those who also hold "Notes Member" or "System Manager"', () =>
      session.within(byTestId('grants-policy'), (line) => line.assertText('A grant here reaches only those who also hold Notes Member or System Manager: the app’s access policy lets in no one else.'))
        .within(byTestId('limit-policy'), (line) => line.assertText('App policy: only those holding Notes Member or System Manager reach this Table.')))
    await step('it does not say a System Manager is kept out', () =>
      session.within(byTestId('grants-policy'), (line) => line.refuteText('not even a System Manager'))
        .within(byTestId('limit-policy'), (line) => line.refuteText('A System Manager needs one of these roles too')))
  })

  scenario('A role that reads every row is named once', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" that gives each person their own rows, and every row to the roles "Store Manager" and "System Manager"', async () => {
      await visits(admin)
      // the API takes System Manager among them; the page does not offer it
      await admin.put(`${VISITS.defUrl}/row_rule`, { row_rule: { kind: 'own', whole_for: ['Store Manager', 'System Manager'] } })
    })
    await step('a System Manager opens the access page of "Vendor Visits"', async () => { ;({ session } = await open(admin)) })
    await step('the page says those holding "Store Manager" read every row, and that System Managers always do, once', () =>
      session.within(byTestId('rule-words'), (words) => words.assertText('In words: A person reads the rows they created. Those holding Store Manager read every row. System Managers always read every row.')))
  })

  scenario('An app policy that narrows the rows is said with the rule', async ({ admin }, step) => {
    const NOTES = tableRef('Member Notes')
    let session!: Session
    await step('a table "Member Notes" that gives every row, whose access policy leaves each person the rows marked "Shared" and their own', async () => {
      await makeTable(admin, { name: NOTES.name, row_rule: { kind: 'all' }, columns: ['body', { column_name: 'is_shared', label: 'Shared', column_type: 'Check' }] })
      await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Notes Member' } })
      await sql`update featherbase.table_def set access_policy = ${sql.json({ version: 1, roles: ['Notes Member'], shared_column: 'is_shared' })} where name = ${NOTES.name}`
      invalidateMeta(NOTES.name)
    })
    await step('a System Manager opens the access page of "Member Notes"', async () => { ;({ session } = await open(admin, NOTES.name)) })
    await step('the page does not say everyone reads every row', () => session.within(byTestId('rule-words'), (words) => words.refuteText('reads every row')))
    await step('it says everyone reads the rows marked "Shared" and the rows they created', () =>
      session.within(byTestId('rule-words'), (words) => words.assertText('In words: Everyone who reaches this Table reads the rows the app’s access policy leaves them: the rows marked Shared and the rows they created. It narrows System Managers too.'))
        .within(byTestId('limit-policy'), (line) => line.assertText('They read the rows marked Shared and the rows they created.')))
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
        // a column that links to Person is no place
        .assertOptions('Their section is in', ['Not read by section', 'Store code', 'Vendor'])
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
      session.within(byTestId('access-rule'), (rule) => rule.within(byTestId('rule-error'), (error) => error.assertText('Choose a column for at least one kind of place')))
        .within(byTestId('page-header-actions'), (header) => header.refuteText('Saved')))
    await step('"Vendor Visits" still gives every row to those granted it', async () => { expect(await storedRule()).toEqual({ kind: 'all' }) })
  })

  scenario('One column for two kinds of place', async ({ admin }, step) => {
    let session!: Session
    await step('an org chart that gives people stores and sections', async () => {
      expect(await discoverPackages([await writeApp(), resolve('../..', 'test-apps/fixtures/place-roster')])).toEqual([])
      for (const name of [APP, 'placeroster']) await admin.post('/api/install_app', { name })
    })
    await step('a table "Vendor Visits" with no row rule, each visit naming a store', () => visits(admin))
    await step('a System Manager chooses a person\'s places, reads both the store and the section from the visit\'s store, and saves', async () => {
      ;({ session } = await open(admin))
      await session.clickButton('Their places').selectOption('Their store is in', 'Store code').selectOption('Their section is in', 'Store code').clickButton('Save')
    })
    await step('the page says "Store code" is chosen for two kinds of place', () =>
      session.within(byTestId('rule-error'), (error) => error.assertText('Store code is chosen for two kinds of place. Choose a different column for each kind.'))
        .within(byTestId('page-header-actions'), (header) => header.refuteText('Saved')))
    await step('"Vendor Visits" still has no row rule', async () => { expect(await storedRule()).toBeNull() })
  })

  scenario('A refused rule saves no grant', async ({ admin }, step) => {
    let session!: Session
    await step('a table "Vendor Visits" that gives every row to those granted it', () => visits(admin, { kind: 'all' }))
    await step('a System Manager gives "Store Manager" reading, chooses a person\'s places, names no place, and saves', async () => {
      ;({ session } = await open(admin))
      await session.selectOption('Add a role', 'Store Manager').check('Store Manager: Read').clickButton('Their places').clickButton('Save')
    })
    await step('the reason is shown beside the places choice', () =>
      session.within(byTestId('access-rule'), (rule) => rule.within(byTestId('rule-error'), (error) => error.assertText('Choose a column for at least one kind of place'))))
    await step('the page does not say it is saved', async () => {
      await session.within(byTestId('page-header-actions'), (header) => header.refuteText('Saved'))
      // what was chosen is still there to put right, and still unsaved
      expect(screen.getByTestId('perm-save')).toBeEnabled()
      expect(screen.getByLabelText('Store Manager: Read')).toBeChecked()
    })
    await step('"Store Manager" still holds no grant on "Vendor Visits"', async () => {
      expect(await granted(admin)).toEqual([])
      expect(await storedRule()).toEqual({ kind: 'all' })
    })
  })

  scenario('Leaving with a change unsaved asks first', async ({ admin }, step) => {
    let session!: Session
    let router: unknown
    await step('a table "Vendor Visits" with no row rule', () => visits(admin))
    await step('a System Manager chooses every row and leaves the page without saving', async () => {
      ;({ session, router } = await renderSession(accessPage(VISITS.name), admin))
      await session.clickButton('Every row').within(byTestId('form-unsaved-bar'), (bar) => bar.assertText('Unsaved changes'))
      // by the way back to the Table that the page's path offers
      await userEvent.click(within(screen.getByTestId('page-header-breadcrumb')).getByRole('link', { name: 'Vendor Visits' }))
    })
    await step('the page asks whether to leave without saving', () =>
      session.within(byTestId('unsaved-leave-dialog'), (dialog) => dialog.assertText('Leave without saving?').assertText('Your changes to this Table’s access haven’t been saved.')))
    await step('staying keeps the choice, still unsaved', async () => {
      await session.clickButton('Stay')
      expect(screen.queryByTestId('unsaved-leave-dialog')).not.toBeInTheDocument()
      expect(pathOf(router)).toBe(accessPage(VISITS.name))
      expect(screen.getByRole('button', { name: 'Every row' })).toHaveAttribute('aria-pressed', 'true')
      expect(await storedRule()).toBeNull()
    })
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
    await step('the page says the rule is set by the app, and its path starts at the app\'s details', async () => {

      await session.within(byTestId('rule-source'), (source) => source.assertText('Set by the Scoped Table proof app.'))
        .within(byTestId('rule-words'), (words) => words.assertText('by store (Store) and section (Section)'))
      // the app is a record: named, it is a link to its own details, and the page's path starts there
      expect(recordLink('Installed App', APP)).toHaveTextContent('Scoped Table proof')
      expect(within(screen.getByTestId('page-header-breadcrumb')).getByRole('link', { name: 'Scoped Table proof' })).toHaveAttribute('href', `/featherbase/admin/apps?app=${APP}`)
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
    await step('once they return to the app\'s rule, "answer" keeps this instance\'s rule until it is saved', async () => {
      await session.clickButton('Return to the app’s rule')
        .within(byTestId('rule-source'), (source) => source.assertText('Follows the Scoped Table proof app’s rule again once saved.'))
        // the app's rule is shown again, as it will be read
        .within(byTestId('rule-words'), (words) => words.assertText('by store (Store) and section (Section)'))
      expect(screen.getByRole('button', { name: 'Their places' })).toHaveAttribute('aria-pressed', 'true')
      expect(await storedRule(ANSWER)).toEqual({ kind: 'all' })
    })
    await step('once saved, the page says it is set by the app again', async () => {
      await save(session)
      await session.within(byTestId('rule-source'), (source) => source.assertText('Set by the Scoped Table proof app.'))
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
    await step('the page says Data Scope limits 1 person, on top of the rule', () =>
      session.within(byTestId('access-limits'), (limits) => limits.assertText('3 · Further limits and shares'))
        .within(byTestId('limit-scope'), (line) => line.assertText('Data Scope: limits 1 person on this Table.'))
        .within(byTestId('limit-scope-note'), (line) => line.assertText('A Data Scope limit applies on top of the rule, including to rows that name the person.')))
    await step('it says 1 row is also opened to 1 person', () => session.within(byTestId('limit-shares'), (line) => line.assertText('Shares: 1 row also opened to 1 person, beyond the rule.')))
    await step('it says the table has no access policy', () => session.within(byTestId('limit-policy'), (line) => line.assertText('App policy: none.')))
  })

  scenario('The counts lead to where the limits are edited', async ({ admin, createUser }, step) => {
    let session!: Session
    let router: unknown
    await step('a table "Vendor Visits" where one person has a Data Scope and one visit is shared with another person', async () => {
      await visits(admin, { kind: 'own' })
      const [asha, bram] = [await createUser({}), await createUser({})]
      await admin.post(VISITS.url, { row_id: 'visit-1', store_code: 'N1' })
      await admin.post('/api/save_row', { table: 'Data Scope', row: { person: asha.user, allow_table: VISITS.name, for_value: 'visit-1' } })
      await admin.post('/api/save_row', { table: 'Share', row: { share_table: VISITS.name, share_name: 'visit-1', person: bram.user, read: true } })
    })
    await step('a System Manager opens the access page of "Vendor Visits"', async () => { ;({ session, router } = await renderSession(accessPage(VISITS.name), admin)) })
    const search = () => (router as { state: { location: { search: { filters?: string } } } }).state.location.search.filters
    await step('the Data Scope count leads to the Data Scopes on "Vendor Visits"', async () => {
      await session.clickLink('limits 1 person')
      await screen.findByTestId('list-view', {}, LONG)
      expect(pathOf(router)).toBe(tableHref('Data Scope'))
      expect(JSON.parse(search()!)).toEqual([['allow_table', 'in', [VISITS.name]]])
      await onScreen().within(byTestId('list-total'), (total) => total.assertText('1 total'))
    })
    await step('the shares count leads to the shares of "Vendor Visits"', async () => {
      ;({ session, router } = await renderSession(accessPage(VISITS.name), admin))
      await session.clickLink('1 row also opened to 1 person')
      await screen.findByTestId('list-view', {}, LONG)
      expect(pathOf(router)).toBe(tableHref('Share'))
      expect(JSON.parse(search()!)).toEqual([['share_table', '=', VISITS.name]])
      await onScreen().within(byTestId('list-total'), (total) => total.assertText('1 total'))
    })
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

  describe('an outside database', () => {
    const ENV = 'WEB_TA_FIXTURE_URL'
    let outside: ReturnType<typeof postgres>
    beforeAll(async () => {
      process.env[ENV] = EXTERNAL_DATABASE_URL
      outside = postgres(EXTERNAL_DATABASE_URL, { max: 1 })
      await outside.unsafe('drop schema if exists web_ta cascade; create schema web_ta; create table web_ta.depot (code integer primary key, city text)')
    })
    afterAll(async () => {
      invalidateSources()
      await outside.unsafe('drop schema if exists web_ta cascade')
      await outside.end({ timeout: 2 })
    })

    scenario('A table connected from an outside database says it is closed', async ({ admin }, step) => {
      let router: unknown
      await step('a System Manager connects the table "depot" of an outside database', async () => {
        invalidateSources()
        await admin.post('/api/table/Data%20Source', { row_id: 'web-ta', engine: 'postgres', url_env: ENV, default_schema: 'web_ta', access: 'read_only' })
        ;({ router } = await renderSession('/featherbase/admin/source/web-ta', admin))
        // The source's tables are ticked in its browser, found by their test ids as its own tests do.
        await userEvent.click(await screen.findByTestId('sb-load', {}, LONG))
        await userEvent.click((await screen.findByTestId('sb-row-depot', {}, LONG)).querySelector('input[type="checkbox"]')!)
      })
      await step('the table "Web Depot" is created', async () => {
        await userEvent.click(screen.getByTestId('sb-reflect'))
        await screen.findByTestId('sb-result', {}, LONG)
        expect(await storedRule('Web Depot')).toBeNull()
      })
      await step('the result says "Web Depot" is closed until it has a row rule', () =>
        onScreen().within(byTestId('sb-result'), (result) => result.within(byTestId('closed-table-note'), (note) => note.assertText('Web Depot is closed: only System Managers read its rows until it has a row rule.'))))
      await step('it leads to the access page of "Web Depot"', async () => {
        await onScreen().clickLink('Set who reads it').assertText('Access to Web Depot')
        expect(pathOf(router)).toBe(accessPage('Web Depot'))
      })
    })
  })
})
