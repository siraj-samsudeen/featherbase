// #1385 (slice 5, the owner's choice A): switching apps loads a new page, and the frame must not look rebuilt.
// The tab remembers what the frame showed last (whoami, the app catalog, each app's sidebar rows), so the next
// page's frame draws them on its first frame, before any answer comes back; signing out forgets them.
import { act, within } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { api, clearSession, setSession } from '../src/lib/api'
import { mountBar } from '../src/bar/mount'
import { rememberRows, rememberedRows, warmFrame } from '../src/lib/frame-memory'
import { QueryClient } from '@tanstack/react-query'
import { FeatherbaseSidebar } from '../src/bar/sidebar'
import { setSidebarRows } from '@featherbase/shop-floor/sidebar'
import { SIDEBAR_ROWS_GLOBAL } from 'shared'
import { test, expect } from './pg-test'

if (!customElements.get('featherbase-sidebar')) customElements.define('featherbase-sidebar', FeatherbaseSidebar)

let mounted: { unmount: () => void } | undefined
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  delete (window as unknown as Record<string, unknown>)[SIDEBAR_ROWS_GLOBAL]
})
afterEach(() => {
  act(() => mounted?.unmount())
  mounted = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** An app's page, as its served document mounts the bar and the sidebar. */
function openAppPage(as: TestClient) {
  setSession(as.token!, { row_id: as.user!, email: null, full_name: null })
  const host = document.createElement('featherbase-bar')
  host.dataset.app = 'tickets'
  host.dataset.title = 'Tickets'
  document.body.prepend(host)
  const sidebar = document.createElement('featherbase-sidebar')
  act(() => {
    document.body.append(sidebar)
    mounted = mountBar(host)
  })
  return within(sidebar.shadowRoot as unknown as HTMLElement)
}

/** The page is left as a full page load leaves it: nothing drawn, nothing given. */
function leavePage() {
  act(() => mounted?.unmount())
  mounted = undefined
  document.body.replaceChildren()
  delete (window as unknown as Record<string, unknown>)[SIDEBAR_ROWS_GLOBAL]
}

const ROWS = { sections: [{ id: 'views', items: [{ label: 'All Tickets', address: '#all', icon: 'inbox' as const, count: 4 }] }] }

test("the next page's frame draws the rows and the account from the tab's memory on its first frame", async ({ admin }) => {
  setSidebarRows(ROWS)
  const first = openAppPage(admin)
  await first.findByRole('link', { name: /All Tickets/ })
  await first.findByTestId('session-user')
  leavePage()

  // The server never answers now, and the app gives no rows yet: what the frame draws is the tab's memory.
  vi.spyOn(api, 'get').mockImplementation(() => new Promise(() => {}))
  const next = openAppPage(admin)
  expect(await next.findByTestId('session-user')).toBeInTheDocument()
  expect(await next.findByRole('link', { name: /All Tickets/ })).toHaveAttribute('href', '#all')
})

test('signing out forgets what the frame showed', async ({ admin }) => {
  setSidebarRows(ROWS)
  const first = openAppPage(admin)
  await first.findByRole('link', { name: /All Tickets/ })
  leavePage()
  clearSession()
  expect(Object.keys(sessionStorage).filter((key) => key.startsWith('featherbase:frame:'))).toEqual([])
})

test("the rows an app gave are kept per person, and a signed-out page keeps none", () => {
  const rows = { sections: [{ id: 'views', items: [{ id: 'open', label: 'Open', icon: 'inbox' as const, address: '#view=open' }] }] }
  rememberRows('person-a', 'tickets', rows)
  expect(rememberedRows('person-a', 'tickets')).toEqual(rows)
  expect(rememberedRows('person-b', 'tickets')).toBeUndefined()
  rememberRows(undefined, 'tasker', rows)
  expect(rememberedRows(undefined, 'tasker')).toBeUndefined()
})

test('a signed-out page warms nothing, and has nothing to stop', () => {
  const client = new QueryClient()
  const stop = warmFrame(client, undefined)
  stop()
  expect(client.getQueryData(['whoami'])).toBeUndefined()
})
