// #1466: what a Table's Access page and the list "Access to Tables" do when they cannot load: a Table that is
// not there is said as every Table page says it, and a load the network drops offers Try again. Their behaviour
// with data is the table-access and access-overview scenarios. Every name is made up.
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { makeTable } from 'server/test/fixtures'
import { test, expect, renderApp } from './pg-test'

const WAIT = { timeout: 15_000 }

/** The first read of `path` is lost, as offline; every later request goes through. */
function dropOnce(path: string) {
  const bridge = globalThis.fetch
  let dropped = false
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (!dropped && url === path) {
      dropped = true
      return Promise.reject(new TypeError('Failed to fetch'))
    }
    return bridge(input, init)
  })
}

test('the Access page of a Table that is not there says so, as every Table page does', async ({ admin }) => {
  await renderApp('/featherbase/admin/table/no-such-table/access', admin)
  expect(await screen.findByTestId('page-not-found', {}, WAIT)).toBeInTheDocument()
  expect(screen.queryByTestId('table-access')).not.toBeInTheDocument()
})

test('an Access page the network drops offers Try again, which opens it', async ({ admin }) => {
  await makeTable(admin, { name: 'Tap Depots', columns: ['depot'] })
  dropOnce('/api/table_def/tap-depots/access')
  await renderApp('/featherbase/admin/table/tap-depots/access', admin)
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }, WAIT))
  expect(await screen.findByRole('heading', { name: 'Access to Tap Depots' }, WAIT)).toBeInTheDocument()
})

test('a list of access to Tables the network drops offers Try again, which lists them', async ({ admin }) => {
  await makeTable(admin, { name: 'Tap Depots', columns: ['depot'] })
  dropOnce('/api/access/tables')
  await renderApp('/featherbase/admin/access/tables', admin)
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }, WAIT))
  expect(await screen.findByTestId('access-line-Tap Depots', {}, WAIT)).toHaveTextContent('Every row')
})

test('the bar that says a change is unsaved saves it too', async ({ admin }) => {
  await makeTable(admin, { name: 'Tap Depots', row_rule: null, columns: ['depot'] })
  await renderApp('/featherbase/admin/table/tap-depots/access', admin)
  await userEvent.click(await screen.findByRole('button', { name: 'Every row' }, WAIT))
  await userEvent.click(within(screen.getByTestId('form-unsaved-bar')).getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByTestId('perm-saved', {}, WAIT)).toHaveTextContent('Saved')
  expect(screen.queryByTestId('form-unsaved-bar')).not.toBeInTheDocument()
  expect((await admin.get<{ rule: unknown }>('/api/table_def/Tap%20Depots/access')).rule).toEqual({ kind: 'all' })
})

test('a view\'s Access page says it takes no grants and no rule of its own, and names its base as a link', async ({ admin }) => {
  await makeTable(admin, { name: 'Tap Depots', columns: ['depot'] })
  await admin.post('/api/table_def', { name: 'Tap North Depots', kind: 'view', view_of: 'Tap Depots', view_filters: [['depot', '=', 'North']] })
  await renderApp('/featherbase/admin/table/tap-north-depots/access', admin)
  const grants = await screen.findByTestId('access-grants', {}, WAIT)
  expect(grants).toHaveTextContent('A view takes no grants of its own: whoever reaches Tap Depots reaches it.')
  expect(within(grants).getByRole('link', { name: 'Tap Depots' })).toHaveAttribute('href', '/featherbase/admin/table/tap-depots')
  expect(screen.getByTestId('rule-follows')).toHaveTextContent('A view has no rule of its own: it is read by the rule of Tap Depots.')
  expect(screen.queryByTestId('add-role')).not.toBeInTheDocument()
})

test('a picked column is taken back with its Remove button', async ({ admin }) => {
  await makeTable(admin, { name: 'Tap Depots', columns: ['depot', { column_name: 'keeper', label: 'Keeper', column_type: 'Reference', reference_table: 'Person' }] })
  await renderApp('/featherbase/admin/table/tap-depots/access', admin)
  await userEvent.click(await screen.findByRole('button', { name: 'Their own' }, WAIT))
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Add a column' }), 'Keeper')
  expect(screen.getByTestId('rule-words')).toHaveTextContent('or where they are named in Keeper')
  await userEvent.click(screen.getByRole('button', { name: 'Remove Keeper' }))
  expect(screen.getByTestId('rule-words')).toHaveTextContent('A person reads the rows they created. System Managers always read every row.')
  expect(screen.getByRole('combobox', { name: 'Add a column' })).toHaveValue('')
})

test('a Table with no column that links to Person says there is none to pick', async ({ admin }) => {
  await makeTable(admin, { name: 'Tap Bins', columns: ['bin'] })
  await renderApp('/featherbase/admin/table/tap-bins/access', admin)
  await userEvent.click(await screen.findByRole('button', { name: 'Their own' }, WAIT))
  expect(screen.getByTestId('access-rule')).toHaveTextContent('This Table has no column that links to Person.')
})

test('"What this gives" under an app policy: with no one to count for it does not say System Managers reach the Table, and a policy that narrows them says so', async ({ admin, createUser }) => {
  const { sql } = await import('server/src/db')
  const { invalidateMeta } = await import('server/src/meta')
  const { createUserWithRole } = await import('server/test/fixtures')
  await makeTable(admin, { name: 'Tap Notes', row_rule: { kind: 'all' }, columns: ['body', { column_name: 'is_shared', label: 'Shared', column_type: 'Check' }] })
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Tap Member' } })
  // an app's migration sets a policy; here it is written as that leaves it
  await sql`update featherbase.table_def set access_policy = ${sql.json({ version: 1, roles: ['Tap Member', 'System Manager'], shared_column: 'is_shared' })} where name = 'Tap Notes'`
  invalidateMeta('Tap Notes')
  const first = await renderApp('/featherbase/admin/table/tap-notes/access', admin)
  const gives = await screen.findByTestId('access-gives', {}, WAIT)
  expect(await within(gives).findByText('No one holds both a read grant here and a role the app’s access policy lets in yet.', {}, WAIT)).toBeInTheDocument()
  expect(gives).not.toHaveTextContent('No one but System Managers reaches this Table yet')
  first.unmount()
  // once someone reaches it, System Managers are left out of the list with the reason that is true here
  const member = await createUserWithRole(admin, createUser, { role: 'Tap Member', table: 'Tap Notes', can_read: true }, { fullName: 'Made-Up Member' })
  await renderApp('/featherbase/admin/table/tap-notes/access', admin)
  await screen.findByTestId(`gives-${member.user}`, {}, WAIT)
  expect(screen.getByTestId('gives-note')).toHaveTextContent('System Managers are not listed: the app’s access policy narrows their rows too (the rows marked Shared and the rows they created).')
  expect(screen.getByTestId('gives-note')).not.toHaveTextContent('System Managers read every row')
})

test('the list of access to Tables names the roles whose grant is for their own rows, when another role reads the Table whole', async ({ admin }) => {
  const { grantRole } = await import('server/test/fixtures')
  await makeTable(admin, { name: 'Tap Parcels', row_rule: { kind: 'all' }, columns: ['what'] })
  await grantRole(admin, { table: 'Tap Parcels', role: 'Tap Sender', can_read: true, own_rows_only: true })
  await grantRole(admin, { table: 'Tap Parcels', role: 'Tap Clerk', can_read: true })
  await renderApp('/featherbase/admin/access/tables', admin)
  const line = await screen.findByTestId('access-line-Tap Parcels', {}, WAIT)
  expect(within(line).getByTestId('own-rows-only')).toHaveTextContent('Tap Sender: their own rows only')
  expect(within(line).getByTestId('own-rows-only').querySelector('a[data-record-link="link"][data-table="Role"][data-row="Tap Sender"]')).not.toBeNull()
})
