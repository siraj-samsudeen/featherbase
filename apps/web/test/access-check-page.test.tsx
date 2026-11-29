// #1466: what "Check access" and section 4 of a Table's Access page do off the common path: a Table whose rows
// are not counted, a check or a count the network drops, and a View as the server refuses. Their behaviour with
// data is the access-check scenarios. Every name is made up.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import * as viewAs from 'server/src/view-as'
import { createUserWithRole, makeTable } from 'server/test/fixtures'
import { test, expect, renderApp } from './pg-test'

const WAIT = { timeout: 15_000 }
const checkOf = (person: string, table: string) => `/featherbase/admin/access/check?person=${encodeURIComponent(person)}&table=${encodeURIComponent(table)}`

/** The first read of an address starting with `path` is lost, as offline; every later request goes through. */
function dropOnce(path: string) {
  const bridge = globalThis.fetch
  let dropped = false
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (!dropped && url.startsWith(path)) {
      dropped = true
      return Promise.reject(new TypeError('Failed to fetch'))
    }
    return bridge(input, init)
  })
}

test('a Settings Table has one row: the check says its rows are not counted here', async ({ admin, createUser }) => {
  await makeTable(admin, { name: 'Acp Settings', kind: 'settings', row_rule: { kind: 'all' }, columns: ['opening_hour'] })
  const ravi = await createUserWithRole(admin, createUser, { role: 'Acp Staff', table: 'Acp Settings', can_read: true }, { fullName: 'Ravi' })
  await renderApp(checkOf(ravi.user!, 'Acp Settings'), admin)
  expect(await screen.findByTestId('check-result', {}, WAIT)).toHaveTextContent('Result: Ravi reads Acp Settings, and cannot change them. Its rows were not counted here.')
  expect(within(screen.getByTestId('check-step-reaches')).getByTestId('check-step-rows')).toHaveTextContent('—')
  expect(within(screen.getByTestId('check-step-data_scope')).getByTestId('check-step-words')).toHaveTextContent('A Settings Table has one row.')
})

test('a check the network drops offers Try again, which shows it', async ({ admin, createUser }) => {
  await makeTable(admin, { name: 'Acp Depots', row_rule: { kind: 'all' }, columns: ['depot'] })
  const ravi = await createUserWithRole(admin, createUser, { role: 'Acp Staff', table: 'Acp Depots', can_read: true }, { fullName: 'Ravi' })
  dropOnce('/api/access/check')
  await renderApp(checkOf(ravi.user!, 'Acp Depots'), admin)
  await userEvent.click(await within(await screen.findByTestId('check-error', {}, WAIT)).findByRole('button', { name: 'Try again' }))
  expect(await screen.findByTestId('check-result', {}, WAIT)).toHaveTextContent('Result: Ravi reads 0 of 0 rows of Acp Depots, and cannot change them.')
})

test('a check of a Sub-table says to check the Table that holds its rows', async ({ admin, createUser }) => {
  await makeTable(admin, { name: 'Acp Depot Items', kind: 'sub_table', columns: ['what'] })
  const ravi = await createUser({ fullName: 'Ravi' })
  await renderApp(checkOf(ravi.user!, 'Acp Depot Items'), admin)
  expect(await screen.findByTestId('check-error', {}, WAIT)).toHaveTextContent('Acp Depot Items is a Sub-table: its rows follow the row that holds them. Check the Table that holds them.')
  // the Table the address names is still shown as chosen, though the picker does not list it
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Table' })).toHaveValue('Acp Depot Items'), WAIT)
})

test('View as is offered when the server says the viewer may, and a refusal is said on the page', async ({ admin, createUser }) => {
  await makeTable(admin, { name: 'Acp Depots', row_rule: { kind: 'all' }, columns: ['depot'] })
  const ravi = await createUserWithRole(admin, createUser, { role: 'Acp Staff', table: 'Acp Depots', can_read: true }, { fullName: 'Ravi' })
  // the check says the viewer may (who may is the server's, proved in its own scenario); the start is then refused,
  // as it is for a viewer who lost the tester role since the page loaded
  const may = vi.spyOn(viewAs, 'mayViewAsPerson').mockResolvedValue(true)
  try {
    await renderApp(checkOf(ravi.user!, 'Acp Depots'), admin)
    await userEvent.click(await screen.findByRole('button', { name: 'View as Ravi' }, WAIT))
    expect(await screen.findByText('Only a View As Tester can view as someone else', {}, WAIT)).toBeInTheDocument()
  } finally { may.mockRestore() }
})

test('the offer to view as a person who shares their name says which of them it is', async ({ admin, createUser }) => {
  await makeTable(admin, { name: 'Acp Depots', row_rule: { kind: 'all' }, columns: ['depot'] })
  const kumar = await createUserWithRole(admin, createUser, { role: 'Acp Staff', table: 'Acp Depots', can_read: true }, { fullName: 'Kumar', email: 'kumar.one@example.test' })
  await createUser({ fullName: 'Kumar', email: 'kumar.two@example.test' })
  const may = vi.spyOn(viewAs, 'mayViewAsPerson').mockResolvedValue(true)
  try {
    await renderApp(checkOf(kumar.user!, 'Acp Depots'), admin)
    const offer = await screen.findByTestId('check-view-as', {}, WAIT)
    expect(offer.textContent).toMatch(/^View as Kumar · .+/)
    expect(offer.textContent).toBe(`View as ${screen.getByTestId('check-result').querySelector('[data-record-link][data-table="Person"]')!.textContent}`)
  } finally { may.mockRestore() }
})

test('what a rule gives, when the network drops the count, offers Try again', async ({ admin, createUser }) => {
  await makeTable(admin, { name: 'Acp Depots', row_rule: { kind: 'all' }, columns: ['depot'] })
  const ravi = await createUserWithRole(admin, createUser, { role: 'Acp Staff', table: 'Acp Depots', can_read: true }, { fullName: 'Ravi' })
  dropOnce('/api/table_def/Acp%20Depots/access/preview')
  await renderApp('/featherbase/admin/table/acp-depots/access', admin)
  const gives = await screen.findByTestId('access-gives', {}, WAIT)
  await userEvent.click(await within(gives).findByRole('button', { name: 'Try again' }, WAIT))
  expect(await screen.findByTestId(`gives-${ravi.user}`, {}, WAIT)).toHaveTextContent('Ravi')
  // a rule the Table cannot take yet is not counted with
  await userEvent.click(screen.getByRole('button', { name: 'Through another' }))
  expect(await within(gives).findByTestId('gives-problem', {}, WAIT)).toHaveTextContent('Not counted: the rule above is not one this Table can take yet.')
})

test('a Table no role reaches has no one to count for', async ({ admin }) => {
  await makeTable(admin, { name: 'Acp Depots', row_rule: { kind: 'all' }, columns: ['depot'] })
  await renderApp('/featherbase/admin/table/acp-depots/access', admin)
  expect(await within(await screen.findByTestId('access-gives', {}, WAIT)).findByText('No one to count for', {}, WAIT)).toBeInTheDocument()
})
