// #489 (design D3, "One top bar on every address"): one bar, drawn by the
// platform, on the Admin screens, the no-access page, an address with nothing there and the account pages. The address names it; the right side
// is "Open Admin" (app addresses, people who can use Admin), the theme toggle
// and the Account menu. What jsdom cannot see (pixels: the bar's height and
// frame on both addresses, sideways scroll, wrapping, and a real browser
// following the hand-off across hosts) is not claimed here.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resolve } from 'node:path'
import { afterEach, vi } from 'vitest'
import { ACCOUNT_CONNECTED_APPS_PATH, ACCOUNT_SIGN_IN_METHODS_PATH, rowHref } from 'shared'
import { config } from 'server/src/config'
import { parseInstanceAddresses } from 'server/src/instance-addresses'
import { discoverPackages } from 'server/src/runtime-packages'
import { PHONE_QUERY } from '../src/components/TopBar'
import { recordAction } from '../src/lib/recents'
import { followDevice } from '../src/lib/theme'
import { api, getToken } from '../src/lib/api'
import { test, expect, renderApp } from './pg-test'
import { appChoices, currentApp } from './app-switcher'

type Client = Parameters<typeof renderApp>[1]

afterEach(async () => {
  // An app installed by a test stays loaded in this process after its rows
  // roll back: forget it, so the next test sees no app installed.
  await discoverPackages([])
  config.instanceAddresses = null
  followDevice()
  vi.restoreAllMocks()
})

/** The in-process server is reached as `localhost`: list it as this address. */
function onAddressThatOpens(opens: string) {
  const other = opens === 'admin' ? 'dash' : 'admin'
  config.instanceAddresses = parseInstanceAddresses(
    JSON.stringify([
      { address: 'http://localhost', opens, emails: true },
      { address: 'http://elsewhere.example.test', opens: other },
    ]),
    'test',
  )
}

/** #1253: the platform's chrome. A page with a sidebar has no top bar: the
 *  switcher is at the sidebar's top and the account at its foot. A page
 *  without one (no access, an address with nothing there) keeps the bar. */
/** A Featherbase page outside the Admin shell, drawn under the plain bar: an address with nothing there. */
const NO_SIDEBAR = '/featherbase/no-such-page'
const bar = () => waitFor(() =>
  document.querySelector<HTMLElement>('[data-testid="admin-sidebar"], [data-testid="account-sidebar"]') ?? screen.getByTestId('top-bar'))
const nameElement = async () => within(await bar()).findByTestId('top-bar-name')
/** The bar's name as shown: the switcher's button (#1227, #1236) or the plain name. */
const barName = nameElement
/** Where the bar's name leads: the switcher's logo (#1227), or the plain name's link. */
const barHome = async () => {
  const name = await nameElement()
  return name.tagName === 'BUTTON' ? within(await bar()).getByTestId('top-bar-home') : name
}
/** The bar once whoami has answered: the Account menu's avatar is drawn. */
const settledBar = async () => {
  await screen.findByTestId('session-user')
  return bar()
}
const openAccountMenu = async () => {
  await userEvent.click(await screen.findByTestId('session-user'))
  return screen.findByTestId('account-menu')
}

// ---- 2. the name ---------------------------------------------------------------

test('on the Admin screens the bar is named Featherbase', async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  expect(await barName()).toHaveTextContent('Featherbase')
})

test("on an app's address the account page is named for the app", async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await waitFor(async () => expect(await barName()).toHaveTextContent('Dash stand-in'))
})

// #1006: someone who can use Admin stays in its frame on their account pages.
test('on the Admin address the account page has the Admin frame for someone who can use Admin', async ({ admin }) => {
  onAddressThatOpens('admin')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  expect(await screen.findByTestId('admin-sidebar')).toBeInTheDocument()
  expect(await screen.findByTestId('sign-in-methods')).toBeInTheDocument()
})

// Verifier, round 2 on #495: on an app's address every page's tab says the
// app, and app content never shows under the Admin name.
test("on an app's address the account page's tab title is the app's name", async ({ admin }) => {
  document.title = 'Featherbase'
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await waitFor(() => expect(document.title).toBe('Sign-In Methods · Dash stand-in'))
})

// #758: the platform destination has one name, Featherbase.
test('on the Admin screens the tab title is Featherbase', async ({ admin }) => {
  document.title = 'Featherbase'
  await renderApp('/featherbase/admin', admin)
  await settledBar()
  await waitFor(() => expect(document.title).toBe('Featherbase'))
})

test("the Admin logo's tooltip is Featherbase", async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  const logo = await within(await settledBar()).findByRole('link', { name: 'Featherbase' })
  expect(logo).toHaveAttribute('title', 'Featherbase')
})

test('on the Admin address the account page tab title is Featherbase for someone who can use Admin', async ({ admin }) => {
  document.title = 'Featherbase'
  onAddressThatOpens('admin')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await settledBar()
  await waitFor(() => expect(document.title).toBe('Sign-In Methods · Featherbase'))
})

// #501 item 3: on the Admin address the account page is named for where the
// person belongs.
test("on the Admin address the account page's tab title names the app a person who cannot use Admin can open", async ({ admin, createUser }) => {
  document.title = 'Featherbase'
  await installDashApp(admin)
  onAddressThatOpens('admin')
  const reader = await createUser({ email: 'viewer.account.tab@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, reader)
  await settledBar()
  await waitFor(() => expect(document.title).toBe('Sign-In Methods · Dash stand-in'))
})

test('on the Admin address the account page is named Featherbase for someone who can open nothing', async ({ createUser }) => {
  onAddressThatOpens('admin')
  const nobody = await createUser({ email: 'nobody.account@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, nobody)
  await settledBar()
  await waitFor(async () => expect(await barName()).toHaveTextContent(/^Featherbase$/))
})

test("on the Admin address the account page's tab title is Featherbase for someone who can open nothing", async ({ createUser }) => {
  document.title = 'Dash'
  onAddressThatOpens('admin')
  const nobody = await createUser({ email: 'nobody.account.tab@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, nobody)
  await settledBar()
  await waitFor(() => expect(document.title).toBe('Sign-In Methods · Featherbase'))
})

test("on an app's address the account page stays named for the app for someone who cannot use Admin", async ({ admin, createUser }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  const nobody = await createUser({ email: 'nobody.dash.account@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, nobody)
  await settledBar()
  await waitFor(async () => expect(await barName()).toHaveTextContent(/^Dash stand-in$/))
})

// ---- 2b. an app installed under Feather Dash's name (#671) -----------------------
// The bar leads to the app's own root.

const DASH_STAND_IN = resolve('../..', 'test-apps/fixtures/dash-stand-in')

/** An app installed under the name dash, open to everyone (its entry
 *  Table is readable by All, which is no Table grant of a person's own). */
async function installDashApp(admin: Client) {
  expect(await discoverPackages([DASH_STAND_IN])).toEqual([])
  await admin.post('/api/install_app', { name: 'dash' })
}

test("on an app's address whose app is installed, the bar's name leads to the app's root", async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await settledBar()
  await waitFor(async () => expect(await barHome()).toHaveAttribute('href', '/dash/'))
})

// Codex round 1 on #672: the link follows the installation, not whether the
// app can be opened right now; a disabled app's root says it is unavailable.
// #501 names the account page for the app a person belongs to: an app that
// everyone can open (Tasker grants All) is no one's in particular, so only the
// app installed under Feather Dash's name takes its place (e2e
// top-bar.spec.ts, items 3).
const OTHER_APP = resolve('../..', 'test-apps/other')

test('on the Admin address the account page is Featherbase for someone who can open only an app open to everyone', async ({ admin, createUser }) => {
  expect(await discoverPackages([OTHER_APP])).toEqual([])
  await admin.post('/api/install_app', { name: 'other' })
  onAddressThatOpens('admin')
  const nobody = await createUser({ email: 'nobody.other.app@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, nobody)
  await settledBar()
  await waitFor(async () => expect(await barName()).toHaveTextContent(/^Featherbase$/))
})

test("on an app's address whose installed app is disabled, the bar's name still leads to the app's root", async ({ admin }) => {
  await installDashApp(admin)
  await admin.post('/api/set_app_enabled', { name: 'dash', enabled: false })
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await settledName('Dash stand-in')
  expect(await barHome()).toHaveAttribute('href', '/dash/')
})

test('on the Admin address the account page is named for the installed app a person who cannot use Admin can open', async ({ admin, createUser }) => {
  await installDashApp(admin)
  onAddressThatOpens('admin')
  const reader = await createUser({ email: 'dash.app.reader@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, reader)
  await settledBar()
  await waitFor(async () => expect(await barName()).toHaveTextContent(/^Dash stand-in$/))
})

// ---- 3. Admin menus on the Admin screens only ---------------------------------

test("on an app's address the account page has the bar and no Admin menus, even for someone who can use Admin", async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await settledBar()
  expect(await screen.findByTestId('sign-in-methods')).toBeInTheDocument()
  expect(screen.queryByTestId('admin-sidebar')).not.toBeInTheDocument()
  // #1385: Search or Command is the platform's, on every page with a sidebar; so is the bell (slice 2).
  expect(await screen.findByTestId('command-field')).toBeInTheDocument()
  expect(await screen.findByTestId('notif-bell')).toBeInTheDocument()
  // #1235 item 7: the shared sidebar is not the Admin's: only the Account group.
  expect(screen.getByTestId('account-sidebar')).toBeInTheDocument()
})

// ---- 4. the right side, and "Open Admin" ---------------------------------------

test("Open Admin is offered on an app's address to a person who can use Admin", async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(NO_SIDEBAR, admin)
  expect(await within(await settledBar()).findByTestId('open-admin')).toHaveTextContent('Open Admin')
})

test('Open Admin is not offered to a person who cannot use Admin', async ({ admin, createUser }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  const reader = await createUser({ email: 'viewer.bar@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, reader)
  await waitFor(async () => expect(await barName()).toHaveTextContent('Dash stand-in'))
  expect(within(await settledBar()).queryByTestId('open-admin')).not.toBeInTheDocument()
})

test('Open Admin is not offered on the Admin screens', async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  expect(within(await settledBar()).queryByTestId('open-admin')).not.toBeInTheDocument()
})

// #501 item 2: the bar never offers to go where the person already is.
const settledName = async (name: string) => {
  const bar = await settledBar()
  await waitFor(async () => expect(await barName()).toHaveTextContent(name))
  await new Promise((resolve) => setTimeout(resolve, 50))
  return bar
}

test('Open Admin is not offered on the account page on the Admin address', async ({ admin }) => {
  onAddressThatOpens('admin')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  expect(within(await settledName('Featherbase')).queryByTestId('open-admin')).not.toBeInTheDocument()
})

test('Open Admin is not offered on a host the list does not name, which holds the Admin', async ({ admin }) => {
  await renderApp(NO_SIDEBAR, admin)
  const bar = await settledBar()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(within(bar).queryByTestId('open-admin')).not.toBeInTheDocument()
})

test('at phone width Open Admin is not in the Account menu on the Admin address', async ({ admin }) => {
  phoneWidth()
  onAddressThatOpens('admin')
  await renderApp(NO_SIDEBAR, admin)
  await settledBar()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(within(await openAccountMenu()).queryByTestId('open-admin')).not.toBeInTheDocument()
})

test('the right side reads Open Admin, the theme toggle, then the Account menu', async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(NO_SIDEBAR, admin)
  await within(await settledBar()).findByTestId('open-admin')
  const right = within(await settledBar()).getByTestId('top-bar-right')
  const order = [...right.querySelectorAll('[data-testid="open-admin"], [data-testid="theme-toggle"], [data-testid="session-user"]')]
    .map((el) => el.getAttribute('data-testid'))
  expect(order).toEqual(['open-admin', 'theme-toggle', 'session-user'])
})

// ---- 5. the Account menu --------------------------------------------------------

test('the Account menu holds the name, + Add Another Account (#1255), Sign-In Methods, Connected Apps (#1207), What You Can See (#628), then Log Out', async ({ admin }) => {
  await renderApp(NO_SIDEBAR, admin)
  const menu = await openAccountMenu()
  const order = [...menu.querySelectorAll('[data-testid="account-identity"], [role="menuitem"]')].map((el) => el.getAttribute('data-testid'))
  expect(order).toEqual(['account-identity', 'add-account', 'account-sign-in-methods', 'account-connected-apps', 'account-access-explanation', 'logout'])
})

test("the Account menu's Sign-In Methods opens the account page", async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  await openAccountMenu()
  expect(screen.getByTestId('account-sign-in-methods')).toHaveAttribute('href', ACCOUNT_SIGN_IN_METHODS_PATH)
})

test("the Account menu's Connected Apps opens the account page and closes the menu", async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  await openAccountMenu()
  const link = screen.getByTestId('account-connected-apps')
  expect(link).toHaveAttribute('href', ACCOUNT_CONNECTED_APPS_PATH)
  await userEvent.click(link)
  expect(await screen.findByRole('heading', { name: 'Connected Apps' })).toBeInTheDocument()
  expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument()
})

// #1227: was "the person's name in the Account menu is not a control" (#489). The
// owner's navigation rule (16-Nov-2026) supersedes it: a record shown is a link,
// plain text only where the viewer may not open it.
test("the person's name in the Account menu links to their Person record for someone who may open it", async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  await openAccountMenu()
  const identity = screen.getByTestId('account-identity')
  expect(identity).toHaveTextContent('Administrator')
  expect(within(identity).queryByRole('button')).toBeNull()
  await waitFor(() => expect(within(identity).getByRole('link')).toHaveAttribute("href", rowHref("Person", admin.user!)))
})

test("for someone who may not open Person records, the name in the Account menu is plain text", async ({ admin, createUser }) => {
  const reader = await createUser({ email: 'menu.reader@example.com', roles: [] })
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, reader)
  await openAccountMenu()
  const identity = screen.getByTestId('account-identity')
  // Plain text, the same words, once the server has said what they can open.
  await screen.findByTestId('session-user')
  await new Promise((r) => setTimeout(r, 100))
  expect(identity.querySelector('[data-record-link]')).toHaveAttribute('data-record-link', 'text')
  expect(within(identity).queryByRole('link')).toBeNull()
})

// #1473: the Account menu lists every role the person holds, so nothing the sidebar's one line leaves
// out is lost; each is a link to its Role record for someone who may open Role, plain text otherwise.
test("the Account menu lists the person's roles, each a link to its Role record for someone who may open it", async ({ admin }) => {
  await renderApp('/featherbase/admin', admin)
  const roles = await within(await openAccountMenu()).findByTestId('account-roles')
  await waitFor(() => expect(within(roles).getByRole('link', { name: 'System Manager' })).toHaveAttribute('href', rowHref('Role', 'System Manager')))
})

test("the line under the name leaves out the roles everyone holds; the Account menu still lists them, as plain text for someone who may not open Role", async ({ admin, createUser }) => {
  for (const role of ['Menu Agent', 'Menu Everyone']) await admin.post('/api/save_row', { table: 'Role', row: { row_id: role } })
  await admin.post('/api/save_row', { table: 'System Settings', row: { everyone_roles: 'Menu Everyone' } })
  const agent = await createUser({ email: 'menu.agent@example.com', roles: ['Menu Everyone', 'Menu Agent'] })
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, agent)
  await waitFor(() => expect(screen.getByTestId('session-user-role')).toHaveTextContent(/^Menu Agent$/))
  const roles = await within(await openAccountMenu()).findByTestId('account-roles')
  expect([...roles.querySelectorAll('li')].map((li) => li.textContent)).toEqual(expect.arrayContaining(['Menu Agent', 'Menu Everyone']))
  expect(within(roles).queryByRole('link')).toBeNull()
})

test("with a job the app says, the line reads the job and its store, and the Account menu links each record it may open", async ({ admin }) => {
  const get = api.get.bind(api)
  const account = { everyone_roles: [], job: {
    role: 'Store Manager',
    role_record: { table: 'Role', id: 'System Manager', name: 'Store Manager' },
    site: { table: 'Person', id: admin.user!, name: 'Lakeside' },
  } }
  const spy = vi.spyOn(api, 'get').mockImplementation(((path: string, ...rest: unknown[]) =>
    path === '/api/whoami/account' ? Promise.resolve(account) : (get as (...a: unknown[]) => unknown)(path, ...rest)) as typeof api.get)
  try {
    await renderApp('/featherbase/admin', admin)
    // A manager reads System Manager under their name; the job is in the menu.
    await waitFor(() => expect(screen.getByTestId('session-user-role')).toHaveTextContent('System Manager'))
    const job = await within(await openAccountMenu()).findByTestId('account-job')
    await waitFor(() => expect(within(job).getByRole('link', { name: 'Store Manager' })).toHaveAttribute('href', rowHref('Role', 'System Manager')))
    expect(within(job).getByRole('link', { name: 'Lakeside' })).toHaveAttribute('href', rowHref('Person', admin.user!))
    // Opening a record from the menu closes the menu.
    await userEvent.click(within(job).getByRole('link', { name: 'Lakeside' }))
    await waitFor(() => expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument())
  } finally { spy.mockRestore() }
})

test("a job whose business role the person may not read shows the job's own words, not a link", async ({ admin, createUser }) => {
  const agent = await createUser({ email: 'menu.job@example.com', roles: [] })
  const get = api.get.bind(api)
  const spy = vi.spyOn(api, 'get').mockImplementation(((path: string, ...rest: unknown[]) =>
    path === '/api/whoami/account' ? Promise.resolve({ everyone_roles: [], job: { role: 'Team Leader' } }) : (get as (...a: unknown[]) => unknown)(path, ...rest)) as typeof api.get)
  try {
    await installDashApp(admin)
    onAddressThatOpens('dash')
    await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, agent)
    await waitFor(() => expect(screen.getByTestId('session-user-role')).toHaveTextContent(/^Team Leader$/))
    const job = await within(await openAccountMenu()).findByTestId('account-job')
    expect(job).toHaveTextContent('Team Leader')
    expect(within(job).queryByRole('link')).toBeNull()
  } finally { spy.mockRestore() }
})

// ---- 6. no loose Sign-In Methods or Log Out --------------------------------------

test.for([
  ['an address with nothing there', NO_SIDEBAR],
  ['the Admin screens', '/featherbase/admin'],
] as const)('%s has no Sign-In Methods or Log Out outside the Account menu', async ([, path], { admin }) => {
  await renderApp(path, admin)
  await settledBar()
  expect(screen.queryByText('Log Out')).toBeNull()
  expect(screen.queryByText('Sign-In Methods')).toBeNull()
})

test('the no-access page has no Log Out outside the Account menu', async ({ createUser }) => {
  const nobody = await createUser({ email: 'nobody.bar@example.com' })
  await renderApp('/featherbase/admin', nobody)
  await screen.findByTestId('no-access')
  await settledBar()
  expect(screen.queryByText('Log Out')).toBeNull()
})

test('the no-access Admin address names the platform in the bar and tab, retaining Account actions', async ({ createUser }) => {
  onAddressThatOpens('admin')
  document.title = 'Featherbase Admin'
  const nobody = await createUser({ roles: [] })
  await renderApp('/featherbase/admin', nobody)
  await screen.findByTestId('no-access')
  await settledBar()
  await waitFor(async () => expect(await barName()).toHaveTextContent(/^Featherbase$/))
  expect(document.title).toBe('Featherbase')
  const menu = await openAccountMenu()
  expect(within(menu).getByRole('menuitem', { name: 'Sign-In Methods' })).toBeInTheDocument()
  expect(within(menu).getByRole('menuitem', { name: 'Log Out' })).toBeInTheDocument()
})

// ---- 9. phone width --------------------------------------------------------------

function phoneWidth() {
  vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
    matches: q === PHONE_QUERY, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }) as MediaQueryList)
}

test('at phone width Open Admin and the theme toggle move into the Account menu, above Sign-In Methods', async ({ admin }) => {
  phoneWidth()
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(NO_SIDEBAR, admin)
  const right = within(await settledBar()).getByTestId('top-bar-right')
  expect(within(right).queryByTestId('open-admin')).toBeNull()
  expect(within(right).queryByTestId('theme-toggle')).toBeNull()
  const menu = await openAccountMenu()
  const order = [...menu.querySelectorAll('[data-testid="open-admin"], [data-testid="theme-toggle"], [data-testid="account-sign-in-methods"]')]
    .map((el) => el.getAttribute('data-testid'))
  expect(order).toEqual(['open-admin', 'theme-toggle', 'account-sign-in-methods'])
})

// Verifier, round 2 on #495: "Same as device" wrapped onto two lines in the
// phone menu; it reads "Device" there, and keeps the full accessible name.
test("at phone width the menu's device choice reads Device and is named Same as device", async ({ admin }) => {
  phoneWidth()
  await renderApp(NO_SIDEBAR, admin)
  await settledBar()
  const menu = await openAccountMenu()
  const device = within(menu).getByTestId('theme-device')
  expect(device).toHaveTextContent(/^Device$/)
  expect(within(menu).getByRole('radio', { name: 'Same as device' })).toBe(device)
})

// Codex round 1 on #495 (P2): closing the phone menu unmounts the toggle; the
// theme's save must not go with it.
test('at phone width a theme chosen in the Account menu sticks after the menu closes before the save lands', async ({ admin }) => {
  phoneWidth()
  const real = globalThis.fetch
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.includes('/api/set_theme')) await held
    return real(input, init)
  })
  await renderApp(NO_SIDEBAR, admin)
  await settledBar()
  const menu = await openAccountMenu()
  await userEvent.click(within(menu).getByTestId('theme-dark'))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument())
  release()
  await waitFor(async () => expect(((await admin.get('/api/whoami')) as { theme?: string }).theme).toBe('dark'))
  await new Promise((resolve) => setTimeout(resolve, 50))
  const reopened = await openAccountMenu()
  expect(within(reopened).getByTestId('theme-dark')).toHaveAttribute('aria-checked', 'true')
  expect(document.documentElement.dataset.theme).toBe('dark')
})

// Codex round 2 on #495 (P2): a public page makes no signed-in request, so a
// stale token left in the browser never sends it to the sign-in page.
test('a password-reset link with a stale token stored asks nothing signed in and stays put', async () => {
  const path = '/featherbase/reset-password?key=some-reset-key'
  const urls: string[] = []
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    urls.push(String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url))
    return real(input, init)
  })
  await renderApp(path, { token: 'stale-token', user: 'someone-gone' } as never)
  await waitFor(() => expect(document.body.textContent?.trim()).not.toBe(''))
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(urls.filter((u) => u.includes('/api/whoami'))).toEqual([])
  // A 401 would have cleared the stored token on its way to the sign-in page.
  expect(getToken()).toBe('stale-token')
})

// Codex round 2 on #495 (P2): the theme state belongs to one signed-in person.
// A's slow save, finishing after B has signed in, must not keep B's own
// stored theme from being applied.
test("a slow theme save from the person before does not hide the next person's theme", async ({ admin, createUser }) => {
  const b = await createUser({ email: 'theme.next@example.com' })
  await admin.post('/api/set_password', { user: b.user, password: 'theme-next-pw-1' })
  await b.post('/api/set_theme', { theme: 'light' })
  const real = globalThis.fetch
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const answer = real(input, init)
    if (url.includes('/api/set_theme')) await held // the write lands; its answer is slow
    return answer
  })
  await renderApp(NO_SIDEBAR, admin)
  await settledBar()
  await userEvent.click(screen.getByTestId('theme-dark'))
  await openAccountMenu()
  await userEvent.click(screen.getByTestId('logout'))
  const email = await waitFor(() => {
    const field = document.querySelector<HTMLInputElement>('input[name=email]')
    if (!field) throw new Error('no sign-in form yet')
    return field
  })
  await userEvent.type(email, 'theme.next@example.com')
  await userEvent.type(document.querySelector<HTMLInputElement>('input[name=password]')!, 'theme-next-pw-1')
  await userEvent.click(document.querySelector<HTMLButtonElement>('button[type=submit]')!)
  await screen.findByTestId('no-access')
  await settledBar()
  release()
  await new Promise((resolve) => setTimeout(resolve, 100))
  await waitFor(() => expect(screen.getByTestId('theme-light')).toHaveAttribute('aria-checked', 'true'))
  expect(document.documentElement.dataset.theme).toBe('light')
})

// ---- 10. states -------------------------------------------------------------------

test('while whoami loads the bar shows its name and nothing on the right', async ({ admin }) => {
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).includes('/api/whoami')
      ? new Promise<Response>(() => {})
      : real(input, init))
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(NO_SIDEBAR, admin)
  expect(await barName()).toHaveTextContent('Dash stand-in')
  expect(within(await bar()).getByTestId('top-bar-right')).toBeEmptyDOMElement()
})

// ---- 11. keyboard -------------------------------------------------------------------

test('Escape closes the Account menu and returns focus to the avatar', async ({ admin }) => {
  await renderApp(NO_SIDEBAR, admin)
  await openAccountMenu()
  screen.getByTestId('logout').focus()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument())
  expect(screen.getByTestId('session-user')).toHaveFocus()
})

test("Tab from the Admin command bar reaches its recents instead of closing them", async ({ admin }) => {
  recordAction('Administrator', { kind: 'list', key: 'list:Person?', label: 'Person', path: '/featherbase/admin/table/person' })
  await renderApp('/featherbase/admin', admin)
  const input = await screen.findByRole('textbox', { name: 'Search or type a command' })
  await userEvent.click(input)
  await screen.findByTestId('awesomebar-recents')
  await userEvent.tab()
  expect(document.activeElement).toHaveAttribute('data-testid', 'awesomebar-recent')
})

test('Enter on the avatar opens the Account menu', async ({ admin }) => {
  await renderApp(NO_SIDEBAR, admin)
  ;(await screen.findByTestId('session-user')).focus()
  await userEvent.keyboard('{Enter}')
  expect(await screen.findByTestId('account-menu')).toBeInTheDocument()
})

test('Space on the avatar opens the Account menu', async ({ admin }) => {
  await renderApp(NO_SIDEBAR, admin)
  ;(await screen.findByTestId('session-user')).focus()
  await userEvent.keyboard(' ')
  expect(await screen.findByTestId('account-menu')).toBeInTheDocument()
})

test('signed out, the sign-in page has no bar', async () => {
  await renderApp('/featherbase/login', { user: null, token: null } as never)
  expect(await screen.findByTestId('login-form', {}, { timeout: 8000 })).toBeInTheDocument()
  expect(screen.queryByTestId('top-bar')).not.toBeInTheDocument()
})

test('the Admin bar stays named and its Account menu usable when the brand endpoint fails', async ({ admin }) => {
  // The outage is the server's answer for this one public endpoint; every
  // other request reaches the in-process server.
  const bridge = globalThis.fetch
  let failures = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input) === '/api/brand') {
      failures++
      return new Response('Brand temporarily unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })
    }
    return bridge(input, init)
  })
  await renderApp('/featherbase/admin', admin)
  expect(await screen.findByTestId('admin-sidebar', {}, { timeout: 8000 })).toBeInTheDocument()
  await waitFor(() => expect(failures).toBeGreaterThan(0))
  // A picker when apps are installed: what the person sees is the selected option.
  await waitFor(async () => {
    const name = await barName()
    expect(name.textContent).toBe('Featherbase')
  })
  expect(within(await openAccountMenu()).getByTestId('logout')).toBeInTheDocument()
})

test("Tab walks the bar on an app's address: Open Admin, the three theme choices, then the Account menu", async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(NO_SIDEBAR, admin)
  await within(await settledBar()).findByTestId('open-admin')
  ;(await nameElement()).focus()
  const reached: string[] = []
  for (let i = 0; i < 5; i++) {
    await userEvent.tab()
    reached.push(document.activeElement?.getAttribute('data-testid') ?? '')
  }
  expect(reached).toEqual(['open-admin', 'theme-light', 'theme-dark', 'theme-device', 'session-user'])

  // Space opens the Account menu; after a Tab into it, Escape closes it and
  // focus returns to the avatar.
  await userEvent.keyboard(' ')
  expect(await screen.findByTestId('account-menu')).toBeInTheDocument()
  await userEvent.tab()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument())
  expect(screen.getByTestId('session-user')).toHaveFocus()
})

test('at phone width the account page on the Admin address has no Open Admin in the Account menu', async ({ admin }) => {
  phoneWidth()
  onAddressThatOpens('admin')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await settledName('Featherbase')
  expect(within(await openAccountMenu()).queryByTestId('open-admin')).not.toBeInTheDocument()
})

// ---- #1227: the switcher on the account pages ----------------------------------
// The account pages wear the same bar as every app page: the "<App> ▾"
// switcher, not a plain name.

const barScope = async () => within(await settledBar())

test("on an app's address the account pages show the app switcher, on that app", async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  for (const page of [ACCOUNT_SIGN_IN_METHODS_PATH, `/featherbase/account/access/${admin.user}`]) {
    await renderApp(page, admin)
    await waitFor(async () => expect(await currentApp(await barScope())).toBe('Dash stand-in'))
    // Featherbase is one of the choices for someone who can use it.
    await waitFor(async () => expect(await appChoices(await barScope())).toContain('Featherbase'))
    cleanup()
  }
})

test('on the Admin address a person who cannot use Admin sees the switcher on the app they belong to', async ({ admin, createUser }) => {
  await installDashApp(admin)
  onAddressThatOpens('admin')
  const reader = await createUser({ email: 'viewer.switcher@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, reader)
  await waitFor(async () => expect(await currentApp(await barScope())).toBe('Dash stand-in'))
  expect(await appChoices(await barScope())).not.toContain('Featherbase')
})

test('someone who belongs to no app sees the switcher on the neutral Featherbase', async ({ createUser }) => {
  onAddressThatOpens('admin')
  const nobody = await createUser({ email: 'nobody.switcher@example.com' })
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, nobody)
  await waitFor(async () => expect(await currentApp(await barScope())).toBe('Featherbase'))
  expect(within(await settledBar()).getByTestId('top-bar-home')).toHaveAttribute('href', '/')
})

// #1235 item 7 (UI standard §4): the account pages have the shared sidebar, with
// its Account group; since #1248 its collapse control is its own, as on every page.
test('the account pages have the shared sidebar, with its own collapse control', async ({ admin }) => {
  await installDashApp(admin)
  onAddressThatOpens('dash')
  await renderApp(ACCOUNT_SIGN_IN_METHODS_PATH, admin)
  await settledBar()
  // #1248: the sidebar's own footer carries its collapse control; #1253: no top bar.
  expect(within(screen.getByTestId('account-sidebar')).getByTestId('sidebar-collapse')).toBeInTheDocument()
  expect(screen.queryByTestId('top-bar')).not.toBeInTheDocument()
  expect(screen.getByTestId('sidebar-group-account')).toBeInTheDocument()
})
