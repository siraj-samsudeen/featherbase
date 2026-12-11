// #1549: what a person opens inside an app is a recent place, with nothing
// declared by the app. The platform's bar records the page its open sidebar row
// names, and a clicked record link that opens on the app's own page. Mounted
// the way an app's served document mounts the bar and its sidebar
// (app-sidebar-defaults.test.tsx).
import { resolve } from 'node:path'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { rowHref } from 'shared'
import { discoverPackages } from 'server/src/runtime-packages'
import type { TestClient } from 'feather-testing-postgres'
import { setSession } from '../src/lib/api'
import { mountBar } from '../src/bar/mount'
import { FeatherbaseSidebar } from '../src/bar/sidebar'
import { test, expect, renderApp } from './pg-test'
import { pageLoad } from '../src/components/go-to'
import { setSidebarRows } from '@featherbase/shop-floor/sidebar'

if (!customElements.get('featherbase-sidebar')) customElements.define('featherbase-sidebar', FeatherbaseSidebar)

const BAR_PROOF = resolve('../..', 'test-apps/fixtures/bar-proof')
const WAIT = { timeout: 10_000 }

let mounted: { unmount: () => void } | undefined
beforeEach(() => localStorage.clear())
afterEach(() => {
  act(() => mounted?.unmount())
  mounted = undefined
  localStorage.clear()
  document.body.replaceChildren()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

async function installBarProof(admin: TestClient) {
  expect(await discoverPackages([BAR_PROOF])).toEqual([])
  await admin.post('/api/install_app', { name: 'barproof' })
}

/** bar-proof's page at `at`, signed in as `as`, its sidebar holding one row, Notes, at `row`. */
function openAppPage(as: TestClient, { at = '/barproof/', row = '/barproof/', leave = () => {} }: { at?: string; row?: string; leave?: (href: string) => void } = {}) {
  window.history.replaceState(null, '', at)
  setSession(as.token!, { row_id: as.user!, email: null, full_name: null })
  const host = document.createElement('featherbase-bar')
  host.dataset.app = 'barproof'
  host.dataset.title = 'Bar proof'
  document.body.prepend(host)
  mounted = mountBar(host, { leave })
  const sidebar = document.createElement('featherbase-sidebar')
  setSidebarRows({ sections: [{ id: 'notes', items: [{ label: 'Notes', address: row, icon: 'list' }] }] })
  document.body.append(sidebar)
  return { sidebar, inside: within(sidebar.shadowRoot as unknown as HTMLElement), bar: within(host.shadowRoot as unknown as HTMLElement) }
}

/** A record link as RecordLink draws one on an app's page, going to `href`. */
function recordLinkOnPage(table: string, rowId: string, href: string): HTMLAnchorElement {
  const link = document.createElement('a')
  link.href = href
  link.dataset.recordLink = 'link'
  link.dataset.table = table
  link.dataset.row = rowId
  link.textContent = rowId
  // The page under test stays put: jsdom does not navigate.
  link.addEventListener('click', (event) => event.preventDefault())
  document.body.append(link)
  return link
}

const openedAt = (key: string, kind: string, label: string, path: string, at: number, sub?: string) => ({ kind, key, label, path, at, ...(sub && { sub }) })

test("An app's page is recorded", async ({ admin }) => {
  await installBarProof(admin)
  const leave = vi.fn()
  const { inside } = openAppPage(admin, { leave })
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  const entry = await within(recents).findByRole('link', { name: /Notes/ }, WAIT)
  expect(entry).toHaveAttribute('href', '/barproof/')
  // The tooltip says which app the page is in.
  expect(entry).toHaveAttribute('title', expect.stringContaining('Bar proof'))
  fireEvent.click(entry)
  expect(leave).toHaveBeenCalledWith('/barproof/')
})

test('A page no sidebar row names', async ({ admin }) => {
  await installBarProof(admin)
  const { inside } = openAppPage(admin, { at: '/barproof/?view=other', row: '/barproof/' })
  await inside.findByRole('link', { name: 'Notes' }, WAIT)
  await new Promise((done) => setTimeout(done, 300))
  expect(inside.queryByTestId('sidebar-recents')).not.toBeInTheDocument()
})

test('A record opened inside an app', async ({ admin }) => {
  await installBarProof(admin)
  const leave = vi.fn()
  const { inside } = openAppPage(admin, { leave })
  await inside.findByTestId('sidebar-recents', {}, WAIT)
  const recents = inside.getByTestId('sidebar-recents')
  fireEvent.click(recordLinkOnPage('Person', 'Administrator', '/barproof/?person=Administrator'))
  // The places already listed stay while the record's title arrives.
  expect(within(recents).getByRole('link', { name: /Notes/ })).toBeInTheDocument()
  const entry = await within(recents).findByRole('link', { name: /Administrator/ }, WAIT)
  expect(entry).toHaveAttribute('href', '/barproof/?person=Administrator')
  fireEvent.click(entry)
  expect(leave).toHaveBeenCalledWith('/barproof/?person=Administrator')
})

test('One entry per record', async ({ admin }) => {
  await installBarProof(admin)
  await admin.post('/api/events', { events: [openedAt('row:Person/Administrator', 'row', 'Administrator', rowHref('Person', 'Administrator'), Date.now() - 60_000, 'Person')] })
  const { inside } = openAppPage(admin)
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  expect(await within(recents).findByRole('link', { name: /Administrator/ }, WAIT)).toHaveAttribute('href', rowHref('Person', 'Administrator'))
  fireEvent.click(recordLinkOnPage('Person', 'Administrator', '/barproof/?person=Administrator'))
  await waitFor(() => expect(within(recents).getAllByRole('link', { name: /Administrator/ }).map((a) => a.getAttribute('href'))).toEqual(['/barproof/?person=Administrator']), WAIT)
})

test('a record link that opens the Admin, or another site, is left to where it goes', async ({ admin }) => {
  await installBarProof(admin)
  const { inside } = openAppPage(admin)
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  fireEvent.click(recordLinkOnPage('Person', 'Administrator', rowHref('Person', 'Administrator')))
  fireEvent.click(recordLinkOnPage('Person', 'Administrator', 'https://elsewhere.example/barproof/?person=Administrator'))
  await new Promise((done) => setTimeout(done, 300))
  expect(within(recents).queryByRole('link', { name: /Administrator/ })).not.toBeInTheDocument()
})

test("Frequent counts an app's page", async ({ admin }) => {
  await installBarProof(admin)
  const now = Date.now()
  const tables = ['Person', 'Role', 'Permission', 'Table', 'Saved View']
  await admin.post('/api/events', {
    events: [
      // The app's page, opened twice a while ago, then five other places since.
      openedAt('page:/barproof/?view=old', 'page', 'Old Notes', '/barproof/?view=old', now - 600_000, 'Bar proof'),
      openedAt('page:/barproof/?view=old', 'page', 'Old Notes', '/barproof/?view=old', now - 500_000, 'Bar proof'),
      ...tables.map((table, i) => openedAt(`list:${table}?`, 'list', table, `/featherbase/admin/table/${encodeURIComponent(table.toLowerCase().replace(/ /g, '-'))}`, now - 60_000 + i * 1000)),
    ],
  })
  // The page open now is not the frequent one: its own row is elsewhere.
  const { inside } = openAppPage(admin, { at: '/barproof/?view=unnamed', row: '/barproof/' })
  const frequent = await inside.findByTestId('sidebar-frequent', {}, WAIT)
  expect(frequent).toHaveTextContent('Old Notes')
  expect(frequent).toHaveAttribute('href', '/barproof/?view=old')
})

test('Recently Opened without the Admin', async ({ admin, createUser }) => {
  await installBarProof(admin)
  const reader = await createUser({ roles: ['Bar Reader'] })
  const { inside } = openAppPage(reader)
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  expect(await within(recents).findByRole('link', { name: /Notes/ }, WAIT)).toHaveAttribute('href', '/barproof/')
})

test("an app's page opens from the Admin's sidebar with a full page load", async ({ admin }) => {
  await installBarProof(admin)
  await admin.post('/api/events', { events: [openedAt('page:/barproof/', 'page', 'Notes', '/barproof/', Date.now() - 60_000, 'Bar proof')] })
  const assign = vi.spyOn(pageLoad, 'assign').mockImplementation(() => {})
  await renderApp('/featherbase/admin', admin)
  const recents = await screen.findByTestId('sidebar-recents', {}, WAIT)
  fireEvent.click(await within(recents).findByRole('link', { name: /Notes/ }, WAIT))
  expect(assign).toHaveBeenCalledWith('/barproof/')
})

test('Only places the person may open', async ({ admin, createUser }) => {
  await installBarProof(admin)
  const reader = await createUser({ roles: ['Bar Reader'] })
  const now = Date.now()
  await reader.post('/api/events', {
    events: [
      // An Admin address, kept from a time they could use the Admin, and a page of an app they cannot open.
      openedAt('list:barproof.note?', 'list', 'barproof.note', '/featherbase/admin/table/barproof.note', now - 30_000),
      openedAt('page:/goneapp/#jobs', 'page', 'Gone Jobs', '/goneapp/#jobs', now - 20_000, 'Gone app'),
    ],
  })
  const { inside, bar } = openAppPage(reader)
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  await within(recents).findByRole('link', { name: /Notes/ }, WAIT)
  expect(within(recents).getAllByTestId('sidebar-recent').map((entry) => entry.getAttribute('href'))).toEqual(['/barproof/'])
  // The command bar offers the same.
  fireEvent.click(inside.getByTestId('command-field'))
  await waitFor(() => expect(bar.getAllByTestId('awesomebar-recent').map((entry) => entry.textContent)).toEqual([expect.stringContaining('Notes')]), WAIT)
})

test("an app's place is not offered once the person cannot open the app", async ({ admin }) => {
  await installBarProof(admin)
  await admin.post('/api/events', { events: [openedAt('page:/goneapp/#jobs', 'page', 'Gone Jobs', '/goneapp/#jobs', Date.now() - 20_000, 'Gone app')] })
  const { inside } = openAppPage(admin)
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  await within(recents).findByRole('link', { name: /Notes/ }, WAIT)
  expect(within(recents).queryByRole('link', { name: /Gone Jobs/ })).not.toBeInTheDocument()
})

test('a page several open rows name is one place, under their words together', async ({ admin }) => {
  await installBarProof(admin)
  window.history.replaceState(null, '', '/barproof/#view=all&type=backfill')
  const leave = vi.fn()
  const { inside } = openAppPage(admin, { at: '/barproof/#view=all&type=backfill', leave })
  // As Tickets does: the view's row is at the page's own address; the chosen type's row would clear the type.
  act(() => setSidebarRows({
    current: ['#view=all&type=backfill', '#view=all'],
    sections: [
      { id: 'views', items: [{ label: 'All tickets', address: '#view=all&type=backfill', icon: 'list' }] },
      { id: 'types', items: [{ label: 'Backfill', address: '#view=all', icon: 'tag' }, { label: 'Access request', address: '#view=all&type=access', icon: 'tag' }] },
    ],
  }))
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  const entry = await within(recents).findByRole('link', { name: /All Tickets · Backfill/ }, WAIT)
  expect(entry).toHaveAttribute('href', '/barproof/#view=all&type=backfill')
})

test("a page keeps one entry when the app rewrites its row's address", async ({ admin }) => {
  await installBarProof(admin)
  const { inside } = openAppPage(admin, { at: '/barproof/?report=sales', row: '/barproof/?report=sales' })
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  await within(recents).findByRole('link', { name: /Notes/ }, WAIT)
  // As Dash does when a picker moves: the same row, at a new address.
  window.history.replaceState(null, '', '/barproof/?store=9&report=sales')
  act(() => setSidebarRows({ current: '/barproof/?store=9&report=sales', sections: [{ id: 'notes', items: [{ label: 'Notes', address: '/barproof/?store=9&report=sales', icon: 'list' }] }] }))
  await new Promise((done) => setTimeout(done, 300))
  expect(within(recents).getAllByRole('link', { name: /Notes/ })).toHaveLength(1)
})

test("a record the server titles for no one is listed under the name its link showed", async ({ admin, createUser }) => {
  await installBarProof(admin)
  const reader = await createUser({ roles: ['Bar Reader'] })
  const { inside } = openAppPage(reader)
  const recents = await inside.findByTestId('sidebar-recents', {}, WAIT)
  // RecordLink's shape: the name in its first element. The reader cannot read Person rows.
  const link = recordLinkOnPage('Person', 'Administrator', '/barproof/?person=Administrator')
  link.innerHTML = '<span>Asha Leader</span> <span>· E1001</span>'
  fireEvent.click(link)
  const entry = await within(recents).findByRole('link', { name: /Asha Leader/ }, WAIT)
  expect(entry).toHaveAttribute('href', '/barproof/?person=Administrator')
  expect(entry.querySelector('[data-record-link]')).toHaveAttribute('data-row', 'Administrator')
})
