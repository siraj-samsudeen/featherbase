// #1469: Act as in the shared top bar, against the real server. One button: "Act as" for someone
// who may act, "View as" for someone who may only view; the same picker and the same bar, which
// says which it is. While acting the bar counts the session's changes, lists them, and at Exit
// asks whether to keep or undo them.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, vi } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { WORK, actAsWorld, exit, removeActAsApps, start } from 'server/test/act-as-app'
import { sql } from 'server/src/db'
import { test, expect } from './pg-test'
import { setSession } from '../src/lib/api'
import { setViewedPerson } from '../src/lib/viewing-as'
import { ACTING_AS_ATTRIBUTE, VIEWING_AS_ATTRIBUTE, ViewAsBanner, ViewAsButton } from '../src/components/ViewAs'
import { mountBar } from '../src/bar/mount'

const WAIT = { timeout: 10_000 }
let reload: ReturnType<typeof vi.fn>
beforeEach(() => {
  reload = vi.fn()
  vi.stubGlobal('location', { ...window.location, pathname: '/featherbase/admin', reload })
})
afterEach(async () => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  for (const attribute of [ACTING_AS_ATTRIBUTE, VIEWING_AS_ATTRIBUTE]) document.documentElement.removeAttribute(attribute)
  await removeActAsApps()
})

/** The bar's two pieces, signed in as `client`; `as` is whom this browser already shows. */
function showBar(client: TestClient, name: string, as?: { user: string | null | undefined; name: string }) {
  setSession(client.token!, { row_id: client.user!, email: null, full_name: name })
  if (as) setViewedPerson({ row_id: as.user!, full_name: as.name })
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queries}><ViewAsBanner /><ViewAsButton compact={false} /></QueryClientProvider>)
}
const save = (client: TestClient, row: Record<string, unknown>) => client.post<{ row_id: string; updated_at: string }>('/api/save_row', { table: WORK, row })

test('the one button says Act as for someone who may act, View as for someone who may only view, and its picker follows', async ({ admin, createUser }) => {
  const { priya, ravi, meena } = await actAsWorld(admin, createUser)
  const acts = showBar(priya, 'Priya Tester')
  const button = await screen.findByTestId('view-as-button', {}, WAIT)
  expect(button).toHaveTextContent('Act as')
  expect(button).toHaveAttribute('title', 'Act as someone (Ctrl+Shift+K)')
  await userEvent.click(button)
  expect(screen.getByRole('dialog', { name: 'Act as' })).toBeInTheDocument()
  expect(screen.getByLabelText('Find a person to act as')).toBeInTheDocument()
  expect(screen.getByTestId('view-as-terms')).toHaveTextContent('What you change is saved as theirs, and marked with your name. Ends after 60 minutes.')
  expect(screen.getByTestId('view-as-picker')).toHaveTextContent('You haven’t acted as anyone yet.')
  // Picking someone starts acting as them; the page reloads to show what they see.
  await userEvent.type(screen.getByTestId('view-as-search'), 'Meena')
  const found = await screen.findByTestId('view-as-person', {}, WAIT)
  expect(within(found).getByTestId('view-as-pick')).toHaveTextContent('Act as')
  await userEvent.click(within(found).getByRole('button', { name: 'Act as Meena Leader' }))
  await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
  expect(await sql`select person, acting from view_as_session`).toEqual([{ person: meena.user, acting: true }])
  // The window (Ctrl+Shift+K) is named the same.
  fireEvent.keyDown(document, { key: 'K', ctrlKey: true, shiftKey: true })
  expect(await screen.findByRole('heading', { name: 'Act as someone' })).toBeInTheDocument()
  acts.unmount()

  window.localStorage.clear()
  showBar(ravi, 'Ravi Viewer')
  const viewer = await screen.findByTestId('view-as-button', {}, WAIT)
  expect(viewer).toHaveTextContent('View as')
  await userEvent.click(viewer)
  expect(screen.getByTestId('view-as-terms')).toHaveTextContent('For looking only: you see what they see.')
  expect(screen.getByTestId('view-as-picker')).toHaveTextContent('You haven’t viewed as anyone yet.')
})

test('while viewing the bar reads as before: for viewing only, and the page is marked for apps to hide changes', async ({ admin, createUser }) => {
  const { ravi, meena } = await actAsWorld(admin, createUser)
  await start(ravi, meena.user)
  showBar(ravi, 'Ravi Viewer', { user: meena.user, name: 'Meena Leader' })
  const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
  expect(banner).toHaveTextContent('Viewing as Meena Leader')
  expect(banner).toHaveTextContent('For viewing only')
  expect(within(banner).getByTestId('view-as-switch')).toHaveTextContent(/^Switch$/)
  expect(within(banner).queryByTestId('acting-changes')).toBeNull()
  expect(document.documentElement.hasAttribute(VIEWING_AS_ATTRIBUTE)).toBe(true)
  expect(document.documentElement.hasAttribute(ACTING_AS_ATTRIBUTE)).toBe(false)
  // Exit asks nothing: nothing was changed.
  await userEvent.click(within(banner).getByTestId('view-as-exit'))
  await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
  expect(screen.queryByTestId('exit-act-as')).toBeNull()
})

test('while acting the bar says whose changes these are, counts them, lists them as links, and Switch person moves on in the same session', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  const third = await createUser({ email: 'third@example.test', fullName: 'Third Person', roles: ['All'] })
  const own = await save(meena, { row_id: 'meena-1', title: 'Count the shelf' })
  await start(priya, meena.user)
  await save(priya, { row_id: 'meena-1', title: 'Count the shelf twice', updated_at: own.updated_at })
  showBar(priya, 'Priya Tester', { user: meena.user, name: 'Meena Leader' })
  const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
  expect(banner).toHaveTextContent('Acting as Meena Leader')
  expect(within(banner).getByTestId('acting-terms')).toHaveTextContent('What you change is saved as theirs · you are Priya Tester')
  expect(banner).not.toHaveTextContent('For viewing only')
  expect(document.documentElement.hasAttribute(ACTING_AS_ATTRIBUTE)).toBe(true)
  expect(document.documentElement.hasAttribute(VIEWING_AS_ATTRIBUTE)).toBe(false)
  // While acting, the banner's Switch person and Exit take the button's place.
  expect(screen.queryByTestId('view-as-button')).toBeNull()

  const count = within(banner).getByTestId('acting-changes')
  expect(count).toHaveTextContent('1 change')
  await userEvent.click(count)
  const panel = await screen.findByTestId('acting-changes-panel', {}, WAIT)
  const change = await within(panel).findByTestId('act-change', {}, WAIT)
  expect(within(within(panel).getByTestId('act-session')).getByRole('heading')).toHaveTextContent('1 change by Priya Tester, acting as Meena Leader')
  expect(change).toHaveTextContent('changed as Meena Leader')
  await waitFor(() => expect(change).toHaveTextContent('title: Count the shelf → Count the shelf twice'), WAIT)
  // The row is a link that opens it (as the person acted as, who may).
  expect(within(change).getByRole('link', { name: 'meena-1' })).toHaveAttribute('href', expect.stringContaining('/row/meena-1'))
  expect(within(panel).getByTestId('act-undo-limits')).toHaveTextContent('It cannot take back notifications and emails already sent')
  await userEvent.click(count)
  expect(screen.queryByTestId('acting-changes-panel')).toBeNull()

  const move = within(banner).getByTestId('view-as-switch')
  expect(move).toHaveTextContent('Switch person')
  await userEvent.click(move)
  await userEvent.type(within(screen.getByTestId('view-as-switch-panel')).getByTestId('view-as-search'), 'Third')
  await userEvent.click(await screen.findByRole('button', { name: 'Act as Third Person' }, WAIT))
  await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
  expect(await sql`select person, acting from view_as_session`).toEqual([{ person: third.user, acting: true }])
  expect(await sql`select count(*)::int as n from act_as_session`).toEqual([{ n: 1 }])
})

test('Exit with changes asks: Show them, Undo all or Keep them, and says what Undo cannot take back', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  const own = await save(meena, { row_id: 'meena-1', title: 'Count the shelf' })
  await start(priya, meena.user)
  await save(priya, { row_id: 'meena-1', title: 'Count the shelf twice', updated_at: own.updated_at })
  await save(priya, { row_id: 'made', title: 'Made while acting' })
  showBar(priya, 'Priya Tester', { user: meena.user, name: 'Meena Leader' })
  const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
  await waitFor(() => expect(within(banner).getByTestId('acting-changes')).toHaveTextContent('2 changes'), WAIT)
  await userEvent.click(within(banner).getByTestId('view-as-exit'))
  const dialog = await screen.findByTestId('exit-act-as', {}, WAIT)
  await waitFor(() => expect(within(dialog).getByRole('heading')).toHaveTextContent('You made 2 changes as Meena Leader'), WAIT)
  expect(within(dialog).getByTestId('exit-act-as-limits')).toHaveTextContent('Undo puts each row back as it was before the session, and retires each row the session made. It cannot take back notifications and emails already sent, or anything that left Featherbase. A row someone changed since is left as it is.')
  expect(reload).not.toHaveBeenCalled()
  // Escape or a click outside goes back to the session.
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(screen.queryByTestId('exit-act-as')).toBeNull()

  await userEvent.click(within(banner).getByTestId('view-as-exit'))
  await userEvent.click(await screen.findByTestId('exit-show', {}, WAIT))
  expect(await screen.findAllByTestId('act-change', {}, WAIT)).toHaveLength(2)
  // Undo from the list: the changed row goes back, the made one is retired; the dialog then offers only Exit.
  await userEvent.click(screen.getByTestId('act-undo'))
  expect(await screen.findByTestId('act-undo-result', {}, WAIT)).toHaveTextContent('1 retired · 1 put back.')
  expect(await sql`select row_id, title from actionproof.work where retired_at is null`).toEqual([{ row_id: 'meena-1', title: 'Count the shelf' }])
  await waitFor(() => expect(screen.getAllByTestId('act-change-undone')).toHaveLength(2), WAIT)
  expect(screen.getByTestId('act-session-undone')).toHaveTextContent('Undone by Priya Tester')
  expect(screen.queryByTestId('act-undo')).toBeNull()
  const leave = screen.getByTestId('exit-keep')
  await waitFor(() => expect(leave).toHaveTextContent('Exit'), WAIT)
  await userEvent.click(leave)
  await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
  expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
})

test('Undo all at Exit undoes at once and shows what it left alone; Keep them just exits', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  const own = await save(meena, { row_id: 'meena-1', title: 'Count the shelf' })
  const other = await save(meena, { row_id: 'meena-2', title: 'Second' })
  await start(priya, meena.user)
  const changed = await save(priya, { row_id: 'meena-1', title: 'Count the shelf twice', updated_at: own.updated_at })
  await save(priya, { row_id: 'meena-2', title: 'Second, by the tester', updated_at: other.updated_at })
  // Meena changes one of them herself, outside the session.
  await save(meena, { row_id: 'meena-1', title: 'Hers again', updated_at: changed.updated_at })
  showBar(priya, 'Priya Tester', { user: meena.user, name: 'Meena Leader' })
  const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
  await userEvent.click(within(banner).getByTestId('view-as-exit'))
  await userEvent.click(await screen.findByTestId('exit-undo', {}, WAIT))
  expect(await screen.findByTestId('act-undo-result', {}, WAIT)).toHaveTextContent('0 retired · 1 put back. 1 was left as it is, shown below with the reason.')
  expect(await screen.findByTestId('act-change-skipped', {}, WAIT)).toHaveTextContent('Not undone. It was changed again since, outside this session.')
  expect(await sql`select row_id, title from actionproof.work order by row_id`).toEqual([{ row_id: 'meena-1', title: 'Hers again' }, { row_id: 'meena-2', title: 'Second' }])
  expect(reload).not.toHaveBeenCalled()
  await userEvent.click(screen.getByTestId('exit-keep'))
  await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
})

test('Keep them exits and leaves the changes', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  await start(priya, meena.user)
  await save(priya, { row_id: 'made', title: 'Made while acting' })
  showBar(priya, 'Priya Tester', { user: meena.user, name: 'Meena Leader' })
  const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
  await userEvent.click(within(banner).getByTestId('view-as-exit'))
  const keep = await screen.findByTestId('exit-keep', {}, WAIT)
  expect(keep).toHaveTextContent('Keep them')
  // A click on the dialog itself does not close it; one outside does.
  await userEvent.click(screen.getByTestId('exit-act-as'))
  expect(screen.getByTestId('exit-act-as')).toBeInTheDocument()
  await userEvent.click(keep)
  await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
  expect(await sql`select row_id from actionproof.work`).toEqual([{ row_id: 'made' }])
  expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
})

// On an app's own page (Forecasting on staging, 01-Dec-2026) the bar is drawn in a shadow root that
// holds the platform's styles. Exit's question used to open on the app's <body>, outside that root:
// unstyled, under the app's page, so Exit looked dead. It opens in the bar's own root, over the page.
test("on an app's page, Exit's question opens in the bar's own root, over the app's page, and Keep them exits", async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  await start(priya, meena.user)
  await save(priya, { row_id: 'made', title: 'Made while acting' })
  setSession(priya.token!, { row_id: priya.user!, email: null, full_name: 'Priya Tester' })
  setViewedPerson({ row_id: meena.user!, full_name: 'Meena Leader' })
  const host = document.createElement('featherbase-bar')
  host.dataset.app = 'actionproof'
  host.dataset.title = 'Action proof'
  document.body.prepend(host)
  // jsdom has no top layer: stand in for the browser's, and see what is lifted into it.
  const lifted: Element[] = []
  HTMLElement.prototype.showPopover = function (this: HTMLElement) { lifted.push(this) }
  HTMLElement.prototype.hidePopover = function () {}
  const { unmount } = mountBar(host)
  try {
    const bar = within(host.shadowRoot!.querySelector<HTMLElement>('[data-testid="bar-theme-root"]')!)
    const banner = await bar.findByTestId('view-as-banner', {}, WAIT)
    await waitFor(() => expect(within(banner).getByTestId('acting-changes')).toHaveTextContent('1 change'), WAIT)
    await userEvent.click(within(banner).getByTestId('view-as-exit'))
    const dialog = await bar.findByTestId('exit-act-as', {}, WAIT)
    // Nothing of it lands on the app's own page, where the platform's styles do not reach.
    expect(document.body.querySelector('[data-testid="exit-act-as"]')).toBeNull()
    // Lifted into the browser's top layer, over everything on the app's page.
    const cover = dialog.closest('[data-testid="exit-act-as-overlay"]')
    expect(cover).toHaveAttribute('popover', 'manual')
    expect(lifted).toContain(cover)
    await waitFor(() => expect(dialog).toHaveTextContent('You made 1 change as Meena Leader'), WAIT)
    await userEvent.click(within(dialog).getByTestId('exit-keep'))
    await waitFor(() => expect(reload).toHaveBeenCalled(), WAIT)
    expect(await sql`select count(*)::int as n from view_as_session`).toEqual([{ n: 0 }])
  } finally {
    act(() => unmount())
    host.remove()
    delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
    delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
  }
})

// #1508: a change made before an Exit is in an earlier session; the bar's panel still finds it, and undoes it.
test('the changes panel lists the tester\'s earlier sessions today, each with its changes and its own Undo', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  await start(priya, meena.user)
  await save(priya, { row_id: 'earlier', title: 'Made in the first session' })
  await exit(priya)
  await start(priya, meena.user)
  showBar(priya, 'Priya Tester', { user: meena.user, name: 'Meena Leader' })
  const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
  await userEvent.click(within(banner).getByTestId('acting-changes'))
  const panel = await screen.findByTestId('acting-changes-panel', {}, WAIT)
  const earlier = await within(panel).findByTestId('earlier-act-sessions', {}, WAIT)
  expect(within(earlier).getByRole('heading')).toHaveTextContent('Your earlier sessions today')
  const session = await within(earlier).findByTestId('earlier-act-session', {}, WAIT)
  expect(session).toHaveTextContent('1 change as Meena Leader')
  await userEvent.click(within(session).getByRole('button', { expanded: false }))
  const change = await within(session).findByTestId('act-change', {}, WAIT)
  expect(within(change).getByRole('link', { name: 'earlier' })).toBeInTheDocument()
  await userEvent.click(within(session).getByTestId('act-undo'))
  expect(await within(session).findByTestId('act-undo-result', {}, WAIT)).toHaveTextContent('1 retired · 0 put back.')
  expect(await sql`select retired_at is not null as retired from actionproof.work where row_id = 'earlier'`).toEqual([{ retired: true }])
  // Every session, not just today's, is one click away.
  await userEvent.click(within(earlier).getByTestId('all-act-sessions'))
  await waitFor(() => expect(within(panel).getByTestId('earlier-act-sessions')).toHaveTextContent('All your Act as sessions'), WAIT)
})
