// #1469: the mark of a change made while acting, on the Admin's own screens, against the real
// server: a row's Activity, a Version record, the form's "Last changed by", a list's created by and
// last changed by; and the session's changes with Undo on its Access Log rows.
process.env.TZ = 'Asia/Kolkata'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, vi } from 'vitest'
import { rowHref, tableSlug } from 'shared'
import type { TestClient } from 'feather-testing-postgres'
import { WORK, actAsWorld, exit, pinned, removeActAsApps, start } from 'server/test/act-as-app'
import { sql } from 'server/src/db'
import { test, expect, renderApp, renderSession } from './pg-test'
import { ActSessionChanges, ActSessionsList, ActingBy, ActingMarksContext, AccessLogSession, countOf, namesOf, sessionInScope } from '../src/components/ActAs'
import { api } from '../src/lib/api'
import { ListCell } from '../src/components/ListRows'
import { RetiredNotice } from '../src/components/RowRetirement'
import { DEFAULT_SETTINGS } from '../src/lib/settings'

const WAIT = { timeout: 10_000 }
afterEach(removeActAsApps)

const save = (client: TestClient, row: Record<string, unknown>) => client.post<{ row_id: string; updated_at: string }>('/api/save_row', { table: WORK, row })

/** Priya, acting as Meena, makes one row and changes another of Meena's; then Meena changes hers again. */
async function acted(admin: TestClient, createUser: Parameters<typeof actAsWorld>[1]) {
  const world = await actAsWorld(admin, createUser)
  const own = await save(world.meena, { row_id: 'meena-1', title: 'Count the shelf' })
  await start(world.priya, world.meena.user)
  const session = (await world.priya.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
  await save(world.priya, { row_id: 'made', title: 'Made while acting' })
  const changed = await save(world.priya, { row_id: 'meena-1', title: 'Count the shelf twice', updated_at: own.updated_at })
  await world.priya.post('/api/table/Comment', { ref_table: WORK, ref_name: 'meena-1', content: 'Counted with the tester' })
  await exit(world.priya)
  return { ...world, session, changed }
}

test('a row\'s Activity names both people on a change made while acting, and on a row made while acting; a later change by the person carries no mark', async ({ admin, createUser }) => {
  const { meena, changed } = await acted(admin, createUser)
  await save(meena, { row_id: 'meena-1', title: 'Hers again', updated_at: changed.updated_at })
  const { session } = await renderSession(rowHref(WORK, 'meena-1'), admin)
  await session.click('Activity')
  const timeline = await screen.findByTestId('activity-timeline', {}, WAIT)
  await waitFor(() => expect(within(timeline).getAllByTestId('activity-version')).toHaveLength(2), WAIT)
  const [first, second] = within(timeline).getAllByTestId('activity-version')
  expect(first).toHaveTextContent(/^Meena Leader · by Priya Tester \(acting\) edited · /)
  expect(within(first!).getByTestId('acting-by')).toBeInTheDocument()
  expect(second).toHaveTextContent(/^Meena Leader edited · /)
  expect(within(second!).queryByTestId('acting-by')).toBeNull()
  // A comment written while acting says so too.
  expect(within(timeline).getByTestId('activity-comment')).toHaveTextContent(/^.*Meena Leader · by Priya Tester \(acting\) commented · /)
  // Both names are links to the people (the Administrator may open them).
  expect(within(first!).getByTestId('acting-by').querySelector('a[data-table="Person"]')).toHaveTextContent('Priya Tester')
})

test('a row made while acting says so on its creation line, and the form says who last changed it', async ({ admin, createUser }) => {
  await acted(admin, createUser)
  const { session } = await renderSession(rowHref(WORK, 'made'), admin)
  // The save state's card: last changed by Meena, by Priya acting as her.
  await userEvent.hover(await screen.findByTestId('save-state', {}, WAIT))
  await waitFor(() => expect(screen.getByTestId('save-state-detail')).toHaveTextContent(/by Meena Leader · by Priya Tester \(acting\)$/), WAIT)
  await session.click('Activity')
  expect(await screen.findByTestId('activity-created', {}, WAIT)).toHaveTextContent(/^Meena Leader · by Priya Tester \(acting\) created this · /)
})

test('a Version record of a change made while acting names both people', async ({ admin, createUser }) => {
  const { meena, priya } = await acted(admin, createUser)
  const [version] = await sql`select row_id from version where ref_name = 'meena-1'`
  await renderApp(`/featherbase/admin/table/${tableSlug('Version')}/row/${version!.row_id}`, admin)
  const header = await screen.findByTestId('change-header', {}, WAIT)
  await waitFor(() => expect(header).toHaveTextContent(/Changed by Meena Leader · by Priya Tester \(acting\) · /), WAIT)
  expect(within(header).getByRole('link', { name: 'Priya Tester' })).toHaveAttribute('href', expect.stringContaining(encodeURIComponent(priya.user!)))
  void meena
})

test('an Undo leaves its own entry in the row\'s Activity and on its Version record', async ({ admin, createUser }) => {
  const { priya, session: actSession } = await acted(admin, createUser)
  await priya.post(`/api/view_as/sessions/${actSession}/undo`, {})
  const { session } = await renderSession(rowHref(WORK, 'meena-1'), admin)
  await session.click('Activity')
  const timeline = await screen.findByTestId('activity-timeline', {}, WAIT)
  await waitFor(() => expect(within(timeline).getAllByTestId('activity-version')).toHaveLength(2), WAIT)
  const last = within(timeline).getAllByTestId('activity-version')[1]!
  expect(last).toHaveTextContent(/^Priya Tester undid what was changed while acting · /)
  await waitFor(() => expect(last).toHaveTextContent('Count the shelf twice → Count the shelf'), WAIT)
  const [version] = await sql`select row_id from version where ref_name = 'meena-1' and data ? 'undo'`
  await renderApp(`/featherbase/admin/table/${tableSlug('Version')}/row/${version!.row_id}`, admin)
  expect(await screen.findByTestId('change-undo', {}, WAIT)).toHaveTextContent('an Undo of what was changed while acting')
})

test('an Access Log row of the session lists what it changed, each row a link, and offers Undo', async ({ admin, createUser }) => {
  const { session: actSession } = await acted(admin, createUser)
  const [logged] = await sql`select row_id from access_log where operation = 'act_as_start'`
  await renderApp(`/featherbase/admin/table/${tableSlug('Access Log')}/row/${logged!.row_id}`, admin)
  const card = await screen.findByTestId('access-log-session', {}, WAIT)
  await waitFor(() => expect(within(card).getAllByTestId('act-change')).toHaveLength(3), WAIT)
  expect(within(card).getByRole('heading')).toHaveTextContent('3 changes by Priya Tester, acting as Meena Leader')
  const [made, changed] = within(card).getAllByTestId('act-change')
  expect(made).toHaveTextContent('created as Meena Leader')
  expect(within(made!).getByRole('link', { name: 'made' })).toHaveAttribute('href', expect.stringContaining('/row/made'))
  await waitFor(() => expect(changed).toHaveTextContent('title: Count the shelf → Count the shelf twice'), WAIT)
  await userEvent.click(within(card).getByTestId('act-undo'))
  // #1498: the row and the comment the session made are retired, the changed row put back.
  expect(await within(card).findByTestId('act-undo-result', {}, WAIT)).toHaveTextContent('2 retired · 1 put back.')
  expect(await sql`select row_id, title, retired_at is not null as retired from actionproof.work order by row_id`).toEqual([
    { row_id: 'made', title: 'Made while acting', retired: true }, { row_id: 'meena-1', title: 'Count the shelf', retired: false }])
  // The row Undo retired is kept, so it is still a link.
  await waitFor(() => expect(within(card).getAllByTestId('act-change-undone')).toHaveLength(3), WAIT)
  expect(within(within(card).getAllByTestId('act-change')[0]!).getByRole('link', { name: 'made' })).toBeInTheDocument()
  expect((await sql`select scope from access_log where operation = 'act_as_undo'`)[0]!.scope).toBe(`session ${actSession}; 2 retired; 1 restored; 0 skipped`)
})

test('any other Access Log row shows no session', () => {
  expect(sessionInScope('viewing as psn_x')).toBeNull()
  expect(sessionInScope(null)).toBeNull()
  expect(sessionInScope('session act_0a1b-2c; ended 2026-11-29')).toBe('act_0a1b-2c')
  expect(sessionInScope('acting as psn_x; session act_0a1b-2c')).toBe('act_0a1b-2c')
  const { container } = render(<AccessLogSession values={{ scope: 'viewing as psn_x' }} />)
  expect(container.innerHTML).toBe('')
})

function shown(ui: React.ReactNode) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queries}>{ui}</QueryClientProvider>)
}

test('the session\'s list says when it cannot be read, when nothing was changed, and when it was already undone', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  const { setSession } = await import('../src/lib/api')
  // Someone who is neither the tester nor a System Manager is told so.
  await start(priya, meena.user)
  const actSession = (await priya.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
  await exit(priya)
  setSession(meena.token!, { row_id: meena.user!, email: null, full_name: 'Meena Leader' })
  const refused = shown(<ActSessionChanges session={actSession} />)
  expect(await screen.findByTestId('act-session-error', {}, WAIT)).toHaveTextContent('Only the tester of this session or a System Manager can see or undo it')
  refused.unmount()
  // The tester: nothing was changed, so there is nothing to undo.
  setSession(priya.token!, { row_id: priya.user!, email: null, full_name: 'Priya Tester' })
  const empty = shown(<ActSessionChanges session={actSession} />)
  expect(await screen.findByTestId('act-session-empty', {}, WAIT)).toHaveTextContent('Nothing was changed in this session.')
  expect(screen.queryByTestId('act-undo')).toBeNull()
  empty.unmount()
  // Undone elsewhere meanwhile: asking again says so and changes nothing.
  await priya.post(`/api/view_as/sessions/${actSession}/undo`, {})
  shown(<ActSessionChanges session={actSession} undoNow />)
  expect(await screen.findByText('This session was already undone.', {}, WAIT)).toBeInTheDocument()
})

test('an Undo that does not run says so, and that nothing was changed', async ({ admin, createUser }) => {
  const { priya, session: actSession } = await acted(admin, createUser)
  const { api, setSession } = await import('../src/lib/api')
  setSession(priya.token!, { row_id: priya.user!, email: null, full_name: 'Priya Tester' })
  shown(<ActSessionChanges session={actSession} />)
  const post = vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('offline'))
  await userEvent.click(await screen.findByTestId('act-undo', {}, WAIT))
  expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent('Undo did not run. Nothing was changed.')
  post.mockRestore()
  expect(await sql`select count(*)::int as n from actionproof.work`).toEqual([{ n: 2 }])
})

test('the words: how many changes, and as whom', () => {
  expect([countOf(1), countOf(3)]).toEqual(['1 change', '3 changes'])
  expect([namesOf([]), namesOf(['Meena Leader']), namesOf(['Meena Leader', 'Arun Manager', 'Third Person'])]).toEqual(['someone', 'Meena Leader', 'Meena Leader, Arun Manager and Third Person'])
})

test('the mark names the person acted as when the name beside it is someone else\'s', () => {
  shown(<ActingBy mark={{ tester: 'psn_tester', tester_name: 'Priya Tester', person: 'psn_meena', person_name: 'Meena Leader' }} beside="psn_maker" />)
  expect(screen.getByTestId('acting-by')).toHaveTextContent('· by Priya Tester (acting as Meena Leader)')
})

test('a list\'s created by and last changed by cells carry the mark', async ({ admin, createUser }) => {
  const { meena, priya } = await acted(admin, createUser)
  const { setSession } = await import('../src/lib/api')
  setSession(admin.token!, { row_id: admin.user!, email: null, full_name: 'Administrator' })
  const mark = { tester: priya.user!, tester_name: 'Priya Tester', person: meena.user!, person_name: 'Meena Leader' }
  const column = (column_name: string) => ({ column_name, label: column_name, column_type: 'Reference', reference_table: 'Person' }) as Parameters<typeof ListCell>[0]['col']
  shown(
    <ActingMarksContext.Provider value={{ made: { created: mark, updated: mark, retired: mark }, 'meena-1': {} }}>
      {['created_by', 'updated_by', 'retired_by'].map((name) => <div key={name} data-testid={`made-${name}`}><ListCell row={{ row_id: 'made', [name]: meena.user }} col={column(name)} table={WORK} settings={DEFAULT_SETTINGS} first={false} /></div>)}
      <div data-testid="plain"><ListCell row={{ row_id: 'meena-1', created_by: meena.user }} col={column('created_by')} table={WORK} settings={DEFAULT_SETTINGS} first={false} /></div>
    </ActingMarksContext.Provider>,
  )
  // #1496: retired by too.
  for (const name of ['created_by', 'updated_by', 'retired_by'])
    await waitFor(() => expect(screen.getByTestId(`made-${name}`)).toHaveTextContent('Meena Leader · by Priya Tester (acting)'), WAIT)
  expect(within(screen.getByTestId('plain')).queryByTestId('acting-by')).toBeNull()
})

// #1496: the places that named who changed a row without the mark.
test('a row retired while acting says so in its retired notice', async ({ admin, createUser }) => {
  const { meena, priya } = await actAsWorld(admin, createUser)
  const own = await save(meena, { row_id: 'meena-1', title: 'Count the shelf' })
  await start(priya, meena.user)
  await priya.post(`/api/table/${WORK}/meena-1:retire`, { reason: 'Not needed' })
  await exit(priya)
  expect(await pinned(admin).post('/api/acting_marks', { table: WORK, rows: ['meena-1'] })).toEqual({ 'meena-1': {
    updated: expect.objectContaining({ tester_name: 'Priya Tester' }), retired: expect.objectContaining({ tester_name: 'Priya Tester', person_name: 'Meena Leader' }) } })
  const [row] = await sql`select row_id, retired_at, retired_by, retired_reason, updated_at from actionproof.work`
  expect(own.row_id).toBe('meena-1')
  const { setSession } = await import('../src/lib/api')
  setSession(admin.token!, { row_id: admin.user!, email: null, full_name: 'Administrator' })
  shown(<RetiredNotice row={{ ...row!, retired_at: String(row!.retired_at), updated_at: String(row!.updated_at) }} table={WORK} />)
  await waitFor(() => expect(screen.getByTestId('retired-notice')).toHaveTextContent(/by Meena Leader · by Priya Tester \(acting\) — Not needed$/), WAIT)
})

test('the team feed says a change was made while acting, and by whom', async ({ admin, createUser }) => {
  const { meena, changed } = await acted(admin, createUser)
  type Feed = { items: { who_name: string; kind: string; label: string; acting?: { tester_name: string } }[] }
  const { items } = await pinned(admin).get<Feed>('/api/activity_feed?scope=team')
  const mine = items.filter((i) => i.kind === 'change' && i.who_name === 'Meena Leader')
  expect(mine.map((i) => [i.label, i.acting ?? null])).toEqual(expect.arrayContaining([['made', { tester_name: 'Priya Tester' }], ['meena-1', { tester_name: 'Priya Tester' }]]))
  // Meena's own change afterwards is a run of its own, unmarked.
  await save(meena, { row_id: 'meena-1', title: 'Hers', updated_at: changed.updated_at })
  const again = (await pinned(admin).get<Feed>('/api/activity_feed?scope=team')).items.find((i) => i.kind === 'change' && i.label === 'meena-1')
  expect(again).toMatchObject({ who_name: 'Meena Leader' })
  expect(again!.acting).toBeUndefined()
})

// #1508: the page of the tester's own Act as sessions, every one, newest first.
test('Your Act as sessions lists every session that changed something, newest first, each opening to its changes and Undo', async ({ admin, createUser }) => {
  const { priya, meena } = await actAsWorld(admin, createUser)
  await start(priya, meena.user)
  const old = (await priya.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
  await save(priya, { row_id: 'old', title: 'Made days ago' })
  await exit(priya)
  await sql`update act_as_session set started_at = now() - interval '3 days', ended_at = now() - interval '3 days' where id = ${old}`
  await start(priya, meena.user)
  await save(priya, { row_id: 'new', title: 'Made today' })
  await exit(priya)
  await renderApp('/featherbase/account/act-as-sessions', priya)
  const page = await screen.findByTestId('act-as-sessions', {}, WAIT)
  expect(within(page).getByRole('heading', { level: 1 })).toHaveTextContent('Your Act as sessions')
  const items = await within(page).findAllByTestId('act-session-item', {}, WAIT)
  expect(items.map((i) => i.textContent)).toEqual([expect.stringMatching(/acting as Meena Leader · 1 change$/), expect.stringMatching(/acting as Meena Leader · 1 change$/)])
  await userEvent.click(within(items[1]!).getByRole('button', { expanded: false }))
  // On this page the tester is themself: a row only the person acted as may open is named, not linked.
  const change = await within(items[1]!).findByTestId('act-change', {}, WAIT)
  expect(change).toHaveTextContent('old')
  expect(within(change).queryByRole('link', { name: 'old' })).toBeNull()
  await userEvent.click(within(items[1]!).getByTestId('act-undo'))
  expect(await within(items[1]!).findByTestId('act-undo-result', {}, WAIT)).toHaveTextContent('1 retired · 0 put back.')
  expect(await sql`select row_id from actionproof.work where retired_at is not null`).toEqual([{ row_id: 'old' }])
})

test('Your Act as sessions says so when none changed anything, and when they cannot be read', async ({ admin, createUser }) => {
  const { priya } = await actAsWorld(admin, createUser)
  await renderApp('/featherbase/account/act-as-sessions', priya)
  expect(await screen.findByTestId('act-sessions-none', {}, WAIT)).toHaveTextContent('None of your sessions changed anything.')
  // The read failing (the server unreachable) says so, rather than showing nothing.
  const failing = vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'))
  try {
    shown(<ActSessionsList all={false} />)
    expect(await screen.findByText('Your sessions could not be read.', {}, WAIT)).toHaveAttribute('role', 'alert')
  } finally { failing.mockRestore() }
})
