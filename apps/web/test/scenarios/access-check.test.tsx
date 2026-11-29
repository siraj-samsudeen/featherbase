// access-check's fenced scenarios (#1466) about the screens, rendered in jsdom against the real in-process server.
// What the check answers on every kind of rule is in apps/server/test/scenarios/access-check.test.ts. One example
// runs through them: Ravi, who holds "Store Staff", and "Vendor Visits". Every name and row is made up.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe } from 'vitest'
import type { CreateUserFn, TestClient } from 'feather-testing-postgres'
import { tableHref } from 'shared'
import { sql } from 'server/src/db'
import { invalidateMeta } from 'server/src/meta'
import { createUserWithRole, expectRefused, grantRole, makeTable, tableRef } from 'server/test/fixtures'
import { scenarioFor } from 'server/test/scenario'
import { test, expect, renderSession, byTestId, type Session } from '../pg-test'

const scenario = scenarioFor(test, 'access-check')

const CHECK = '/featherbase/admin/access/check'
const VISITS = tableRef('Vendor Visits')
const ROLE = 'Store Staff'
const LONG = { timeout: 20_000 }
const location = (router: unknown) => (router as { state: { location: { pathname: string; search: Record<string, string> } } }).state.location
const checkOf = (person: TestClient, table = VISITS.name) => `${CHECK}?person=${encodeURIComponent(person.user!)}&table=${encodeURIComponent(table)}`

/** "Vendor Visits" with 5 visits, which "Store Staff" may read (and create): Ravi wrote 2 and is the Host of 1 more. */
async function visits(admin: TestClient, createUser: CreateUserFn, rule: Record<string, unknown> | null, staff = true) {
  await makeTable(admin, { name: VISITS.name, id_pattern: 'prompt', row_rule: { kind: 'all' }, columns: [
    { column_name: 'note', label: 'Note', column_type: 'Data' },
    { column_name: 'host', label: 'Host', column_type: 'Reference', reference_table: 'Person' },
  ] })
  await grantRole(admin, { role: ROLE, table: VISITS.name, can_read: true, can_create: true })
  const ravi = await createUser({ roles: staff ? [ROLE] : [], fullName: 'Ravi' })
  const selvi = await createUser({ roles: [ROLE], fullName: 'Selvi' })
  if (staff) for (const row_id of ['visit-1', 'visit-2']) await ravi.post(VISITS.url, { row_id, note: 'secret-note' })
  else for (const row_id of ['visit-1', 'visit-2']) await admin.post(VISITS.url, { row_id, note: 'secret-note' })
  await selvi.post(VISITS.url, { row_id: 'visit-3', note: 'secret-note', host: ravi.user })
  for (const row_id of ['visit-4', 'visit-5']) await selvi.post(VISITS.url, { row_id, note: 'secret-note' })
  await admin.put(`${VISITS.defUrl}/row_rule`, { row_rule: rule })
  return ravi
}
/** The check of a person on a Table, loaded. A Session is a chain that is awaited, so it is handed back inside an object. */
async function open(admin: TestClient, person: TestClient, table = VISITS.name) {
  const rendered = await renderSession(checkOf(person, table), admin)
  await screen.findByTestId('check-result', {}, LONG)
  return rendered
}
const stepEl = (key: string) => screen.getByTestId(`check-step-${key}`)
const rowsOf = (key: string) => within(stepEl(key)).getByTestId('check-step-rows').textContent
const wordsOf = (key: string) => within(stepEl(key)).getByTestId('check-step-words').textContent
const recordLink = (within_: HTMLElement, table: string, row: string) => within_.querySelector(`a[data-record-link="link"][data-table="${table}"][data-row="${row}"]`)

describe('access-check', () => {
  scenario('The steps and the rows left after each', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving each person their own rows and the rows naming them as "Host"', async () => {
      ravi = await visits(admin, createUser, { kind: 'own', columns: ['host'] })
    })
    await step('"Ravi", who holds "Store Staff", wrote 2 of the visits and is the "Host" of 1 more', () => {})
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { await open(admin, ravi) })
    await step('the steps are signing in, reaching the table, the row rule, Data Scope, the app\'s policy and shares, in that order', () => {
      const steps = within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem')
      expect(steps.map((item) => item.getAttribute('data-testid'))).toEqual(['signed_in', 'reaches', 'rule', 'data_scope', 'policy', 'shared'].map((key) => `check-step-${key}`))
      expect(steps.map((item) => within(item).getByTestId('check-step-title').textContent)).toEqual(['Signed in', 'Reaches the Table', 'Row rule: their own', 'Data Scope', 'App policy', 'Shared with them'])
    })
    await step('5 rows are left after reaching the table, and 3 after the row rule', () => {
      expect([rowsOf('reaches'), rowsOf('rule'), rowsOf('data_scope'), rowsOf('policy'), rowsOf('shared')]).toEqual(['5 rows', '3 rows', '3 rows', '3 rows', '+ 0 rows'])
      expect(wordsOf('rule')).toBe('The rows they created, and those naming them in Host.')
    })
    await step('the check shows no visit', () => {
      for (const secret of ['secret-note', 'visit-1', 'visit-3']) expect(screen.getByTestId('access-check').textContent).not.toContain(secret)
    })
  })

  scenario('A check has an address of its own', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let router: unknown
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager chooses "Ravi" and "Vendor Visits" on the check', async () => {
      ;({ router } = await renderSession(CHECK, admin))
      await screen.findByTestId('check-choose', {}, LONG)
      await waitFor(() => expect(within(screen.getByTestId('check-table')).getByRole('option', { name: 'Vendor Visits' })).toBeInTheDocument(), LONG)
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Table' }), VISITS.name)
      // only the Table yet: nothing is checked
      expect(screen.getByTestId('check-choose')).toBeInTheDocument()
      const box = within(screen.getByTestId('check-person')).getByLabelText('Person')
      await waitFor(async () => {
        fireEvent.change(box, { target: { value: 'Rav ' } })
        fireEvent.change(box, { target: { value: 'Ravi' } })
        const options = await screen.findByTestId('link-options-person')
        await waitFor(() => expect(options).toHaveTextContent('Ravi'), { timeout: 800 })
      }, { timeout: 8000 })
      fireEvent.mouseDown(within(screen.getByTestId('link-options-person')).getAllByTestId('link-option').find((option) => option.textContent?.includes('Ravi'))!)
      await screen.findByTestId('check-result', {}, LONG)
    })
    await step('the address names "Ravi" and "Vendor Visits"', () => {
      expect(location(router).pathname).toBe(CHECK)
      expect(location(router).search).toEqual({ person: ravi.user, table: VISITS.name })
    })
    await step('opening that address again shows the same check', async () => {
      const first = screen.getByTestId('check-result').textContent
      expect(first).toBe('Result: Ravi reads 5 of 5 rows of Vendor Visits, and cannot change them.')
      await open(admin, ravi)
      expect(screen.getAllByTestId('check-result').at(-1)!.textContent).toBe(first)
    })
  })

  scenario('Someone who is not a System Manager is sent away', async ({ admin, createUser }, step) => {
    let reader!: TestClient
    let router: unknown
    await step('a user who opens the Admin but is not a System Manager', async () => {
      // Person opens the Admin (#410)
      reader = await createUserWithRole(admin, createUser, { role: ROLE, table: 'Person', can_read: true })
    })
    await step('the user opens the check', async () => { ;({ router } = await renderSession(checkOf(reader, 'Role'), reader)) })
    await step('the user is sent to the Admin\'s home', async () => {
      await waitFor(() => expect(location(router).pathname).not.toBe(CHECK), LONG)
      expect(location(router).pathname.startsWith('/featherbase/admin')).toBe(true)
      expect(screen.queryByTestId('access-check')).not.toBeInTheDocument()
    })
    await step('the server refuses them a check', () => expectRefused(reader.get(`/api/access/check?person=${reader.user}&table=Role`), 403, 'System Manager').then(() => {}))
  })

  scenario('A role, and who gave it', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { await open(admin, ravi) })
    await step('reaching the table says "Ravi" reads through "Store Staff", and who gave them that role', () => {
      expect(wordsOf('reaches')).toBe('Reads through Store Staff. Can create. Cannot change or delete.')
      expect(within(stepEl('reaches')).getByTestId('check-step-source').textContent).toMatch(/^Store Staff: given by .+, \d{2}-[A-Z][a-z]{2}-\d{4}\. · Change the grants$/)
    })
    await step('the row rule says who set it', () => {
      expect(within(stepEl('rule')).getByTestId('check-step-source').textContent).toMatch(/^Set on this instance by .+, \d{2}-[A-Z][a-z]{2}-\d{4}\. · Change the rule$/)
      expect(within(stepEl('rule')).getByTestId('check-change-rule')).toHaveAttribute('href', `${tableHref(VISITS.name)}/access`)
    })
    await step('every role and table named is a link', () => {
      expect(recordLink(stepEl('reaches'), 'Role', ROLE)).toHaveTextContent(ROLE)
      const result = screen.getByTestId('check-result')
      expect(recordLink(result, 'Person', ravi.user!)).toHaveTextContent('Ravi')
      expect(recordLink(result, 'Table', VISITS.name)).toHaveAttribute('href', tableHref(VISITS.name))
    })
  })

  scenario('Whoever gave a role or set a rule is a link', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { await open(admin, ravi) })
    await step('whoever gave "Ravi" the role is a link to their record', () => {
      expect(recordLink(within(stepEl('reaches')).getByTestId('check-step-source'), 'Person', 'Administrator')).toHaveTextContent('Administrator')
    })
    await step('whoever set the rule is a link to their record', () => {
      expect(recordLink(within(stepEl('rule')).getByTestId('check-step-source'), 'Person', 'Administrator')).toHaveTextContent('Administrator')
    })
  })

  scenario('Two people of one name', async ({ admin, createUser }, step) => {
    let first!: TestClient
    let second!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { await visits(admin, createUser, { kind: 'all' }) })
    await step('two people named "Kumar" who hold "Store Staff"', async () => {
      first = await createUser({ roles: [ROLE], fullName: 'Kumar', email: 'kumar.one@example.test' })
      second = await createUser({ roles: [ROLE], fullName: 'Kumar', email: 'kumar.two@example.test' })
    })
    await step('a System Manager checks what one "Kumar" reads of "Vendor Visits"', async () => { await open(admin, second) })
    const detailOf = async (person: TestClient) => (await admin.get<{ people: { label: string }[] }>(`/api/people/pick?ids=${person.user}`)).people[0]!.label
    await step('the person chosen and the outcome each say which "Kumar" it is', async () => {
      const label = await detailOf(second)
      expect(label).toMatch(/^Kumar · .+/)
      expect(label).not.toBe(await detailOf(first))
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Person' })).toHaveValue(label), LONG)
      expect(recordLink(screen.getByTestId('check-result'), 'Person', second.user!)).toHaveTextContent(label)
    })
    await step('the access page of "Vendor Visits" tells the two apart', async () => {
      await renderSession(`${tableHref(VISITS.name)}/access`, admin)
      const line = async (person: TestClient) => (await screen.findByTestId(`gives-${person.user}`, {}, LONG)).querySelector('[data-testid="record-detail"]')!.textContent
      expect(await line(first)).toBe((await detailOf(first)).replace('Kumar · ', ''))
      expect(await line(second)).toBe((await detailOf(second)).replace('Kumar · ', ''))
      expect(await line(first)).not.toBe(await line(second))
    })
  })

  scenario('A step that does not apply says so', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff", with no Data Scope and no row shared with them', () => {})
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { await open(admin, ravi) })
    await step('Data Scope, the app\'s policy and shares each say they do not apply', () => {
      for (const key of ['data_scope', 'policy', 'shared']) {
        expect(stepEl(key)).toHaveAttribute('data-state', 'not_applying')
        expect(within(stepEl(key)).getByRole('img')).toHaveAccessibleName('Does not apply')
      }
      expect([wordsOf('data_scope'), wordsOf('policy'), wordsOf('shared')]).toEqual(['No limit set for this person on this Table.', 'None on this Table.', 'No rows shared beyond those above.'])
    })
    await step('each still shows the rows left', () => expect([rowsOf('data_scope'), rowsOf('policy'), rowsOf('shared')]).toEqual(['5 rows', '5 rows', '+ 0 rows']))
  })

  scenario('No grant stops them at the table', async ({ admin, createUser }, step) => {
    let kumar!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { await visits(admin, createUser, { kind: 'all' }) })
    await step('"Kumar", who holds no role', async () => { kumar = await createUser({ fullName: 'Kumar' }) })
    await step('a System Manager checks what "Kumar" reads of "Vendor Visits"', async () => { await open(admin, kumar) })
    await step('reaching the table is marked as the step that stops "Kumar"', () => {
      expect(stepEl('reaches')).toHaveAttribute('data-state', 'stops')
      expect(within(stepEl('reaches')).getByRole('img')).toHaveAccessibleName('Stops them here')
      expect(wordsOf('reaches')).toBe('No role they hold has a read grant on this Table.')
      expect(screen.getByTestId('check-result')).toHaveTextContent('Result: Kumar reads none of the 5 rows of Vendor Visits.')
    })
    await step('the row rule, Data Scope and the app\'s policy are not counted', () => {
      for (const key of ['rule', 'data_scope', 'policy']) {
        expect(stepEl(key)).toHaveAttribute('data-state', 'not_reached')
        expect(rowsOf(key)).toBe('not counted')
      }
    })
  })

  scenario('A closed table stops them at the rule', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" with no row rule that the role "Store Staff" may read', async () => { ravi = await visits(admin, createUser, null) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { await open(admin, ravi) })
    await step('the row rule is marked as the step that stops "Ravi", saying the table is closed', () => {
      expect(stepEl('rule')).toHaveAttribute('data-state', 'stops')
      expect(wordsOf('rule')).toBe('Closed: no rule yet. Only System Managers read its rows.')
      expect(rowsOf('reaches')).toBe('5 rows')
    })
    await step('Data Scope and the app\'s policy are not counted', () => {
      for (const key of ['data_scope', 'policy']) expect([stepEl(key).getAttribute('data-state'), rowsOf(key)]).toEqual(['not_reached', 'not counted'])
    })
  })

  scenario('How many rows, and whether they can change them', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" with 5 visits that the role "Store Staff" may read but not change, giving each person their own rows', async () => {
      ravi = await visits(admin, createUser, { kind: 'own' })
    })
    await step('"Ravi", who holds "Store Staff", wrote 2 of the visits', () => {})
    await step('1 visit "Ravi" did not write is shared with them', () =>
      admin.post('/api/save_row', { table: 'Share', row: { share_table: VISITS.name, share_name: 'visit-5', person: ravi.user, read: true } }))
    await step('a System Manager checks what "Ravi" reads of "Vendor Visits"', async () => { await open(admin, ravi) })
    await step('the outcome says "Ravi" reads 2 of 5 rows and cannot change them', () =>
      expect(screen.getByTestId('check-result')).toHaveTextContent('Result: Ravi reads 2 of 5 rows of Vendor Visits, and cannot change them.'))
    await step('it says 1 row shared with them opens by its link', () => {
      expect(screen.getByTestId('check-result')).toHaveTextContent('1 row shared with them opens by its link, outside the list.')
      expect(rowsOf('shared')).toBe('+ 1 row')
    })
  })

  scenario('The rule as chosen is counted before it is saved', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let session!: Session
    const rowOf = () => screen.getByTestId(`gives-${ravi.user}`)
    const read = () => within(rowOf()).getAllByRole('cell').map((cell) => cell.textContent)
    await step('a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff", wrote 2 of the visits', () => {})
    await step('a System Manager opens the access page of "Vendor Visits"', async () => {
      ;({ session } = await renderSession(`${tableHref(VISITS.name)}/access`, admin))
      await screen.findByTestId('access-gives', {}, LONG)
    })
    await step('the page says "Ravi" reads 5 rows', async () => {
      await session.within(byTestId('access-gives'), (gives) => gives.assertText('4 · What this gives, today').assertText('counted with the rule above, before you save'))
      await waitFor(() => expect(read()).toEqual(['Store Staff', '5', 'every row', 'Check']), LONG)
      expect(within(screen.getByRole('table', { name: 'What this gives, today' })).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Person', 'Reaches it through', 'Rows they read', 'of 5', 'Check'])
      expect(recordLink(rowOf(), 'Person', ravi.user!)).toHaveTextContent('Ravi')
      expect(recordLink(rowOf(), 'Role', ROLE)).toHaveTextContent(ROLE)
    })
    await step('once the System Manager chooses each person\'s own rows, the page says "Ravi" reads 2 rows', async () => {
      await session.clickButton('Their own')
      await waitFor(() => expect(read()).toEqual(['Store Staff', '2', '', 'Check']), LONG)
    })
    await step('the table still gives every row', async () => {
      expect((await sql`select row_rule from featherbase.table_def where name = ${VISITS.name}`)[0]!.row_rule).toEqual({ kind: 'all' })
    })
    await step('"Ravi" leads to the check of "Ravi" on "Vendor Visits"', () => {
      const href = new URL(within(rowOf()).getByRole('link', { name: 'Check Ravi' }).getAttribute('href')!, 'http://made-up.invalid')
      expect(href.pathname).toBe(CHECK)
      expect(Object.fromEntries(href.searchParams)).toEqual({ person: ravi.user, table: VISITS.name })
    })
  })

  scenario('What a rule gives is counted again after a save', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    let session!: Session
    const save = () => session.clickButton('Save').within(byTestId('page-header-actions'), (header) => header.assertText('Saved'))
    await step('a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager takes reading from "Store Staff" on the access page of "Vendor Visits" and saves', async () => {
      ;({ session } = await renderSession(`${tableHref(VISITS.name)}/access`, admin))
      await screen.findByTestId(`gives-${ravi.user}`, {}, LONG)
      await session.uncheck('Store Staff: Read')
      await save()
    })
    await step('the page says no one but System Managers reaches the table', async () => {
      await session.within(byTestId('access-gives'), (gives) => gives.assertText('No one to count for'))
      expect(screen.queryByTestId(`gives-${ravi.user}`)).not.toBeInTheDocument()
    })
    await step('once the System Manager gives "Store Staff" reading again and saves, the page says "Ravi" reads 5 rows', async () => {
      await session.check('Store Staff: Read')
      await save()
      await waitFor(() => expect(within(screen.getByTestId(`gives-${ravi.user}`)).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['Store Staff', '5', 'every row', 'Check']), LONG)
    })
  })

  scenario('A policy that keeps System Managers out is not said to give them every row', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    const NOTES = tableRef('Member Notes')
    await step('a table "Member Notes" that an app\'s access policy keeps to the role "Notes Member", which "Ravi" holds and may read', async () => {
      await makeTable(admin, { name: NOTES.name, row_rule: { kind: 'all' }, columns: ['body'] })
      ravi = await createUserWithRole(admin, createUser, { role: 'Notes Member', table: NOTES.name, can_read: true }, { fullName: 'Ravi' })
      // an app's migration sets a policy; here it is written as that leaves it
      await sql`update featherbase.table_def set access_policy = ${sql.json({ version: 1, roles: ['Notes Member'] })} where name = ${NOTES.name}`
      invalidateMeta(NOTES.name)
    })
    await step('a System Manager opens the access page of "Member Notes"', async () => { await renderSession(`${tableHref(NOTES.name)}/access`, admin) })
    await step('what the rule gives lists "Ravi"', async () => {
      expect(recordLink(await screen.findByTestId(`gives-${ravi.user}`, {}, LONG), 'Person', ravi.user!)).toHaveTextContent('Ravi')
    })
    await step('it says System Managers are let in only when they hold "Notes Member", not that they read every row', () => {
      const note = screen.getByTestId('gives-note')
      expect(note).toHaveTextContent('System Managers are not listed: the app’s access policy lets in only those holding Notes Member, a System Manager included.')
      expect(note).not.toHaveTextContent('System Managers read every row')
      expect(recordLink(note, 'Role', 'Notes Member')).toHaveTextContent('Notes Member')
    })
  })

  scenario('From a table\'s access page', async ({ admin, createUser }, step) => {
    let session!: Session
    let router: unknown
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { await visits(admin, createUser, { kind: 'all' }) })
    await step('a System Manager asks, on the access page of "Vendor Visits", to check a person', async () => {
      ;({ session, router } = await renderSession(`${tableHref(VISITS.name)}/access`, admin))
      await screen.findByTestId('access-gives', {}, LONG)
      await session.clickLink('Check a person')
    })
    await step('the check opens with "Vendor Visits" chosen and no person yet', async () => {
      await screen.findByTestId('check-choose', {}, LONG)
      expect(location(router).pathname).toBe(CHECK)
      expect(location(router).search).toEqual({ table: VISITS.name })
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Table' })).toHaveValue(VISITS.name), LONG)
      expect(screen.queryByTestId('check-steps')).not.toBeInTheDocument()
    })
  })

  scenario('From a person\'s page', async ({ admin, createUser }, step) => {
    let ravi!: TestClient
    await step('a table "Vendor Visits" that the role "Store Staff" may read, giving every row', async () => { ravi = await visits(admin, createUser, { kind: 'all' }) })
    await step('"Ravi", who holds "Store Staff"', () => {})
    await step('a System Manager opens the page of what "Ravi" can see, by area', async () => {
      await renderSession(`/featherbase/account/access/${encodeURIComponent(ravi.user!)}`, admin)
      await screen.findByTestId('access-summary', {}, LONG)
      await userEvent.click(screen.getByTestId('access-show-all'))
    })
    await step('"Vendor Visits" leads to the check of "Ravi" on "Vendor Visits"', async () => {
      const link = await screen.findByRole('link', { name: 'Check their access to Vendor Visits' }, LONG)
      const href = new URL(link.getAttribute('href')!, 'http://made-up.invalid')
      expect(href.pathname).toBe(CHECK)
      expect(Object.fromEntries(href.searchParams)).toEqual({ person: ravi.user, table: VISITS.name })
    })
  })
})
