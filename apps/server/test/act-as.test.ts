// #1469: Act as, write path by write path. What each request does while a tester acts as someone,
// and while one only views: run as the person and marked, run as the tester, or refused. Nothing
// is open unless it is listed (view-as.ts, acting-tables.ts); these tests are the list's proof.
// The spec's own scenarios are in test/scenarios/act-as.test.ts.
import { afterEach, describe, expect } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { test } from './pg-test'
import { sql } from '../src/db'
import { discoverPackages } from '../src/runtime-packages'
import { viewAsRoute } from '../src/view-as'
import { runViewingAs } from '../src/view-as-context'
import { logAccess, logActivity } from '../src/audit'
import { queueEmail } from '../src/email'
import { closedToActing } from '../src/acting-tables'
import { callerDocuments } from '../src/runtime-actions'
import { tableRelation } from '../src/table-engine'
import { grantRole, makeTable } from './fixtures'
import { ACTOR, NOT_ACTING, VIEWER, VIEW_ONLY, WORK, actAsApp, actAsWorld, answer, exit, pinned, removeActAsApps, send, start } from './act-as-app'

afterEach(removeActAsApps)

type Saved = { row_id: string; updated_at: string }
const make = (client: TestClient, row_id: string, title = 'Count the shelf') => client.post<Saved>('/api/save_row', { table: WORK, row: { row_id, title } })
const changes = () => sql`select tester, person, ref_table, ref_name, kind from act_as_change order by id`
const giveRole = (person: string, role: string) => sql`insert into has_role (row_id, parent, parenttype, parentfield, role) values (${`r-${person}-${role}`.slice(0, 140)}, ${person}, 'Person', 'roles', ${role})`

describe('Act as: what an app declares', () => {
  test.for([
    [(m: Record<string, any>) => { m.viewAs.actRole = 'System Manager' }, "The app's Act as role must be another of its own roles: System Manager"],
    [(m: Record<string, any>) => { m.viewAs.actRole = VIEWER }, `The app's Act as role must be another of its own roles: ${VIEWER}`],
    [(m: Record<string, any>) => { m.actAsActions = ['transform', 'give_everything'] }, "An action open to acting must be one of the app's actions: give_everything"],
  ] as const)('a wrong declaration is refused (%#)', async ([change, error]) => {
    expect(await discoverPackages([await actAsApp(change)])).toEqual([expect.objectContaining({ error })])
  })
})

describe('Act as: which requests run as whom', () => {
  test.for([
    // A change open to acting runs as the person while acting, and is refused while only viewing.
    ['POST', '/api/save_row', 'person', 'refuse'], ['POST', '/api/table/ToDo', 'person', 'refuse'], ['PATCH', '/api/table/ToDo/x', 'person', 'refuse'],
    ['DELETE', '/api/table/ToDo/x', 'person', 'refuse'], ['POST', '/api/table/ToDo/x:submit', 'person', 'refuse'], ['POST', '/api/table/ToDo:bulk-edit', 'person', 'refuse'],
    ['POST', '/api/app_actions/dash/decide', 'person', 'refuse'],
    // Refused in both: everything else that changes something.
    ['POST', '/api/upload_file', 'refuse', 'refuse'], ['POST', '/api/assign', 'refuse', 'refuse'], ['POST', '/api/tags', 'refuse', 'refuse'], ['DELETE', '/api/tags/ToDo/x/y', 'refuse', 'refuse'],
    ['POST', '/api/saved_views', 'refuse', 'refuse'], ['POST', '/api/permissions/ToDo', 'refuse', 'refuse'], ['POST', '/api/set_password', 'refuse', 'refuse'],
    ['POST', '/api/access_tokens', 'refuse', 'refuse'], ['DELETE', '/api/access_tokens/t1', 'refuse', 'refuse'], ['POST', '/api/service_accounts', 'refuse', 'refuse'],
    ['POST', '/api/people/psn_other/identities', 'refuse', 'refuse'], ['POST', '/api/people/psn_other/password_invite', 'refuse', 'refuse'], ['DELETE', '/api/identities/i1', 'refuse', 'refuse'],
    ['PATCH', '/api/identifiers/i1', 'refuse', 'refuse'], ['POST', '/api/table_def', 'refuse', 'refuse'], ['PUT', '/api/table_def/ToDo', 'refuse', 'refuse'],
    ['POST', '/api/instance-settings/apply', 'refuse', 'refuse'], ['POST', '/api/install_app', 'refuse', 'refuse'], ['POST', '/api/queue_email', 'refuse', 'refuse'],
    ['POST', '/api/enqueue_job', 'refuse', 'refuse'], ['POST', '/api/server_script/run', 'refuse', 'refuse'], ['POST', '/api/access_request/r1/approve', 'refuse', 'refuse'],
    ['POST', '/api/pin_chart_to_dashboard', 'refuse', 'refuse'], ['PUT', '/api/table_view_default/ToDo', 'refuse', 'refuse'], ['POST', '/api/import_customizations', 'refuse', 'refuse'],
    ['POST', '/api/table/ToDo/x/y', 'refuse', 'refuse'], ['POST', '/api/app_actions/dash', 'refuse', 'refuse'],
    // The tester's own: the controls, their account, their preferences.
    ['POST', '/api/view_as/start', 'tester', 'tester'], ['POST', '/api/view_as/sessions/act_1/undo', 'tester', 'tester'], ['DELETE', '/api/me/password', 'tester', 'tester'],
    ['POST', '/api/set_theme', 'tester', 'tester'], ['POST', '/api/set_language', 'tester', 'tester'], ['PUT', '/api/user_settings/ToDo', 'tester', 'tester'], ['POST', '/api/user_settings/ToDo/reset', 'tester', 'tester'],
    // Reads, as the person in both.
    ['GET', '/api/table/ToDo', 'read', 'read'], ['POST', '/api/acting_marks', 'read', 'read'], ['POST', '/api/events', 'drop', 'drop'],
  ] as const)('%s %s is %s while acting and %s while viewing', ([method, path, acting, viewing]) => {
    expect([viewAsRoute(method, path, 'psn_tester', true), viewAsRoute(method, path, 'psn_tester')]).toEqual([acting, viewing])
  })
})

describe('Act as: the grant and the one button', () => {
  test('the Act as grant acts, the View as grant views, both act, neither sees nothing', async ({ admin, createUser }) => {
    const { priya, ravi, meena } = await actAsWorld(admin, createUser)
    expect(await priya.get('/api/view_as')).toMatchObject({ may: true, mode: 'act', viewing: null })
    expect(await ravi.get('/api/view_as')).toMatchObject({ may: true, mode: 'view' })
    expect(await meena.get('/api/view_as')).toEqual({ may: false })
    await giveRole(ravi.user!, ACTOR)
    expect(await ravi.get('/api/view_as')).toMatchObject({ may: true, mode: 'act' })
    expect(await answer(start(meena, priya.user))).toEqual([403, 'Only a View As Tester can view as someone else'])
  })

  test('the state while acting says so, with the tester, the session and how many changes', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    await make(priya, 'made-acting')
    const state = await priya.get<{ viewing: Record<string, unknown> }>('/api/view_as')
    expect(state.viewing).toMatchObject({ person: meena.user, name: 'Meena Leader', acting: true, tester_name: 'Priya Tester', changes: 1, session: expect.stringMatching(/^act_/) })
    // Viewing has none of it.
    await exit(priya)
  })

  test('only a System Manager gives the grant', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const [{ updated_at }] = await sql`select updated_at from person where row_id = ${meena.user!}`
    const give = (client: TestClient) => answer(send(client, 'POST', '/api/save_row', { table: 'Person', row: { row_id: meena.user, updated_at, roles: [{ role: 'All' }, { role: ACTOR }] } }))
    expect((await give(priya))[0]).toBe(403)
    expect((await give(meena))[0]).toBe(403)
    expect((await sql`select role from has_role where parent = ${meena.user!}`).map((r) => r.role)).toEqual(['All'])
    void admin
  })
})

describe('Act as: a change runs as the person, and is marked', () => {
  test('create, save and delete are the person\'s, each recorded with the tester, the person and the session', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    const made = await (await send(priya, 'POST', `/api/table/${WORK}`, { row_id: 'by-create', title: 'Made' })).json() as Saved
    expect(await sql`select created_by, updated_by from actionproof.work where row_id = 'by-create'`).toEqual([{ created_by: meena.user, updated_by: meena.user }])
    const saved = await priya.post<Saved>('/api/save_row', { table: WORK, row: { row_id: 'by-create', title: 'Made, then saved', updated_at: made.updated_at } })
    expect(await answer(send(priya, 'DELETE', `/api/table/${WORK}/by-create?updated_at=${encodeURIComponent(saved.updated_at)}`))).toEqual([417, expect.stringContaining('history')])
    expect(await changes()).toEqual([
      { tester: priya.user, person: meena.user, ref_table: WORK, ref_name: 'by-create', kind: 'created' },
      { tester: priya.user, person: meena.user, ref_table: WORK, ref_name: 'by-create', kind: 'changed' },
    ])
    const sessions = await sql`select distinct c.session, s.tester from act_as_change c join act_as_session s on s.id = c.session`
    expect(sessions).toEqual([{ session: expect.stringMatching(/^act_/), tester: priya.user }])
    // A row made while acting has its history entry, to carry the mark.
    expect(await sql`select data->>'created' as created, data->'acting'->>'tester' as tester from version where ref_name = 'by-create' order by created_at`).toEqual([
      { created: 'true', tester: priya.user }, { created: null, tester: priya.user }])
  })

  test('submit and cancel, and the list\'s bulk edit and delete, are the person\'s and marked row by row', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await makeTable(admin, { name: 'Shelf Count', is_submittable: true, columns: [{ column_name: 'note', column_type: 'Data' }] })
    await grantRole(admin, { role: 'All', table: 'Shelf Count', can_read: true, can_create: true, can_write: true, can_delete: true, can_submit: true, can_cancel: true })
    await start(priya, meena.user)
    const one = await priya.post<Saved>('/api/save_row', { table: 'Shelf Count', row: { note: 'one' } })
    const two = await priya.post<Saved>('/api/save_row', { table: 'Shelf Count', row: { note: 'two' } })
    const three = await priya.post<Saved>('/api/save_row', { table: 'Shelf Count', row: { note: 'three' } })
    expect(await answer(send(priya, 'POST', '/api/table/Shelf Count:bulk-edit', { rows: [one.row_id, two.row_id], values: { note: 'both' } }))).toEqual([201, ''])
    expect(await answer(send(priya, 'POST', `/api/table/Shelf Count/${one.row_id}:submit`, {}))).toEqual([200, ''])
    expect(await answer(send(priya, 'POST', `/api/table/Shelf Count/${one.row_id}:cancel`, {}))).toEqual([200, ''])
    expect(await answer(send(priya, 'POST', '/api/table/Shelf Count:bulk-delete', { rows: [three.row_id] }))).toEqual([201, ''])
    expect((await changes()).map((c) => [c.ref_name, c.kind, c.person])).toEqual([
      [one.row_id, 'created', meena.user], [two.row_id, 'created', meena.user], [three.row_id, 'created', meena.user], [one.row_id, 'changed', meena.user], [two.row_id, 'changed', meena.user],
      [one.row_id, 'changed', meena.user], [one.row_id, 'changed', meena.user], [three.row_id, 'deleted', meena.user]])
    expect(await sql`select submission_status, updated_by from ${sql(await tableRelation('Shelf Count'))} order by row_id`).toEqual([{ submission_status: 'cancelled', updated_by: meena.user }, { submission_status: 'draft', updated_by: meena.user }])
    // Any other row or list action is closed to acting.
    for (const path of [`/api/table/Shelf Count/${one.row_id}:rename`, `/api/table/Shelf Count/${one.row_id}:apply_workflow_action`, '/api/table/Shelf Count:import', '/api/table/Shelf Count:purge'])
      expect(await answer(send(priya, 'POST', path, {})), path).toEqual([403, expect.stringContaining(NOT_ACTING)])
  })

  test('an app action runs as the person only when the app lists it; what it changes is marked', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const source = await make(meena, 'source')
    await start(priya, meena.user)
    // The row offers the person's own changes, but none that goes by a route closed to acting.
    expect(await priya.get(`/api/table/${WORK}/source:capabilities`)).toMatchObject({ write: true, delete: true, rename: false, assign: false, purge: false })
    const moved = await answer(send(priya, 'POST', '/api/app_actions/actionproof/transform', { idempotencyKey: 'k1', payload: { source: 'source', updatedAt: source.updated_at } }))
    expect(moved).toEqual([200, ''])
    expect((await changes()).map((c) => [c.ref_table, c.kind, c.tester, c.person])).toEqual([
      ['actionproof.destination', 'created', priya.user, meena.user], [WORK, 'changed', priya.user, meena.user], ['Comment', 'created', priya.user, meena.user]])
    // Not listed: refused, whatever the person could do.
    const [{ updated_at }] = await sql`select updated_at from actionproof.work where row_id = 'source'`
    expect(await answer(send(priya, 'POST', '/api/app_actions/actionproof/discard', { idempotencyKey: 'k2', payload: { source: 'source', updatedAt: updated_at } })))
      .toEqual([403, expect.stringContaining(NOT_ACTING)])
    // Nor may a listed action hand a row on or set who reads it.
    const acting = { tester: priya.user!, person: meena.user!, name: 'Meena Leader', acting: true, session: 'act_x' }
    const { documents } = callerDocuments('actionproof', [WORK], meena.user!)
    await expect(runViewingAs(acting, () => documents.handOver(WORK, 'source', priya.user!))).rejects.toThrow(NOT_ACTING)
    await expect(runViewingAs(acting, () => documents.setReaders(WORK, 'source', [priya.user!]))).rejects.toThrow(NOT_ACTING)
    expect(await sql`select count(*)::int as n from share`).toEqual([{ n: 0 }])
  })
})

describe('Act as: what stays closed', () => {
  test('a Table that is not there is closed too', async () => {
    expect(await closedToActing('No Such Table')).toBe(true)
    expect(await closedToActing('Comment')).toBe(false)
  })

  test('a System Manager acting as a System Manager changes none of Featherbase\'s own Tables, by any path', async ({ admin, createUser }) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    await giveRole(priya.user!, 'System Manager')
    await makeTable(admin, { name: 'Store Reach', decides_scope: true, columns: [{ column_name: 'store', column_type: 'Data' }] })
    await admin.post('/api/table_def', { name: 'Shelf Defaults', kind: 'settings', columns: [{ column_name: 'greeting', column_type: 'Data' }] })
    expect(await answer(start(priya, arun.user))).toEqual([200, ''])
    const closed = (table: string) => [403, `${table} rows cannot be changed while acting as someone`]
    const person = await sql`select full_name, updated_at from person where row_id = ${meena.user!}`
    for (const [table, row] of [
      ['Person', { row_id: meena.user, full_name: 'Renamed', updated_at: person[0]!.updated_at }], ['Person', { full_name: 'New Person', email: 'new@example.test' }],
      ['Role', { row_id: 'Made While Acting' }], ['Permission', { ref_table: WORK, role: 'All', operation: 'delete', scope_mode: 'all', column_rule: 'basic' }],
      ['Data Scope', { person: meena.user, allow_table: WORK, for_value: 'x' }], ['Share', { share_table: WORK, share_name: 'x', person: meena.user, read: true }],
      ['Sign In Method', { row_id: 'google', enabled: true }], ['File', { file_name: 'x.txt' }], ['Saved View', { ref_table: WORK, label: 'Mine' }],
      ['Server Script', { row_id: 's1', script: '1' }], ['Workflow', { row_id: 'w1' }], ['Store Reach', { store: 'Lakeside' }],
      ['Shelf Defaults', { greeting: 'Changed while acting' }],
    ] as const) expect(await answer(send(priya, 'POST', '/api/save_row', { table, row })), table).toEqual(closed(table))
    expect(await answer(send(priya, 'POST', '/api/table/Person:bulk-edit', { rows: [meena.user], values: { full_name: 'Renamed' } }))).toEqual([403, expect.stringContaining(closed('Person')[1] as string)])
    expect(await answer(send(priya, 'DELETE', `/api/table/Role/${ACTOR}`))).toEqual(closed('Role'))
    expect(await answer(send(priya, 'POST', `/api/table/Person/${meena.user}:retire`, { reason: 'x' }))).toEqual(closed('Person'))
    expect(await sql`select full_name from person where row_id = ${meena.user!}`).toEqual([{ full_name: person[0]!.full_name }])
    expect(await changes()).toEqual([])
    // The screens say the same: nothing of these is offered as changeable.
    const caps = await priya.get<{ capabilities: { creatable: string[]; deletable: string[]; admin: boolean } }>('/api/whoami')
    expect(caps.capabilities.creatable).not.toContain('Person')
    // A comment and a to-do are a person's day-to-day work, and stay open.
    expect(await answer(send(priya, 'POST', '/api/table/ToDo', { description: 'Made while acting', allocated_to: arun.user }))).toEqual([201, ''])
    expect((await changes()).map((c) => [c.ref_table, c.kind])).toEqual([['ToDo', 'created']])
  })

  test.for([
    ['POST', '/api/set_password', { old_password: 'x', new_password: 'A-new-pass-1!' }], ['POST', '/api/access_tokens', { label: 'made while acting' }],
    ['POST', '/api/upload_file', {}], ['POST', '/api/tags', { table: WORK, row_id: 'x', tag: 't' }], ['POST', '/api/assign', { table: WORK, row_id: 'x', assign_to: 'y' }],
    ['POST', '/api/saved_views', { ref_table: WORK, label: 'x' }], ['POST', '/api/permissions/ToDo', {}], ['POST', '/api/service_accounts', { label: 'x' }],
    ['POST', '/api/table_def', { name: 'Made While Acting' }], ['POST', '/api/queue_email', { to: 'a@example.test', subject: 's', body: 'b' }],
  ] as const)('%s %s is refused while acting and while viewing', async ([method, path, body], { admin, createUser }) => {
    const { priya, ravi, meena } = await actAsWorld(admin, createUser)
    const tokens = await sql`select count(*)::int as n from access_token`
    await start(priya, meena.user)
    await start(ravi, meena.user)
    expect(await answer(send(priya, method, path, body))).toEqual([403, expect.stringContaining(NOT_ACTING)])
    expect(await answer(send(ravi, method, path, body))).toEqual([403, expect.stringContaining(VIEW_ONLY)])
    expect(await sql`select count(*)::int as n from access_token`).toEqual(tokens)
  })

  test('the tester\'s own account and preferences are theirs in a session, never the person\'s', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    expect(await answer(send(priya, 'POST', '/api/set_theme', { theme: 'dark' }))).toEqual([200, ''])
    expect(await sql`select row_id, theme from person where row_id in ${sql([priya.user!, meena.user!])} order by theme`).toEqual([
      { row_id: priya.user, theme: 'dark' }, { row_id: meena.user, theme: 'device' }])
  })

  test('a viewer changes nothing by any path, and holds no way to act', async ({ admin, createUser }) => {
    const { ravi, meena } = await actAsWorld(admin, createUser)
    const row = await make(meena, 'meena-1')
    await start(ravi, meena.user)
    for (const [method, path, body] of [
      ['POST', '/api/save_row', { table: WORK, row: { title: 'New' } }], ['POST', `/api/table/${WORK}`, { title: 'New' }],
      ['PATCH', `/api/table/${WORK}/meena-1`, { title: 'Changed', updated_at: row.updated_at }], ['DELETE', `/api/table/${WORK}/meena-1`, undefined],
      ['POST', `/api/table/${WORK}/meena-1:submit`, {}], ['POST', `/api/table/${WORK}:bulk-delete`, { rows: ['meena-1'] }],
      ['POST', '/api/app_actions/actionproof/transform', { idempotencyKey: 'v1', payload: { source: 'meena-1', updatedAt: row.updated_at } }],
      ['POST', '/api/table/Comment', { ref_table: WORK, ref_name: 'meena-1', content: 'hello' }],
    ] as const) expect(await answer(send(ravi, method, path, body)), path).toEqual([403, expect.stringContaining(VIEW_ONLY)])
    expect(await sql`select title, updated_by from actionproof.work`).toEqual([{ title: 'Count the shelf', updated_by: meena.user }])
    expect(await sql`select count(*)::int as n from comment`).toEqual([{ n: 0 }])
    expect(await changes()).toEqual([])
    expect(await sql`select acting, act_session from view_as_session`).toEqual([{ acting: false, act_session: null }])
    // The screens offer nothing, as before.
    expect(new Set(Object.values(await ravi.get<Record<string, boolean>>(`/api/table/${WORK}/meena-1:capabilities`)))).toEqual(new Set([false]))
  })
})

describe('Act as: sessions', () => {
  test('from inside a session only Switch moves on, under the tester\'s own grant, in the same session', async ({ admin, createUser }) => {
    const { priya, ravi, meena, arun } = await actAsWorld(admin, createUser)
    const third = await createUser({ email: 'third@example.test', fullName: 'Third Person', roles: ['All'] })
    // Meena herself holds the grant: acting as her must not lend it.
    await giveRole(meena.user!, ACTOR)
    await start(priya, meena.user)
    expect(await answer(start(priya, third.user))).toEqual([403, 'You are already in a session. Use Switch person on the bar, or Exit first.'])
    expect(await answer(start(priya, third.user, true))).toEqual([200, ''])
    expect(await sql`select tester, person, acting from view_as_session`).toEqual([{ tester: priya.user, person: third.user, acting: true }])
    // One session across the switch; the log has start, switch and end under the tester.
    await make(priya, 'as-third')
    await exit(priya)
    expect(await sql`select count(*)::int as n, count(ended_at)::int as ended from act_as_session`).toEqual([{ n: 1, ended: 1 }])
    const logged = await sql`select "user", operation, reference_name, scope from access_log where operation like 'act_as_%' order by created_at, row_id`
    expect(logged.map((l) => [l.user, l.operation, l.reference_name])).toEqual(expect.arrayContaining([
      [priya.user, 'act_as_start', meena.user], [priya.user, 'act_as_switch', third.user], [priya.user, 'act_as_end', third.user]]))
    expect(new Set(logged.map((l) => String(l.scope).split(';')[0])).size).toBe(1)
    // A viewer viewing as someone who holds the grant still only views.
    await start(ravi, meena.user)
    expect(await answer(start(ravi, third.user))).toEqual([200, ''])
    expect(await sql`select acting from view_as_session where tester = ${ravi.user!}`).toEqual([{ acting: false }])
    expect(await answer(send(ravi, 'POST', '/api/save_row', { table: WORK, row: { title: 'x' } }))).toEqual([403, expect.stringContaining(VIEW_ONLY)])
    void arun
  })

  test('a System Manager is acted as by a System Manager; a built-in account by no one', async ({ admin, createUser }) => {
    const { priya, arun } = await actAsWorld(admin, createUser)
    // The picker follows the same rule: a System Manager is offered only to a tester who is one.
    const offered = async () => (await priya.get<{ person: string }[]>('/api/view_as/people?q=Arun')).map((p) => p.person)
    expect(await offered()).toEqual([])
    await giveRole(priya.user!, 'System Manager')
    expect(await offered()).toEqual([arun.user])
    expect(await answer(start(priya, arun.user))).toEqual([200, ''])
    expect((await priya.get<{ recent: { person: string }[] }>('/api/view_as')).recent.map((p) => p.person)).toEqual([arun.user])
    expect(await answer(start(priya, 'Administrator', true))).toEqual([403, 'A built-in account cannot be viewed'])
    // Losing System Manager while acting as one ends it at the next request.
    await sql`delete from has_role where parent = ${priya.user!} and role = 'System Manager'`
    expect(await answer(priya.fetch('/api/whoami'))).toEqual([409, expect.stringContaining('View as has ended')])
    expect(await sql`select operation, method from access_log where operation = 'act_as_end'`).toEqual([{ operation: 'act_as_end', method: 'no_longer_allowed' }])
  })

  test('a tester with both grants who loses Act as is ended, and then only views', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await giveRole(priya.user!, VIEWER)
    await start(priya, meena.user)
    await sql`delete from has_role where parent = ${priya.user!} and role = ${ACTOR}`
    expect((await answer(send(priya, 'POST', '/api/save_row', { table: WORK, row: { title: 'x' } })))[0]).toBe(409)
    expect(await priya.get('/api/view_as')).toMatchObject({ may: true, mode: 'view', viewing: null })
    expect(await sql`select count(ended_at)::int as ended from act_as_session`).toEqual([{ ended: 1 }])
  })

  test('an acting session that runs out is ended on the record', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    await sql`update view_as_session set expires_at = now() - interval '1 second'`
    expect((await answer(priya.fetch('/api/whoami')))[0]).toBe(409)
    expect(await sql`select operation, method, scope like 'session act_%; ended %' as scoped from access_log where operation = 'act_as_end'`).toEqual([{ operation: 'act_as_end', method: 'expired', scoped: true }])
  })
})

describe('Act as: what the records say', () => {
  test('the Activity Log and the Access Log put what is done while acting under the tester', async () => {
    const as = { tester: 'psn_tester', person: 'psn_person', name: 'Person', acting: true, session: 'act_x' }
    await runViewingAs(as, async () => { await logActivity('psn_person', 'export'); await logAccess('psn_person', 'read', { table: 'ToDo', row_id: 'x' }) })
    expect(await sql`select "user", operation from activity_log where "user" = 'psn_tester'`).toEqual([{ user: 'psn_tester', operation: 'export (acting as psn_person)' }])
    expect(await sql`select "user", scope from access_log where "user" = 'psn_tester'`).toEqual([{ user: 'psn_tester', scope: 'acting as psn_person' }])
  })

  test('an email caused by a change made while acting says who really did it', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const as = { tester: priya.user!, person: meena.user!, name: 'Meena Leader', acting: true, session: 'act_x' }
    const queued = await runViewingAs(as, () => queueEmail({ to: 'arun@example.test', subject: 'Approval required', body: 'A row is waiting.' }))
    const plain = await queueEmail({ to: 'arun@example.test', subject: 'Approval required', body: 'A row is waiting.' })
    expect(await sql`select row_id, body from email_queue where row_id in ${sql([queued, plain])} order by length(body)`).toEqual([
      { row_id: plain, body: 'A row is waiting.' },
      { row_id: queued, body: 'A row is waiting.\n\nThis was done by Priya Tester, acting as Meena Leader.' }])
  })

  test('created by and last changed by carry the mark for whoever reads the row, until someone else changes it', async ({ admin, createUser }) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    const own = await make(meena, 'meena-own')
    await start(priya, meena.user)
    await make(priya, 'made-acting')
    const changed = await priya.post<Saved>('/api/save_row', { table: WORK, row: { row_id: 'meena-own', title: 'Changed while acting', updated_at: own.updated_at } })
    await priya.post('/api/table/Comment', { ref_table: WORK, ref_name: 'meena-own', content: 'Written while acting' })
    await exit(priya)
    await meena.post('/api/table/Comment', { ref_table: WORK, ref_name: 'meena-own', content: 'Written by Meena herself' })
    // A comment written while acting is the person's, by the tester; her own carries no mark.
    const { comments } = await meena.get<{ comments: { content: string; author_name: string; acting?: unknown }[] }>(`/api/activity/${WORK}/meena-own`)
    expect(comments.map((c) => [c.content, c.author_name, c.acting ?? null])).toEqual([
      ['Written while acting', 'Meena Leader', { tester: priya.user, tester_name: 'Priya Tester', person: meena.user, person_name: 'Meena Leader' }],
      ['Written by Meena herself', 'Meena Leader', null]])
    const marks = (client: TestClient, rows: unknown) => client.post<Record<string, Record<string, { tester_name: string; person_name: string }>>>('/api/acting_marks', { table: WORK, rows })
    const by = { tester: priya.user, tester_name: 'Priya Tester', person: meena.user, person_name: 'Meena Leader' }
    expect(await marks(meena, ['made-acting', 'meena-own', 'no-such-row'])).toEqual({ 'made-acting': { created: by, updated: by }, 'meena-own': { updated: by } })
    // Meena changes it herself: the last change is hers again; history keeps the mark (the scenario).
    await meena.post('/api/save_row', { table: WORK, row: { row_id: 'meena-own', title: 'Hers again', updated_at: changed.updated_at } })
    expect(await marks(meena, ['meena-own'])).toEqual({})
    // Rows the caller may not read say nothing; a malformed ask is refused.
    expect(await marks(arun, ['made-acting'])).toEqual({ 'made-acting': { created: by, updated: by } })
    const stranger = pinned(await createUser({ email: 'stranger@example.test', roles: [] }))
    expect(await stranger.post('/api/acting_marks', { table: WORK, rows: ['made-acting'] })).toEqual({})
    expect(await marks(meena, [])).toEqual({})
    expect((await answer(send(meena, 'POST', '/api/acting_marks', { table: WORK, rows: 'made-acting' })))[0]).toBe(417)
    expect((await answer(meena.fetch('/api/acting_marks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not json' })))[0]).toBe(417)
  })
})
