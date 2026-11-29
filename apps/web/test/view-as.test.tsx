// #1222: View as in the shared top bar — the button (C), the Ctrl+Shift+K window (B), the picker,
// the banner, and the reloads that keep one page from mixing two people.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ViewAsPerson, ViewAsState } from '../src/components/ViewAs'

class FakeApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
let state: ViewAsState | Error = { may: false }
let found: ViewAsPerson[] = []
let signedIn = true
let may = false
let rows: { reads: number | null; total: number | null; why: boolean } | Error = { reads: null, total: null, why: false }
let check: unknown = new Error('no check')
const post = vi.fn(async (_path: string, _body?: unknown): Promise<unknown> => ({}))
vi.mock('../src/lib/api', () => ({
  ApiError: FakeApiError,
  getSessionUser: () => (signedIn ? { row_id: 'tester', email: 't@example.test' } : null),
  api: {
    get: vi.fn(async (path: string) => {
      if (path === '/api/view_as') { if (state instanceof Error) throw state; return state }
      if (path.startsWith('/api/view_as/may')) return { may }
      if (path.startsWith('/api/view_as/rows')) { if (rows instanceof Error) throw rows; return rows }
      if (path.startsWith('/api/view_as/check')) { if (check instanceof Error) throw check; return check }
      return found
    }),
    post: (path: string, body?: unknown) => post(path, body),
  },
}))

const { ViewAsBanner, ViewAsButton, ViewAsPicker, ViewAsThisPerson, identityLine, startViewingAs, VIEWING_AS_ATTRIBUTE } = await import('../src/components/ViewAs')
const { ViewAsRows } = await import('../src/components/ViewAsRows')
const { setViewedPerson, viewedPerson } = await import('../src/lib/viewing-as')
const viewingMarker = (row_id = 'P-1', full_name = 'Asha Leader') => setViewedPerson({ row_id, full_name })

const asha: ViewAsPerson = { person: 'P-1', name: 'Asha Leader', code: '2001', jobs: ['Team Leader · Lakeside'] }
const mohan: ViewAsPerson = { person: 'P-2', name: 'Mohan Manager', code: '3013', jobs: ['Store Manager · Lakeside', 'Team Leader · Lakeside'] }
const viewingAsha = (extra: Partial<ViewAsState> = {}): ViewAsState =>
  ({ may: true, viewing: { ...asha, expires_at: new Date(Date.now() + 3_600_000).toISOString() }, recent: [asha, mohan], frequent: [asha], ...extra })

let reload: ReturnType<typeof vi.fn>
let assign: ReturnType<typeof vi.fn>
beforeEach(() => {
  reload = vi.fn()
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, pathname: '/admin', search: '', hash: '', reload, assign })
  state = { may: false }
  found = []
  signedIn = true
  may = false
  rows = { reads: null, total: null, why: false }
  check = new Error('no check')
  window.sessionStorage.clear()
  post.mockReset().mockResolvedValue({})
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-featherbase-viewing-as')
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

function show(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('identityLine', () => {
  test('code, first job and how many more', () => {
    expect(identityLine(mohan)).toBe('3013 · Store Manager · Lakeside · +1 more')
    expect(identityLine(asha)).toBe('2001 · Team Leader · Lakeside')
  })
  test('someone with no staff record', () => {
    expect(identityLine({ person: 'P-9', name: 'Guest' })).toBe('Not on the staff list')
  })
})

describe('the View as button and window', () => {
  test('nobody signed in, or someone who may not view as anyone, sees nothing', async () => {
    signedIn = false
    const first = show(<ViewAsButton compact={false} />)
    expect(first.container.innerHTML).toBe('')
    first.unmount()
    signedIn = true
    show(<ViewAsButton compact={false} />)
    await waitFor(() => expect(screen.queryByTestId('view-as-button')).toBeNull())
    fireEvent.keyDown(document, { key: 'K', ctrlKey: true, shiftKey: true })
    expect(screen.queryByTestId('view-as-palette')).toBeNull()
  })

  test('the button opens the picker under it, and Escape or a click outside closes it', async () => {
    state = { may: true, recent: [asha], frequent: [] }
    show(<ViewAsButton compact={false} />)
    await userEvent.click(await screen.findByTestId('view-as-button'))
    expect(screen.getByTestId('view-as-dropdown')).toBeTruthy()
    expect(screen.getByTestId('view-as-recent').textContent).toContain('Asha Leader')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('view-as-dropdown')).toBeNull()
    await userEvent.click(screen.getByTestId('view-as-button'))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByTestId('view-as-dropdown')).toBeNull()
    await userEvent.click(screen.getByTestId('view-as-button'))
    await userEvent.click(screen.getByTestId('view-as-button'))
    expect(screen.queryByTestId('view-as-dropdown')).toBeNull()
  })

  test('compact shows the icon only', async () => {
    state = { may: true }
    show(<ViewAsButton compact />)
    expect((await screen.findByTestId('view-as-button')).textContent).toBe('')
  })

  test('Ctrl+Shift+K opens the picker as a window; other keys do not', async () => {
    state = { may: true }
    show(<ViewAsButton compact={false} />)
    await screen.findByTestId('view-as-button')
    fireEvent.keyDown(document, { key: 'k', shiftKey: true })
    expect(screen.queryByTestId('view-as-palette')).toBeNull()
    fireEvent.keyDown(document, { key: 'K', metaKey: true, shiftKey: true })
    expect(screen.getByTestId('view-as-palette')).toBeTruthy()
    fireEvent.mouseDown(screen.getByTestId('view-as-palette'))
    expect(screen.queryByTestId('view-as-palette')).toBeNull()
  })

  test('from the sidebar, the shortcut’s window opens over the whole page, not inside the sidebar', async () => {
    state = { may: true }
    show(<aside data-testid="sidebar" style={{ transform: 'translateX(0)', width: 280 }}><ViewAsButton compact place="sidebar" /></aside>)
    await screen.findByTestId('view-as-button')
    fireEvent.keyDown(document, { key: 'K', ctrlKey: true, shiftKey: true })
    const palette = screen.getByTestId('view-as-palette')
    expect(screen.getByTestId('sidebar').contains(palette)).toBe(false)
    expect(palette.parentElement).toBe(document.body)
  })

  test('while viewing, the banner takes the button’s place; the shortcut still opens the picker', async () => {
    viewingMarker()
    state = viewingAsha()
    show(<ViewAsButton compact={false} />)
    await waitFor(() => {
      fireEvent.keyDown(document, { key: 'K', ctrlKey: true, shiftKey: true })
      expect(screen.getByTestId('view-as-palette')).toBeTruthy()
    })
    expect(screen.queryByTestId('view-as-button')).toBeNull()
  })
})

describe('the picker', () => {
  test('nobody yet: it says how to search; the footer names the time limit', () => {
    show(<ViewAsPicker state={{ may: true }} />)
    expect(screen.getByTestId('view-as-picker').textContent).toContain('You haven’t viewed as anyone yet')
    expect(screen.getByTestId('view-as-picker').textContent).toContain('Ends after 60 minutes')
  })

  test('the person being viewed is left out of Recent and Frequently used', () => {
    show(<ViewAsPicker state={{ ...viewingAsha(), minutes: 30, person_link: true }} />)
    expect(screen.queryByTestId('view-as-frequent')).toBeNull()
    expect(screen.getByTestId('view-as-recent').textContent).not.toContain('Asha')
    // In a picker the row's action wins (hotfix 70c2bec8f): a name views as that person, it never opens their record.
    expect(screen.getByTestId('view-as-recent').querySelector('a')).toBeNull()
    expect(screen.getByTestId('view-as-picker').textContent).toContain('Ends after 30 minutes')
  })

  test('a search finds people; picking one starts View as, pauses history, tells other tabs and reloads', async () => {
    found = [mohan]
    show(<ViewAsPicker state={{ may: true }} />)
    await userEvent.type(screen.getByTestId('view-as-search'), 'mo')
    expect((await screen.findByTestId('view-as-results')).textContent).toContain('Mohan Manager')
    await userEvent.type(screen.getByTestId('view-as-search'), '{Enter}')
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(post).toHaveBeenCalledWith('/api/view_as/start', { person: 'P-2' })
    expect(viewedPerson()).toEqual({ row_id: 'P-2', full_name: 'Mohan Manager' })
    expect(window.localStorage.getItem('featherbase.view-as.changed')).toBeTruthy()
  })

  // Production, 20-Nov-2026: on Dash a click on a name opened the person's Admin record instead of viewing as them.
  test('clicking a person\'s name views as them, and opens no record', async () => {
    show(<ViewAsPicker state={{ may: true, recent: [mohan], frequent: [], person_link: true }} />)
    const name = within(screen.getByTestId('view-as-recent')).getByTestId('view-as-pick-name')
    expect(name.tagName).toBe('BUTTON')
    expect(name.closest('a')).toBeNull()
    await userEvent.click(within(name).getByText('Mohan Manager'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(post).toHaveBeenCalledWith('/api/view_as/start', { person: 'P-2' })
  })

  test('Enter with nothing found does nothing, and says no one was found', async () => {
    show(<ViewAsPicker state={{ may: true }} />)
    await userEvent.type(screen.getByTestId('view-as-search'), 'zz')
    await screen.findByTestId('view-as-none')
    await userEvent.type(screen.getByTestId('view-as-search'), '{Enter}')
    expect(post).not.toHaveBeenCalled()
  })

  test('a refusal shows the server’s words; anything else a plain message', async () => {
    state = { may: true, recent: [asha] }
    post.mockRejectedValueOnce(new FakeApiError('You can’t view as this person.', 403))
    show(<ViewAsPicker state={{ may: true, recent: [asha] }} />)
    await userEvent.click(screen.getByTestId('view-as-pick'))
    expect((await screen.findByTestId('view-as-error')).textContent).toBe('You can’t view as this person.')
    post.mockRejectedValueOnce(new Error('network'))
    await userEvent.click(screen.getByTestId('view-as-pick'))
    await waitFor(() => expect(screen.getByTestId('view-as-error').textContent).toBe('Could not change the view. Try again.'))
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('the banner', () => {
  test('not viewing: no banner, and the page is not marked', async () => {
    state = { may: true }
    document.documentElement.setAttribute(VIEWING_AS_ATTRIBUTE, '')
    show(<ViewAsBanner />)
    await waitFor(() => expect(document.documentElement.hasAttribute(VIEWING_AS_ATTRIBUTE)).toBe(false))
    expect(screen.queryByTestId('view-as-banner')).toBeNull()
  })

  // #1466 (screen A4): the bar now says read-only, who is really signed in and when it ends; "For viewing only" and
  // "Switch" were its words before.
  test('viewing: who, their line, read-only, who is signed in and when it ends; the page is marked; Switch person opens the picker', async () => {
    viewingMarker()
    const ends = new Date(Date.now() + 3_600_000)
    state = viewingAsha({ tester: { person: 'tester', name: 'Priya Tester' }, person_link: true, viewing: { ...asha, expires_at: ends.toISOString() } })
    show(<ViewAsBanner />)
    const banner = await screen.findByTestId('view-as-banner')
    expect(banner.textContent).toContain('Viewing as Asha Leader · 2001 · Team Leader · Lakeside')
    const clock = ends.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    expect(screen.getByTestId('view-as-terms').textContent).toBe(`Read-only · you are Priya Tester · ends ${clock}`)
    // both people are records: links, since a person's record opens for whoever the page reads as
    expect(banner.querySelector('a[data-record-link="link"][data-table="Person"][data-row="P-1"]')?.textContent).toBe('Asha Leader')
    expect(banner.querySelector('a[data-record-link="link"][data-table="Person"][data-row="tester"]')?.textContent).toBe('Priya Tester')
    expect(within(banner).getByRole('button', { name: 'Switch person' })).toBeTruthy()
    expect(within(banner).getByRole('button', { name: 'Exit' })).toBeTruthy()
    expect(document.documentElement.hasAttribute(VIEWING_AS_ATTRIBUTE)).toBe(true)
    await userEvent.click(screen.getByTestId('view-as-switch'))
    expect(screen.getByTestId('view-as-switch-panel')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('view-as-switch-panel')).toBeNull()
    expect(reload).not.toHaveBeenCalled()
  })

  test('a person\'s record that does not open for the viewer is plain text; an older server that names no tester is said without one', async () => {
    viewingMarker()
    state = viewingAsha()
    show(<ViewAsBanner />)
    const banner = await screen.findByTestId('view-as-banner')
    expect(banner.querySelector('a[data-record-link="link"]')).toBeNull()
    expect(banner.querySelector('[data-record-link="text"][data-table="Person"][data-row="P-1"]')?.textContent).toBe('Asha Leader')
    expect(screen.getByTestId('view-as-terms').textContent).toMatch(/^Read-only · ends \d{2}:\d{2}$/)
  })

  test('a person with no staff line shows the fallback words', async () => {
    viewingMarker('P-9', 'Guest')
    state = { may: true, viewing: { person: 'P-9', name: 'Guest', expires_at: new Date(Date.now() + 60_000).toISOString() } }
    show(<ViewAsBanner />)
    expect((await screen.findByTestId('view-as-banner')).textContent).toContain('Not on the staff list')
  })

  test('Exit ends View as, resumes history and reloads; a failure is shown', async () => {
    viewingMarker()
    state = viewingAsha()
    show(<ViewAsBanner />)
    post.mockRejectedValueOnce(new FakeApiError('Try again later.', 500))
    await userEvent.click(await screen.findByTestId('view-as-exit'))
    expect((await screen.findByRole('alert')).textContent).toBe('Try again later.')
    await userEvent.click(screen.getByTestId('view-as-exit'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(post).toHaveBeenLastCalledWith('/api/view_as/exit', {})
    expect(viewedPerson()).toBeNull()
  })

  test('when its time is up the page reloads', async () => {
    viewingMarker()
    state = viewingAsha({ viewing: { ...asha, expires_at: new Date(Date.now() - 5_000).toISOString() } })
    show(<ViewAsBanner />)
    await screen.findByTestId('view-as-banner')
    await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 2000 })
  })
})

describe('#1466 starting from a page about a person, and coming back', () => {
  test('starting goes to the person\'s home and remembers the page; Exit comes back to it; a private window just reloads', async () => {
    vi.stubGlobal('location', { ...window.location, pathname: '/featherbase/admin/access/check', search: '?person=P-1&table=Visits', hash: '', reload, assign })
    const failed = vi.fn()
    await startViewingAs(asha, failed)
    expect(post).toHaveBeenLastCalledWith('/api/view_as/start', { person: 'P-1' })
    expect(assign).toHaveBeenLastCalledWith('/')
    expect(viewedPerson()).toMatchObject({ row_id: 'P-1' })
    expect(window.sessionStorage.getItem('featherbase.view-as.from')).toBe('/featherbase/admin/access/check?person=P-1&table=Visits')
    // elsewhere now, viewing; a switch keeps the first place
    vi.stubGlobal('location', { ...window.location, pathname: '/featherbase/admin/table/visits', search: '', hash: '', reload, assign })
    state = viewingAsha()
    show(<ViewAsBanner />)
    await userEvent.click(await screen.findByTestId('view-as-switch'))
    await userEvent.click((await screen.findAllByTestId('view-as-pick'))[0]!)
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/api/view_as/start', { person: 'P-2' }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(window.sessionStorage.getItem('featherbase.view-as.from')).toBe('/featherbase/admin/access/check?person=P-1&table=Visits')
    await userEvent.click(screen.getByTestId('view-as-exit'))
    await waitFor(() => expect(assign).toHaveBeenLastCalledWith('/featherbase/admin/access/check?person=P-1&table=Visits'))
    expect(window.sessionStorage.getItem('featherbase.view-as.from')).toBeNull()
    expect(viewedPerson()).toBeNull()
    expect(failed).not.toHaveBeenCalled()
  })

  test('Exit on the very page the view started from reloads it', async () => {
    window.sessionStorage.setItem('featherbase.view-as.from', '/admin')
    viewingMarker()
    state = viewingAsha()
    show(<ViewAsBanner />)
    await userEvent.click(await screen.findByTestId('view-as-exit'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(assign).not.toHaveBeenCalled()
  })

  test('a browser that keeps nothing for the tab still starts, and Exit reloads where it is', async () => {
    const set = Storage.prototype.setItem
    const get = Storage.prototype.getItem
    const remove = Storage.prototype.removeItem
    const refuse = (kept: (this: Storage, ...args: never[]) => unknown) => function (this: Storage, ...args: never[]) {
      if (this === window.sessionStorage) throw new Error('no storage in this window')
      return kept.apply(this, args)
    }
    const spies = [
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse(set as never) as never),
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse(get as never) as never),
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse(remove as never) as never),
    ]
    try {
      await startViewingAs(asha, vi.fn())
      expect(assign).toHaveBeenLastCalledWith('/')
      state = viewingAsha()
      show(<ViewAsBanner />)
      await userEvent.click(await screen.findByTestId('view-as-exit'))
      await waitFor(() => expect(reload).toHaveBeenCalled())
      expect(assign).toHaveBeenCalledTimes(1)
    } finally { for (const spy of spies) spy.mockRestore() }
  })

  test('"View as" on a page about a person: offered to someone who may view as them, and a refusal is said', async () => {
    state = { may: true }
    const none = show(<ViewAsThisPerson person="P-1" name="Asha Leader" />)
    await waitFor(() => expect(none.container.innerHTML).toBe(''))
    none.unmount()
    may = true
    show(<ViewAsThisPerson person="P-1" name="Asha Leader" detail="@asha.l" />)
    const offer = await screen.findByTestId('view-as-this-person')
    expect(offer.textContent).toBe('View as Asha Leader · @asha.l')
    post.mockRejectedValueOnce(new FakeApiError('That person is turned off and cannot sign in, so there is nothing to view', 403))
    await userEvent.click(offer)
    expect((await screen.findByRole('alert')).textContent).toBe('That person is turned off and cannot sign in, so there is nothing to view')
    await userEvent.click(offer)
    await waitFor(() => expect(assign).toHaveBeenLastCalledWith('/'))
  })

  test('someone who may not view as anyone is not asked about a person', async () => {
    state = { may: false }
    may = true
    const view = show(<ViewAsThisPerson person="P-1" name="Asha Leader" />)
    await act(async () => { await new Promise((done) => setTimeout(done, 20)) })
    expect(view.container.innerHTML).toBe('')
  })
})

describe('#1466 a list\'s count while viewing as someone', () => {
  test('not viewing: nothing; viewing with nothing counted: nothing', async () => {
    state = { may: true }
    const idle = show(<ViewAsRows table="Visits" />)
    await act(async () => { await new Promise((done) => setTimeout(done, 20)) })
    expect(idle.container.innerHTML).toBe('')
    idle.unmount()
    viewingMarker()
    state = viewingAsha()
    const uncounted = show(<ViewAsRows table="Visits" />)
    await act(async () => { await new Promise((done) => setTimeout(done, 20)) })
    expect(uncounted.container.innerHTML).toBe('')
    uncounted.unmount()
    // a count the network drops says nothing either
    rows = new FakeApiError('down', 500)
    const dropped = show(<ViewAsRows table="Visits" />)
    await act(async () => { await new Promise((done) => setTimeout(done, 20)) })
    expect(dropped.container.innerHTML).toBe('')
  })

  test('the count alone for a tester who may not know the total; one row is a row', async () => {
    viewingMarker()
    state = viewingAsha()
    rows = { reads: 1, total: null, why: false }
    const one = show(<ViewAsRows table="Visits" />)
    expect((await screen.findByTestId('view-as-rows')).textContent).toBe('Showing 1 row')
    expect(screen.queryByTestId('view-as-why')).toBeNull()
    one.unmount()
    rows = { reads: 1_250, total: 500_000, why: false }
    const many = show(<ViewAsRows table="Visits" />)
    expect((await screen.findByTestId('view-as-rows')).textContent).toBe('Showing 1,250 of 5,00,000 rows')
    expect(screen.getByTestId('view-as-rows').getAttribute('title')).toBe('What Asha Leader reads of this Table, before any filter of the list.')
    many.unmount()
    rows = { reads: 1, total: 1, why: false }
    show(<ViewAsRows table="Visits" />)
    expect((await screen.findByTestId('view-as-rows')).textContent).toBe('Showing 1 of 1 row')
  })

  test('"Why?" for a tester who may check access; a check the server refuses is said, and Escape or a click outside closes it', async () => {
    viewingMarker()
    state = viewingAsha()
    rows = { reads: 2, total: 5, why: true }
    check = new FakeApiError('Requires the System Manager role', 403)
    show(<ViewAsRows table="Visits" />)
    expect((await screen.findByTestId('view-as-rows')).textContent).toBe('Showing 2 of 5 rows · Why?')
    await userEvent.click(screen.getByTestId('view-as-why'))
    const dialog = await screen.findByTestId('view-as-why-dialog')
    expect(await within(dialog).findByText('Requires the System Manager role')).toBeTruthy()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByTestId('view-as-why-dialog')).toBeNull()
    check = new Error('offline')
    await userEvent.click(screen.getByTestId('view-as-why'))
    expect(await within(await screen.findByTestId('view-as-why-dialog')).findByText('Cannot check access')).toBeTruthy()
    // a click inside stays; one outside closes
    await userEvent.click(screen.getByTestId('view-as-why-dialog'))
    expect(screen.getByTestId('view-as-why-dialog')).toBeTruthy()
    await userEvent.click(screen.getByTestId('view-as-why-dialog').parentElement!)
    expect(screen.queryByTestId('view-as-why-dialog')).toBeNull()
  })
})

describe('reloads that keep one page to one person', () => {
  test('“View as has ended” from the server reloads', async () => {
    state = new FakeApiError('View as has ended.', 409)
    show(<ViewAsBanner />)
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  test('another error does not', async () => {
    state = new FakeApiError('Down.', 500)
    show(<ViewAsBanner />)
    await new Promise((r) => setTimeout(r, 50))
    expect(reload).not.toHaveBeenCalled()
  })

  test('a stale history marker is fixed and the page redrawn', async () => {
    viewingMarker()
    state = { may: true }
    show(<ViewAsBanner />)
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(viewedPerson()).toBeNull()
  })

  test('a marker missing while viewing is set and the page redrawn', async () => {
    state = viewingAsha()
    show(<ViewAsBanner />)
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(viewedPerson()).toEqual({ row_id: 'P-1', full_name: 'Asha Leader' })
  })

  test('someone who may not view as anyone is treated as not viewing', async () => {
    state = { may: false, viewing: { ...asha, expires_at: new Date(Date.now() + 60_000).toISOString() } }
    show(<ViewAsBanner />)
    await new Promise((r) => setTimeout(r, 50))
    expect(reload).not.toHaveBeenCalled()
    expect(screen.queryByTestId('view-as-banner')).toBeNull()
  })

  test('whom the page shows changing under it (another tab switched) reloads', async () => {
    viewingMarker()
    state = viewingAsha()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><ViewAsBanner /></QueryClientProvider>)
    await screen.findByTestId('view-as-banner')
    state = viewingAsha({ viewing: { ...mohan, expires_at: new Date(Date.now() + 60_000).toISOString() } })
    await act(() => client.invalidateQueries({ queryKey: ['view-as'] }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
  })

  test('another tab switched and already set the marker: whom the page shows still changed, so it reloads', async () => {
    viewingMarker()
    state = viewingAsha()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><ViewAsBanner /></QueryClientProvider>)
    await screen.findByTestId('view-as-banner')
    viewingMarker('P-2', 'Mohan Manager')
    state = viewingAsha({ viewing: { ...mohan, expires_at: new Date(Date.now() + 60_000).toISOString() } })
    await act(() => client.invalidateQueries({ queryKey: ['view-as'] }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(viewedPerson()).toEqual({ row_id: 'P-2', full_name: 'Mohan Manager' })
  })

  test('another tab starting or ending View as reloads this one; other keys do not', () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }))
    expect(reload).not.toHaveBeenCalled()
    window.dispatchEvent(new StorageEvent('storage', { key: 'featherbase.view-as.changed' }))
    expect(reload).toHaveBeenCalled()
  })
})
