// #1253 (one-app-chrome, 17-Nov): two Recently Opened rows of one name say
// what sets them apart; the person's role sits under their name at the foot (#1473: their job and place).
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { tableSlug } from 'shared'
import { test, expect, renderApp } from './pg-test'
import { actionForLocation, recordAction } from '../src/lib/recents'
import { accountLine } from '../src/components/TopBar'

const DT = 'Differs DT'
const LIST = `/featherbase/admin/table/${tableSlug(DT)}`
const COLUMNS = [{ column_name: 'site', label: 'Site', column_type: 'Data' as const }]

test('of two rows of one list, the filtered one reads as its filter; the unfiltered one stays its name', async ({ admin }) => {
  await admin.post('/api/table_def', { name: DT, columns: [{ ...COLUMNS[0], in_list_view: true }] })
  const now = Date.now()
  recordAction('Administrator', actionForLocation(LIST, {}, DT)!, now - 60_000)
  recordAction('Administrator', actionForLocation(LIST, { filters: '[["site","=","Head Office"]]' }, DT, undefined, COLUMNS)!, now)
  await renderApp('/featherbase/admin/all-tables', admin)
  const recents = await screen.findByTestId('sidebar-recents')
  const rows = await waitFor(() => {
    const found = within(recents).getAllByTestId('sidebar-recent').map((r) => (r.textContent ?? '').replace(/\s+/g, ' '))
    expect(found.length).toBe(2)
    return found
  })
  // The tile names the Table; the filtered row reads as its filter, the plain one as its name.
  expect(rows[0]).toContain('Site: Head Office')
  expect(rows[0]).not.toContain(DT)
  expect(within(recents).getAllByTestId('sidebar-recent')[0]).toHaveAttribute('title', expect.stringContaining(`${DT} · Site: Head Office · opened`))
  expect(rows[1]).toContain(DT)
  expect(rows[1]).not.toContain('Site')
})

test('the same list remembered with no filters and with an empty filter list is one row', async ({ admin }) => {
  await admin.post('/api/table_def', { name: DT, columns: [{ ...COLUMNS[0], in_list_view: true }] })
  const now = Date.now()
  recordAction('Administrator', actionForLocation(LIST, {}, DT)!, now - 60_000)
  recordAction('Administrator', actionForLocation(LIST, { filters: '[]' }, DT)!, now)
  await renderApp('/featherbase/admin/all-tables', admin)
  const recents = await screen.findByTestId('sidebar-recents')
  await waitFor(() => expect(within(recents).getAllByTestId('sidebar-recent')).toHaveLength(1))
  expect(within(recents).queryByTestId('recent-differs')).toBeNull()
})

test("the foot says who the person is here, under their name", async ({ admin }) => {
  await renderApp('/featherbase/admin/all-tables', admin)
  expect(await screen.findByTestId('session-user-role')).toHaveTextContent('System Manager')
})

test('accountLine: System Manager for a manager; else the top job and store; else the telling roles and how many more', () => {
  const as = (roles: string[], manage = false) => ({ roles, capabilities: { manage } })
  const none = { job: null, everyone_roles: [] }
  // Before whoami answers there is nothing to say.
  expect(accountLine(undefined, none)).toBe('')
  expect(accountLine(as(['All'], true), none)).toBe('System Manager')
  expect(accountLine(as(['All'], true), undefined, true)).toBe('System Manager')
  // #1473: the job and its store, as the app that describes people says it, win over any role.
  expect(accountLine(as(['All', 'Reader'], false), { job: { role: 'Store Manager', site: { table: 'Store', id: 'S-1', name: 'ATK' } }, everyone_roles: [] })).toBe('Store Manager · ATK')
  expect(accountLine(as(['All'], false), { job: { role: 'Team Leader' }, everyone_roles: [] })).toBe('Team Leader')
  // With no job: the roles, leaving out All, Guest and the roles everyone holds here.
  expect(accountLine(as(['All', 'Store Manager'], false), none)).toBe('Store Manager')
  expect(accountLine(as(['All', 'Store Manager', 'Ticket Agent', 'Guest'], false), none)).toBe('Store Manager · +1 more')
  expect(accountLine(as(['All', 'Reader', 'Ticket Agent'], false), { job: null, everyone_roles: ['Reader'] })).toBe('Ticket Agent')
  expect(accountLine(as(['All', 'Reader'], false), { job: null, everyone_roles: ['Reader'] })).toBe('')
  // While the app's answer is on its way the line stays empty rather than jumping; if it fails, the roles.
  expect(accountLine(as(['All', 'Store Manager'], false), undefined, true)).toBe('')
  expect(accountLine(as(['All', 'Store Manager'], false), undefined)).toBe('Store Manager')
})

test("in the rail, the Recently Opened menu says a shared name's filters after it", async ({ admin }) => {
  await admin.post('/api/table_def', { name: DT, columns: [{ ...COLUMNS[0], in_list_view: true }] })
  const now = Date.now()
  recordAction('Administrator', actionForLocation(LIST, {}, DT)!, now - 60_000)
  recordAction('Administrator', actionForLocation(LIST, { filters: '[["site","=","Head Office"]]' }, DT, undefined, COLUMNS)!, now)
  await renderApp('/featherbase/admin/all-tables', admin)
  fireEvent.click(await screen.findByTestId('sidebar-collapse'))
  fireEvent.click(await screen.findByRole('button', { name: 'Recently Opened' }))
  const menu = await screen.findByRole('menu', { name: 'Recently Opened' })
  await waitFor(() => expect(within(menu).getByTestId('recent-differs')).toHaveTextContent('· Site: Head Office'))
})
