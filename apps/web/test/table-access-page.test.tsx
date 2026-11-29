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
