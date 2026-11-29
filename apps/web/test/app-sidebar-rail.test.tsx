// #1248: collapsed, every app's sidebar (<featherbase-sidebar>) is an icon rail,
// never hidden, and its control is the sidebar's own: a footer row and its edge.
// #1385 (slice 4): the app gives its rows as data (setSidebarRows) and the frame draws them.
// The bar and the sidebar are mounted the way an app's served document mounts
// them (runtime-shell.ts, bar/main.tsx). Widths and pixels are the verifier's.
import { act, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, vi } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { api, setSession } from '../src/lib/api'
import { mountBar } from '../src/bar/mount'
import { FeatherbaseSidebar } from '../src/bar/sidebar'
import { readSidebarRows, setSidebarRows, type SidebarRows } from '@featherbase/shop-floor/sidebar'
import { SIDEBAR_ROWS_GLOBAL } from 'shared'
import { test, expect } from './pg-test'

if (!customElements.get('featherbase-sidebar')) customElements.define('featherbase-sidebar', FeatherbaseSidebar)

let mounted: { unmount: () => void } | undefined
beforeEach(() => {
  localStorage.clear()
  delete (window as unknown as Record<string, unknown>)[SIDEBAR_ROWS_GLOBAL]
})
afterEach(() => {
  act(() => mounted?.unmount())
  mounted = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** A Tickets-like sidebar, given as data (#1385): two views with icons and counts, a Types section that folds
 *  its types into one icon, and a report row asking for initials. */
const ROWS: SidebarRows = {
  current: '#all',
  sections: [
    { id: 'views', items: [
      { label: 'All Tickets', address: '#all', icon: 'inbox', count: 12 },
      { label: 'My Requests', address: '#mine', icon: 'person', count: 2 },
    ] },
    { id: 'types', title: 'Types', icon: 'tag', items: [
      { label: 'Access Request', address: '#access', icon: 'tag', count: 3 },
      { label: 'Backfill', address: '#backfill', icon: 'tag', count: 0 },
    ] },
    { id: 'reports', title: 'Reports', items: [
      { label: 'Repair Jobs', address: '#jobs', icon: 'wrench' },
      { label: 'Sales Versus Target', address: '#report', icon: 'report', initials: true },
    ] },
  ],
}

function openAppPage(as: TestClient, rows: SidebarRows = ROWS, leave?: (href: string) => void) {
  setSession(as.token!, { row_id: as.user!, email: null, full_name: null })
  setSidebarRows(rows)
  const host = document.createElement('featherbase-bar')
  host.dataset.app = 'tickets'
  host.dataset.title = 'Tickets'
  document.body.prepend(host)
  mounted = mountBar(host, leave && { leave })
  const sidebar = document.createElement('featherbase-sidebar')
  sidebar.setAttribute('aria-label', 'Ticket views')
  document.body.append(sidebar)
  return { bar: within(host.shadowRoot as unknown as HTMLElement), sidebar }
}

const shadow = (el: HTMLElement) => within(el.shadowRoot as unknown as HTMLElement)
const collapsed = (el: HTMLElement) => el.hasAttribute('data-collapsed')

/** The sidebar's frame, drawn, with the app's rows in it. */
async function framed(sidebar: HTMLElement) {
  await shadow(sidebar).findByTestId('session-user')
  await shadow(sidebar).findByRole('link', { name: /All Tickets/ })
}

test('the control is on the sidebar, not in the bar, and collapses it to a rail that stays usable', async ({ admin }) => {
  const { bar, sidebar } = openAppPage(admin)
  // #1253: the account sits at the sidebar's foot, in its shadow.
  await framed(sidebar)
  expect(bar.queryByTestId('sidebar-collapse')).not.toBeInTheDocument()

  const control = shadow(sidebar).getByTestId('sidebar-collapse')
  expect(control).toHaveAccessibleName('Collapse sidebar')
  expect(control.title).toMatch(/^Collapse Sidebar · (⌘B|Ctrl\+B)$/)
  // #1251's keyboard-shortcut list finds it by these.
  expect(control).toHaveAttribute('data-shortcut-id', 'sidebar')
  expect(control.getAttribute('data-shortcut-key')).toMatch(/^(⌘B|Ctrl\+B)$/)
  await userEvent.click(control)
  expect(collapsed(sidebar)).toBe(true)
  // A rail, not a hidden sidebar: still in the tab order and the accessibility tree.
  expect(sidebar.inert).toBe(false)
  expect(sidebar).not.toHaveAttribute('aria-hidden')
  expect(control).toHaveAccessibleName('Expand sidebar')
  // Every row keeps its name.
  expect(shadow(sidebar).getByRole('link', { name: /All Tickets/ })).toBeInTheDocument()

  await userEvent.click(control)
  expect(collapsed(sidebar)).toBe(false)
})

test("the sidebar's edge toggles it too", async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  const edge = shadow(sidebar).getByTestId('sidebar-edge')
  await userEvent.click(edge)
  expect(collapsed(sidebar)).toBe(true)
  await userEvent.click(edge)
  expect(collapsed(sidebar)).toBe(false)
})

test('the open row is marked, and each row is a link to its address with its count beside it', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  const all = shadow(sidebar).getByRole('link', { name: /All Tickets/ })
  expect(all).toHaveAttribute('aria-current', 'page')
  expect(all).toHaveAttribute('href', '#all')
  expect(all).toHaveTextContent('All Tickets12')
  expect(shadow(sidebar).getByRole('link', { name: /My Requests/ })).not.toHaveAttribute('aria-current')
  // Open, a folding section is a heading and its rows.
  expect(shadow(sidebar).getByRole('heading', { name: 'Types' })).toBeInTheDocument()
  // Slice 5: a count of nothing is noise, so a zero is not drawn.
  expect(shadow(sidebar).getByRole('link', { name: /Backfill/ })).toHaveTextContent(/^Backfill$/)
})

test("the open row wears the app's own colour, its icon too", async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  const all = shadow(sidebar).getByRole('link', { name: /All Tickets/ })
  expect(all).toHaveClass('text-action')
  expect(all.querySelector('[data-testid="sidebar-item-icon"]')).toHaveClass('text-action')
  const other = shadow(sidebar).getByRole('link', { name: /My Requests/ })
  expect(other).not.toHaveClass('text-action')
  expect(other.querySelector('[data-testid="sidebar-item-icon"]')).not.toHaveClass('text-action')
})

test('rows the app gives again are drawn again, and the open row follows', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  act(() => setSidebarRows({ ...ROWS, current: '#mine' }))
  await waitFor(() => expect(shadow(sidebar).getByRole('link', { name: /My Requests/ })).toHaveAttribute('aria-current', 'page'))
  expect(shadow(sidebar).getByRole('link', { name: /All Tickets/ })).not.toHaveAttribute('aria-current')
})

test('in the rail a row that asks for initials shows them; a row with its own icon keeps the icon', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  await userEvent.click(shadow(sidebar).getByTestId('sidebar-collapse'))
  expect(shadow(sidebar).getByRole('link', { name: 'Sales Versus Target' })).toHaveAttribute('data-rail-mark', 'SV')
  expect(shadow(sidebar).getByRole('link', { name: 'Repair Jobs' })).not.toHaveAttribute('data-rail-mark')
  expect(shadow(sidebar).getByRole('link', { name: /My Requests/ })).not.toHaveAttribute('data-rail-mark')
})

test('in the rail a count is a badge on its icon, and a zero count shows none', async ({ admin }) => {
  const { sidebar } = openAppPage(admin, { sections: [{ id: 'views', items: [
    { label: 'All Tickets', address: '#all', icon: 'inbox', count: 12 },
    { label: 'Nothing Waiting', address: '#none', icon: 'check', count: 0 },
  ] }] })
  await framed(sidebar)
  await userEvent.click(shadow(sidebar).getByTestId('sidebar-collapse'))
  expect(shadow(sidebar).getByRole('link', { name: /All Tickets/ }).querySelector('[data-sidebar-count]')).toHaveTextContent('12')
  expect(shadow(sidebar).getByRole('link', { name: /Nothing Waiting/ }).querySelector('[data-sidebar-count]')).toBeNull()
})

test("hovering or focusing a rail icon names it at once, with its count; open, nothing is shown", async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  const row = () => shadow(sidebar).getByRole('link', { name: /All Tickets/ })
  fireEvent.pointerOver(row())
  expect(shadow(sidebar).queryByRole('tooltip')).not.toBeInTheDocument()

  await userEvent.click(shadow(sidebar).getByTestId('sidebar-collapse'))
  fireEvent.pointerOver(row())
  expect(shadow(sidebar).getByRole('tooltip')).toHaveTextContent('All Tickets · 12')
  fireEvent.pointerOut(row())
  await waitFor(() => expect(shadow(sidebar).queryByRole('tooltip')).not.toBeInTheDocument())

  // jsdom sends no focusin out of a shadow root whose host already holds the focus (the collapse control had
  // it); a browser does. The event is sent as the browser sends it.
  act(() => row().focus())
  fireEvent.focusIn(row())
  expect(shadow(sidebar).getByRole('tooltip')).toHaveTextContent('All Tickets · 12')
})

test('a folding section becomes one icon whose menu lists its rows, and choosing one opens its address', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  await userEvent.click(shadow(sidebar).getByTestId('sidebar-collapse'))
  const fold = shadow(sidebar).getByRole('button', { name: 'Types' })
  expect(fold).toHaveAttribute('aria-haspopup', 'menu')
  // In the rail the section's rows are not shown: the menu stands for them.
  expect(shadow(sidebar).queryByRole('link', { name: /Backfill/ })).not.toBeInTheDocument()

  await userEvent.click(fold)
  const menu = shadow(sidebar).getByRole('menu', { name: 'Types' })
  expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Access Request3', 'Backfill'])
  await userEvent.click(within(menu).getByRole('menuitem', { name: /Backfill/ }))
  expect(window.location.hash).toBe('#backfill')
  expect(shadow(sidebar).queryByRole('menu')).not.toBeInTheDocument()

  // By keyboard: Enter opens it, Escape closes it and returns to the fold.
  act(() => fold.focus())
  await userEvent.keyboard('{Enter}')
  expect(shadow(sidebar).getByRole('menu', { name: 'Types' })).toBeInTheDocument()
  fireEvent.keyDown(shadow(sidebar).getByRole('menu'), { key: 'Escape' })
  expect(shadow(sidebar).queryByRole('menu')).not.toBeInTheDocument()
  expect(sidebar.shadowRoot!.activeElement).toBe(fold)

  // Expanded again, the section is a heading and its rows once more.
  await userEvent.click(shadow(sidebar).getByTestId('sidebar-collapse'))
  expect(shadow(sidebar).getByRole('heading', { name: 'Types' })).toBeInTheDocument()
  window.location.hash = ''
})

test('Ctrl/Cmd+B still toggles from the page, and the choice is kept for this person', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  expect(fireEvent.keyDown(document.body, { key: 'b', metaKey: true })).toBe(false)
  expect(collapsed(sidebar)).toBe(true)
  expect(localStorage.getItem(`fc-sidebar-collapsed:${admin.user}`)).toBe('1')
})

test('at phone width the sidebar is the drawer as before, and the bar keeps its menu button', async ({ admin }) => {
  vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
    matches: q === '(width < 48rem)', media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }) as MediaQueryList)
  const { bar, sidebar } = openAppPage(admin)
  const menu = await bar.findByTestId('sidebar-toggle')
  expect(sidebar.inert).toBe(true)
  await userEvent.click(menu)
  expect(sidebar.hasAttribute('data-open')).toBe(true)
  expect(collapsed(sidebar)).toBe(false)
  // Choosing a row closes the drawer.
  await userEvent.click(await shadow(sidebar).findByRole('link', { name: /My Requests/ }))
  expect(sidebar.hasAttribute('data-open')).toBe(false)
  window.location.hash = ''
})

test('the fold menu: arrows move, Tab and a click outside close it, and the fold toggles it', async ({ admin }) => {
  const { sidebar } = openAppPage(admin, { ...ROWS, current: ['#all', '#backfill'] })
  await framed(sidebar)
  await userEvent.click(shadow(sidebar).getByTestId('sidebar-collapse'))
  const fold = shadow(sidebar).getByRole('button', { name: 'Types' })
  await userEvent.click(fold)
  const menu = shadow(sidebar).getByRole('menu', { name: 'Types' })
  const [first, second] = within(menu).getAllByRole('menuitem')
  // The open type is marked in the menu as it is in the list.
  expect(second).toHaveAttribute('aria-current', 'page')
  // Focus inside a shadow root shows on the root, not the document.
  const focused = () => sidebar.shadowRoot!.activeElement
  expect(focused()).toBe(first)
  fireEvent.keyDown(menu, { key: 'ArrowDown' })
  expect(focused()).toBe(second)
  fireEvent.keyDown(menu, { key: 'ArrowUp' })
  expect(focused()).toBe(first)
  fireEvent.keyDown(menu, { key: 'Tab' })
  expect(shadow(sidebar).queryByRole('menu')).not.toBeInTheDocument()

  await userEvent.click(fold)
  expect(shadow(sidebar).getByRole('menu')).toBeInTheDocument()
  // The fold again: closed.
  await userEvent.click(fold)
  expect(shadow(sidebar).queryByRole('menu')).not.toBeInTheDocument()

  await userEvent.click(fold)
  fireEvent.pointerDown(document.body)
  expect(shadow(sidebar).queryByRole('menu')).not.toBeInTheDocument()
})

test('a sidebar the app does not name is called Application navigation', async ({ admin }) => {
  setSession(admin.token!, { row_id: admin.user!, email: null, full_name: null })
  const bare = document.createElement('featherbase-sidebar')
  document.body.append(bare)
  expect(bare).toHaveAttribute('aria-label', 'Application navigation')
})

// #1385 (slice 4): one frame. The app's rows are the platform's own, drawn in the frame's links from data, between
// the top and the platform's groups; nothing the app puts in the element is drawn.
test("an app's rows sit in the shared frame's links, before the platform's groups", async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  const links = shadow(sidebar).getByTestId('sidebar-links')
  expect(links.querySelector('slot')).toBeNull()
  const sections = shadow(sidebar).getByTestId('sidebar-slot-sections')
  expect(sections.compareDocumentPosition(shadow(sidebar).getByTestId('sidebar-slot-defaults')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect([...sections.querySelectorAll('[data-sidebar-section]')].map((section) => section.getAttribute('data-sidebar-section'))).toEqual(['views', 'types', 'reports'])
})

test("a row named after one of the platform's pieces, or going to another site, is not drawn", async ({ admin }) => {
  const { sidebar } = openAppPage(admin, { sections: [{ id: 'views', items: [
    { label: 'All Tickets', address: '#all', icon: 'inbox' },
    { label: 'Recently Opened', address: '#recent', icon: 'list' },
    { label: 'Elsewhere', address: '//example.com/', icon: 'link' },
    { label: 'Run', address: 'javascript:void(0)', icon: 'link' },
  ] }] })
  await framed(sidebar)
  const sections = shadow(sidebar).getByTestId('sidebar-slot-sections')
  expect(within(sections).getAllByRole('link').map((link) => link.textContent)).toEqual(['All Tickets'])
})

test("a row's own rows are drawn under it, and the open one is marked", async ({ admin }) => {
  const { sidebar } = openAppPage(admin, { current: '#project=b', sections: [{ id: 'tasks', items: [
    { label: 'Projects', address: '#projects', icon: 'folder', children: [
      { label: 'Shelf Labels', address: '#project=a', count: 2 },
      { label: 'Window Display', address: '#project=b' },
    ] },
  ] }] })
  await shadow(sidebar).findByRole('link', { name: 'Projects' })
  expect(shadow(sidebar).getByRole('link', { name: 'Window Display' })).toHaveAttribute('aria-current', 'page')
  expect(shadow(sidebar).getByRole('link', { name: 'Shelf Labels2' })).not.toHaveAttribute('aria-current')
  expect(shadow(sidebar).getByRole('link', { name: 'Projects' })).not.toHaveAttribute('aria-current')
})

test('the rows the app gave last can be read back, as its own tests do', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  expect(readSidebarRows()).toEqual(ROWS)
})

test('a row or a section whose icon the platform does not know is drawn with the list icon', async ({ admin }) => {
  const { sidebar } = openAppPage(admin, { sections: [
    { id: 'views', items: [{ label: 'All Tickets', address: '#all', icon: 'rocket' as never }] },
    { id: 'types', title: 'Types', icon: 'rocket' as never, items: [{ label: 'Backfill', address: '#backfill', icon: 'tag' }] },
  ] })
  await framed(sidebar)
  const sections = shadow(sidebar).getByTestId('sidebar-slot-sections')
  expect(within(sections).getAllByRole('link').map((link) => link.textContent)).toEqual(['All Tickets', 'Backfill'])
  expect(within(sections).getByRole('link', { name: 'All Tickets' }).querySelector('svg')).not.toBeNull()
})

test("a row to an Admin page opens it through the platform's way there, not as a plain link", async ({ admin }) => {
  const leave = vi.fn()
  const { sidebar } = openAppPage(admin, { sections: [{ id: 'pages', items: [
    { label: 'All Tickets', address: '#all', icon: 'inbox' },
    { label: 'Edit The Register', address: '/featherbase/admin/table/example.asset', icon: 'table' },
  ] }] }, leave)
  await framed(sidebar)
  const row = shadow(sidebar).getByRole('link', { name: 'Edit The Register' })
  expect(row).toHaveAttribute('href', '/featherbase/admin/table/example.asset')
  expect(fireEvent.click(row)).toBe(false)
  await waitFor(() => expect(leave).toHaveBeenCalledWith('/featherbase/admin/table/example.asset'))
})

test('a sidebar the app moves within its page keeps its frame', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  const frame = sidebar.shadowRoot!.querySelector('.sidebar-frame')
  document.body.append(sidebar)
  await act(async () => {})
  expect(sidebar.shadowRoot!.querySelector('.sidebar-frame')).toBe(frame)
})

test('a sidebar the app takes out and puts back draws its frame again', async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  sidebar.remove()
  await act(async () => {})
  expect(sidebar.shadowRoot!.querySelector('.sidebar-frame')).toBeNull()
  document.body.append(sidebar)
  expect(shadow(sidebar).getByTestId('sidebar-collapse')).toHaveAccessibleName('Collapse sidebar')
})

test('everything in the sidebar reads in Title Case, the words the data gives included', async ({ admin }) => {
  const { sidebar } = openAppPage(admin, {
    sections: [{ id: 'types', title: 'ticket types', items: [
      { label: 'Access request', address: '#access', icon: 'tag', children: [{ label: 'needs a manager', address: '#access-manager' }] },
      { label: 'stock and pricing', address: '#stock', icon: 'box' },
    ] }],
  })
  const view = shadow(sidebar)
  await view.findByRole('link', { name: 'Access Request' })
  expect(view.getByRole('heading', { name: 'Ticket Types' })).toBeInTheDocument()
  expect(view.getByRole('link', { name: 'Needs A Manager' })).toBeInTheDocument()
  expect(view.getByRole('link', { name: 'Stock & Pricing' })).toBeInTheDocument()
})

test("the sidebar element is the one the browser holds still between Featherbase pages, as the Admin's is", async ({ admin }) => {
  const { sidebar } = openAppPage(admin)
  await framed(sidebar)
  expect(sidebar.style.viewTransitionName).toBe('featherbase-sidebar')
  // The Admin's document opts in as every app's does (runtime-shell.ts).
  const { readFileSync } = await import('node:fs')
  expect(readFileSync('index.html', 'utf8')).toMatch(/@view-transition \{ navigation: auto; \}/)
})

// Slice 5: a long list of one kind (Tasker's projects) shows its first eight, then Show More; the open one shows
// whatever its place.
test('a long list shows eight rows, then Show More, and the open row always', async ({ admin }) => {
  const projects = Array.from({ length: 12 }, (_, i) => ({ label: `Project ${i + 1}`, address: `#p${i + 1}` }))
  const { sidebar } = openAppPage(admin, { current: '#p11', sections: [{ id: 'work', items: [
    { label: 'Projects', address: '#projects', icon: 'folder', children: projects },
  ] }] })
  const view = shadow(sidebar)
  await view.findByRole('link', { name: 'Project 1' })
  const shown = () => view.getAllByRole('link').map((link) => link.textContent).filter((text) => text?.startsWith('Project '))
  expect(shown()).toEqual(['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5', 'Project 6', 'Project 7', 'Project 8', 'Project 11'])
  await userEvent.click(view.getByRole('button', { name: 'Show 3 More' }))
  expect(shown()).toHaveLength(12)
  await userEvent.click(view.getByRole('button', { name: 'Show Fewer' }))
  expect(shown()).toHaveLength(9)
})

// Slice 5 (developer experience): an app that declares sections and gives a runtime section of another id is
// told once, since a typo in an id otherwise becomes a silent extra section.
test('a runtime section whose id no declared section has is reported once to the app developer', async ({ admin }) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const get = api.get
  vi.spyOn(api, 'get').mockImplementation((path: string) => (path === '/api/app_catalog'
    ? Promise.resolve([{ name: 'tickets', title: 'Tickets', href: '/tickets/', sidebar: [{ id: 'views', items: [{ label: 'All Tickets', address: '/tickets/#all', icon: 'inbox' }] }] }])
    : get(path)) as never)
  const { sidebar } = openAppPage(admin, { sections: [{ id: 'veiws', items: [{ label: 'Mine', address: '#mine', icon: 'person' }] }] })
  await shadow(sidebar).findByRole('link', { name: 'Mine' })
  await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"veiws".*no section.*declares/)))
  expect(warn.mock.calls.filter(([message]) => String(message).includes('"veiws"'))).toHaveLength(1)
})
