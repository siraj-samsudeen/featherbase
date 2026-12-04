// #1469: what an Act as session changed, and Undo. Every row changed while acting is kept with how
// it was before and after; Undo puts each back, newest first, and leaves alone (and names) any
// row someone has changed since. #1498: a row the session made is retired, never deleted.
import { afterEach, describe, expect } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { test } from './pg-test'
import { sql } from '../src/db'
import { tableRelation } from '../src/table-engine'
import { grantRole, makeTable } from './fixtures'
import { WORK, actAsWorld, answer, exit, pinned, removeActAsApps, send, start, withGridAndDecider } from './act-as-app'

afterEach(removeActAsApps)

type Saved = { row_id: string; updated_at: string }
type Change = { table: string; row: string; title: string; kind: string; person_name: string; changed: unknown[]; can_open: boolean; undone: boolean; skipped: string | null }
type Session = { session: string; tester_name: string; people: string[]; undone_at: string | null; undone_by_name: string | null; ended_at: string | null; changes: Change[] }
type Undone = { retired: number; restored: number; skipped: { table: string; row: string; title: string; reason: string }[]; already_undone: boolean }
const save = (client: TestClient, table: string, row: Record<string, unknown>) => client.post<Saved>('/api/save_row', { table, row })
const sessionOf = async (client: TestClient) => (await client.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
const undo = (client: TestClient, session: string) => client.post<Undone>(`/api/view_as/sessions/${session}/undo`, {})
const work = () => sql`select row_id, title, destination, updated_by from actionproof.work where retired_at is null order by row_id`
/** Rows Undo retired, with the reason they read. */
const retiredWork = () => sql`select row_id, retired_by, retired_reason from actionproof.work where retired_at is not null order by row_id`

/** A Table everyone may fill and empty, that keeps no history: a row of it can be deleted. */
async function shelfTable(admin: TestClient, extra: Record<string, unknown>[] = []) {
  await makeTable(admin, { name: 'Shelf Count', track_changes: false, columns: [{ column_name: 'note', column_type: 'Data' }, ...extra] })
  await grantRole(admin, { role: 'All', table: 'Shelf Count', can_read: true, can_create: true, can_write: true, can_delete: true })
  return tableRelation('Shelf Count')
}

describe('Act as: what a session changed', () => {
  test('the list shows each changed row in order, with what changed, to the tester and to a System Manager only', async ({ admin, createUser }) => {
    const { priya, ravi, meena, arun } = await actAsWorld(admin, createUser)
    const own = await save(meena, WORK, { row_id: 'meena-1', title: 'Count the shelf' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'meena-1', title: 'Count the shelf twice', updated_at: own.updated_at })
    await save(priya, WORK, { row_id: 'made', title: 'Made while acting' })
    const listed = await priya.get<Session>(`/api/view_as/sessions/${session}`)
    expect(listed).toMatchObject({ session, tester_name: 'Priya Tester', people: ['Meena Leader'], undone_at: null, ended_at: null })
    expect(listed.changes).toEqual([
      expect.objectContaining({ table: WORK, row: 'meena-1', title: 'meena-1', kind: 'changed', person_name: 'Meena Leader', changed: [['title', 'Count the shelf', 'Count the shelf twice']], can_open: true, undone: false, skipped: null }),
      expect.objectContaining({ table: WORK, row: 'made', kind: 'created', changed: [], can_open: true }),
    ])
    // After Exit a link opens as the tester, who cannot read Meena's rows.
    await exit(priya)
    const after = await priya.get<Session>(`/api/view_as/sessions/${session}`)
    expect(after.ended_at).not.toBeNull()
    expect(after.changes.map((c) => c.can_open)).toEqual([false, false])
    expect((await arun.get<Session>(`/api/view_as/sessions/${session}`)).changes).toHaveLength(2)
    for (const other of [meena, ravi]) {
      expect(await answer(other.fetch(`/api/view_as/sessions/${session}`))).toEqual([403, 'Only the tester of this session or a System Manager can see or undo it'])
      expect(await answer(send(other, 'POST', `/api/view_as/sessions/${session}/undo`, {}))).toEqual([403, 'Only the tester of this session or a System Manager can see or undo it'])
    }
    expect((await answer(priya.fetch('/api/view_as/sessions/act_nothing')))[0]).toBe(404)
    expect(await work()).toHaveLength(2)
  })
})

describe('Act as: the record outlives the row', () => {
  test('deleting a row permanently keeps what the session did to it, as the Access Log is kept', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'made', title: 'Made while acting' })
    await exit(priya)
    expect(await pinned(admin).post(`/api/table/${WORK}:purge`, { ids: ['made'], reason: 'Made by mistake in a test', confirm: true })).toMatchObject({ deleted: 1 })
    expect(await sql`select count(*)::int as n from version where ref_name = 'made'`).toEqual([{ n: 0 }])
    expect((await priya.get<Session>(`/api/view_as/sessions/${session}`)).changes).toEqual([expect.objectContaining({ row: 'made', kind: 'created', can_open: false })])
    // Undo finds the row gone, and says so.
    expect(await undo(priya, session)).toMatchObject({ retired: 0, restored: 0, skipped: [{ row: 'made', reason: 'It was deleted since.' }] })
  })
})

describe('Act as: Undo', () => {
  test('a changed row gets its values back, a created row is retired, a deleted row is restored; history and the log say so', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const shelf = await shelfTable(admin)
    const own = await save(meena, WORK, { row_id: 'meena-1', title: 'Count the shelf' })
    const kept = await save(meena, 'Shelf Count', { note: 'kept before the session' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    const once = await save(priya, WORK, { row_id: 'meena-1', title: 'Count the shelf twice', updated_at: own.updated_at })
    await save(priya, WORK, { row_id: 'meena-1', title: 'Count it three times', updated_at: once.updated_at })
    await save(priya, WORK, { row_id: 'made', title: 'Made while acting' })
    expect(await answer(send(priya, 'DELETE', `/api/table/Shelf Count/${kept.row_id}`))).toEqual([200, ''])
    await exit(priya)

    expect(await undo(priya, session)).toEqual({ retired: 1, restored: 2, skipped: [], already_undone: false })
    expect(await work()).toEqual([{ row_id: 'meena-1', title: 'Count the shelf', destination: null, updated_by: meena.user }])
    expect(await retiredWork()).toEqual([{ row_id: 'made', retired_by: priya.user, retired_reason: `Undone: Act as session ${session}` }])
    expect(await sql`select row_id, note, created_by from ${sql(shelf)}`).toEqual([{ row_id: kept.row_id, note: 'kept before the session', created_by: meena.user }])
    // The row is stamped anew, so a form opened before the undo knows it changed.
    const [{ moved }] = await sql`select updated_at > ${own.updated_at}::timestamptz as moved from actionproof.work`
    expect(moved).toBe(true)
    // History keeps every entry made while acting, and gains one that says what Undo put back.
    const history = await sql`select created_by, data from version where ref_table = ${WORK} and ref_name = 'meena-1' order by created_at`
    expect(history.map((v) => [v.created_by, Boolean(v.data.acting), v.data.undo ?? null, v.data.changed.filter((c: unknown[]) => c[0] === 'title')])).toEqual([
      [meena.user, true, null, [['title', 'Count the shelf', 'Count the shelf twice']]],
      [meena.user, true, null, [['title', 'Count the shelf twice', 'Count it three times']]],
      [priya.user, false, { session, by: priya.user, restored: false }, [['title', 'Count it three times', 'Count the shelf']]],
    ])
    const { versions } = await meena.get<{ versions: { author_name: string; data: { undo?: unknown } }[] }>(`/api/activity/${WORK}/meena-1`)
    expect(versions.at(-1)).toMatchObject({ author_name: 'Priya Tester', data: { undo: { session } } })
    // The row the session made is retired, and keeps its history: made while acting, then retired by the tester as herself.
    const made = await sql`select data from version where ref_table = ${WORK} and ref_name = 'made' order by created_at`
    expect(made.map((v) => [Boolean(v.data.acting), v.data.retirement ?? null])).toEqual([[true, null], [false, { action: 'retired', reason: `Undone: Act as session ${session}` }]])
    const listed = await priya.get<Session>(`/api/view_as/sessions/${session}`)
    expect(listed).toMatchObject({ undone_by_name: 'Priya Tester' })
    expect(listed.undone_at).not.toBeNull()
    expect(listed.changes.map((c) => [c.row, c.kind, c.undone])).toEqual([['meena-1', 'changed', true], ['meena-1', 'changed', true], ['made', 'created', true], [kept.row_id, 'deleted', true]])
    expect(await sql`select "user", reference_name, method, scope from access_log where operation = 'act_as_undo'`).toEqual([
      { user: priya.user, reference_name: priya.user, method: 'undo', scope: `session ${session}; 1 retired; 2 restored; 0 skipped` }])
    // A row put back is no longer marked as the tester's; a row the session made still says who really made it.
    expect(await meena.post('/api/acting_marks', { table: WORK, rows: ['meena-1', 'made'] })).toEqual({
      made: { created: { tester: priya.user, tester_name: 'Priya Tester', person: meena.user, person_name: 'Meena Leader' } } })

    // Undoing twice does nothing.
    expect(await undo(priya, session)).toEqual({ retired: 0, restored: 0, skipped: [], already_undone: true })
    expect(await sql`select count(*)::int as n from access_log where operation = 'act_as_undo'`).toEqual([{ n: 1 }])
    expect(await work()).toHaveLength(1)
    expect(await retiredWork()).toHaveLength(1)
  })

  test('a row changed since by someone else is left as it is and named; a System Manager can undo too, while the session runs', async ({ admin, createUser }) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    const one = await save(meena, WORK, { row_id: 'meena-1', title: 'One' })
    const two = await save(meena, WORK, { row_id: 'meena-2', title: 'Two' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    const changed = await save(priya, WORK, { row_id: 'meena-1', title: 'One, by the tester', updated_at: one.updated_at })
    await save(priya, WORK, { row_id: 'meena-2', title: 'Two, by the tester', updated_at: two.updated_at })
    await save(priya, WORK, { row_id: 'made', title: 'Made, then deleted by Meena' })
    // Meena, outside the session, changes one and deletes another.
    await save(meena, WORK, { row_id: 'meena-1', title: 'One, by Meena herself', updated_at: changed.updated_at })
    await sql`delete from version where ref_name = 'made'`
    await sql`delete from actionproof.work where row_id = 'made'`
    expect(await undo(arun, session)).toEqual({ retired: 0, restored: 1, already_undone: false, skipped: [
      { table: WORK, row: 'made', title: 'made', reason: 'It was deleted since.' },
      { table: WORK, row: 'meena-1', title: 'meena-1', reason: 'It was changed again since, outside this session.' }] })
    expect(await work()).toEqual([
      { row_id: 'meena-1', title: 'One, by Meena herself', destination: null, updated_by: meena.user },
      { row_id: 'meena-2', title: 'Two', destination: null, updated_by: meena.user }])
    const listed = await arun.get<Session>(`/api/view_as/sessions/${session}`)
    expect(listed.undone_by_name).toBe('Arun Manager')
    expect(listed.changes.map((c) => [c.row, c.undone, c.skipped])).toEqual([
      ['meena-1', false, 'It was changed again since, outside this session.'], ['meena-2', true, null], ['made', false, 'It was deleted since.']])
    expect(await sql`select scope from access_log where operation = 'act_as_undo'`).toEqual([{ scope: `session ${session}; 0 retired; 1 restored; 2 skipped` }])
  })

  test('rows an app action changed along the way are kept and undone too, and nothing is sent', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const source = await save(meena, WORK, { row_id: 'source', title: '37 units' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    expect(await answer(send(priya, 'POST', '/api/app_actions/actionproof/transform', { idempotencyKey: 'k1', payload: { source: 'source', updatedAt: source.updated_at } }))).toEqual([200, ''])
    expect((await priya.get<Session>(`/api/view_as/sessions/${session}`)).changes.map((c) => [c.table, c.kind])).toEqual([
      ['actionproof.destination', 'created'], [WORK, 'changed'], ['Comment', 'created']])
    const queued = await sql`select count(*)::int as n from email_queue`
    const notices = await sql`select count(*)::int as n from notification_log`
    expect(await undo(priya, session)).toMatchObject({ retired: 2, restored: 1, skipped: [] })
    expect(await work()).toEqual([{ row_id: 'source', title: '37 units', destination: null, updated_by: meena.user }])
    // The destination and the comment the action made are retired, not deleted.
    expect(await sql`select count(*)::int as n from actionproof.destination where retired_at is not null`).toEqual([{ n: 1 }])
    expect(await sql`select retired_reason from comment`).toEqual([{ retired_reason: `Undone: Act as session ${session}` }])
    expect(await sql`select count(*)::int as n from email_queue`).toEqual(queued)
    expect(await sql`select count(*)::int as n from notification_log`).toEqual(notices)
  })

  test('what Undo cannot put back is left alone and says why', async ({ admin, createUser }) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    const shelf = await shelfTable(admin, [{ column_name: 'code', column_type: 'Data', unique: true }])
    await makeTable(admin, { name: 'Shelf Line', kind: 'sub_table', columns: [{ column_name: 'item', column_type: 'Data' }] })
    await makeTable(admin, { name: 'Shelf Sheet', columns: [{ column_name: 'note', column_type: 'Data' }, { column_name: 'lines', column_type: 'Sub-table', row_table: 'Shelf Line' }] })
    await grantRole(admin, { role: 'All', table: ['Shelf Sheet', 'Shelf Line'], can_read: true, can_create: true, can_write: true })
    const coded = await save(meena, 'Shelf Count', { note: 'has a code', code: 'A-1' })
    const again = await save(meena, 'Shelf Count', { note: 'deleted, then made again' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'commented', title: 'Someone comments on this' })
    await save(priya, 'Shelf Sheet', { note: 'a sheet', lines: [{ item: 'one' }] })
    await send(priya, 'DELETE', `/api/table/Shelf Count/${coded.row_id}`)
    await send(priya, 'DELETE', `/api/table/Shelf Count/${again.row_id}`)
    await save(priya, WORK, { row_id: 'gone-table', title: 'Its Table goes' })
    await exit(priya)
    // Since then: a comment on the made row, the code taken by a new row, the deleted id made again, a Table gone.
    await save(pinned(arun), 'Comment', { ref_table: WORK, ref_name: 'commented', content: 'Arun asks about this' })
    await save(arun, 'Shelf Count', { note: 'took the code', code: 'A-1' })
    await sql`insert into ${sql(shelf)} (row_id, note) values (${again.row_id}, 'made again')`
    await sql`update act_as_change set ref_table = 'Shelf Gone' where ref_name = 'gone-table'`
    // The list still reads, a row of the Table that is gone as plain text.
    expect((await priya.get<Session>(`/api/view_as/sessions/${session}`)).changes.find((c) => c.table === 'Shelf Gone')).toMatchObject({ can_open: false, title: 'gone-table' })
    const { retired, restored, skipped } = await undo(priya, session)
    // #1498: a row with comments and a row with a grid are retired, keeping both.
    expect([retired, restored]).toEqual([2, 0])
    expect(Object.fromEntries(skipped.map((s) => [s.table, s.reason]))).toEqual({
      'Shelf Gone': 'Its Table is no longer there, or is kept outside Featherbase.',
      'Shelf Count': expect.stringMatching(/^(A row with this id was made again since\.|It could not be put back: .*)$/),
    })
    expect(skipped.filter((s) => s.table === 'Shelf Count').map((s) => s.reason).sort()).toEqual([
      'A row with this id was made again since.', expect.stringContaining('It could not be put back: ')])
    // Nothing was overwritten or removed.
    expect(await sql`select note from ${sql(shelf)} order by note`).toEqual([{ note: 'made again' }, { note: 'took the code' }])
    expect(await sql`select count(*)::int as n from actionproof.work`).toEqual([{ n: 2 }])
    expect(await sql`select row_id from actionproof.work where retired_at is not null`).toEqual([{ row_id: 'commented' }])
    expect(await sql`select count(*)::int as n from comment where retired_at is null`).toEqual([{ n: 1 }])
  })
})

// The security review's findings (#1469).
describe('Act as: Undo never takes back what someone else did', () => {
  test('a change someone else made between two of the session\'s changes to one row stays; only the later one is put back', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const own = await save(meena, WORK, { row_id: 'meena-1', title: 'A' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    const first = await save(priya, WORK, { row_id: 'meena-1', title: 'B', updated_at: own.updated_at })
    // Meena herself, outside the session.
    const hers = await save(meena, WORK, { row_id: 'meena-1', title: 'C', updated_at: first.updated_at })
    await save(priya, WORK, { row_id: 'meena-1', title: 'D', updated_at: hers.updated_at })
    await exit(priya)
    await undo(priya, session)
    // The session's last change is taken back to what Meena wrote; her own change is not undone to the session's A.
    expect(await work()).toEqual([expect.objectContaining({ row_id: 'meena-1', title: 'C' })])
    const listed = await priya.get<Session>(`/api/view_as/sessions/${session}`)
    expect(listed.changes.map((c) => [c.undone, c.skipped])).toEqual([
      [false, 'Someone else changed this row between two of the session\'s changes, so the earlier one is left.'], [true, null]])
  })

  test('Undo during a session still running moves it to a new session, so what is done next can be undone too', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'one', title: 'One' })
    expect(await undo(priya, session)).toMatchObject({ retired: 1, restored: 0, already_undone: false })
    // Still acting as her, under a new session; the undone one is closed.
    const next = await sessionOf(priya)
    expect(next).not.toBe(session)
    expect((await priya.get<Session>(`/api/view_as/sessions/${session}`)).ended_at).not.toBeNull()
    await save(priya, WORK, { row_id: 'two', title: 'Two' })
    expect((await priya.get<Session>(`/api/view_as/sessions/${next}`)).changes).toHaveLength(1)
    await exit(priya)
    expect(await undo(priya, next)).toMatchObject({ retired: 1, restored: 0, already_undone: false })
    expect(await work()).toEqual([])
    // Undo is the tester's own act, though she was still acting: the retirements are not changes of the new session.
    expect(await retiredWork()).toEqual([expect.objectContaining({ row_id: 'one', retired_by: priya.user }), expect.objectContaining({ row_id: 'two', retired_by: priya.user })])
    expect((await priya.get<Session>(`/api/view_as/sessions/${next}`)).changes).toHaveLength(1)
  })
})

describe('Act as: retiring a row', () => {
  test('the history entry of a row retired while acting carries the mark', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await makeTable(admin, { name: 'Shelf Label', columns: [{ column_name: 'note', column_type: 'Data' }] })
    await grantRole(admin, { role: 'All', table: 'Shelf Label', can_read: true, can_create: true, can_write: true, can_delete: true })
    const label = await save(meena, 'Shelf Label', { note: 'old label' })
    await start(priya, meena.user)
    expect((await answer(send(priya, 'POST', `/api/table/Shelf Label/${label.row_id}:retire`, { reason: 'No longer used' })))[0]).toBe(200)
    const [entry] = await sql`select data from version where ref_table = 'Shelf Label' and ref_name = ${label.row_id} and data ? 'retirement'`
    expect(entry.data.acting).toMatchObject({ tester: priya.user, person: meena.user })
  })
})

// The review of #1496/#1498 (Fable, 02-Dec-2026).
describe('Act as: review findings', () => {
  test('marks are read on a Table whose rows cannot be retired', async ({ admin, createUser }) => {
    await actAsWorld(admin, createUser)
    expect(await admin.post('/api/acting_marks', { table: 'Table', rows: ['Person'] })).toEqual({})
    expect(await admin.post('/api/row_people', { table: 'Table', rows: ['Person'], columns: ['created_by', 'updated_by'] })).toEqual({ Person: expect.any(Object) })
    expect(await answer(send(admin, 'POST', '/api/row_people', { table: 'Table', rows: ['Person'], columns: ['retired_by'] }))).toEqual([417, 'retired_by is not a column of Table that names a person'])
  })

  test('a person deciding again themself is not marked as the tester', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser, withGridAndDecider)
    const decidedBy = async () => (await pinned(admin).post<Record<string, Record<string, { acting?: unknown }>>>('/api/row_people', { table: WORK, rows: ['meena-1'], columns: ['decided_by'] }))['meena-1']?.decided_by
    let row = await save(meena, WORK, { row_id: 'meena-1', title: 'One' })
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    row = await save(priya, WORK, { row_id: 'meena-1', decided_by: meena.user, updated_at: row.updated_at })
    await exit(priya)
    expect(await decidedBy()).toMatchObject({ acting: { tester: expect.objectContaining({ id: priya.user }) } })
    // Meena clears it and decides again herself.
    row = await save(meena, WORK, { row_id: 'meena-1', decided_by: null, updated_at: row.updated_at })
    row = await save(meena, WORK, { row_id: 'meena-1', decided_by: meena.user, updated_at: row.updated_at })
    expect((await decidedBy())!.acting).toBeUndefined()
    // Undone instead: Meena's own decision after it is hers alone.
    const other = await save(meena, WORK, { row_id: 'meena-2', title: 'Two' })
    await start(priya, meena.user)
    const second = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'meena-2', decided_by: meena.user, updated_at: other.updated_at })
    await exit(priya)
    expect(await undo(priya, second)).toMatchObject({ restored: 1 })
    const [fresh] = await sql`select updated_at from actionproof.work where row_id = 'meena-2'`
    await save(meena, WORK, { row_id: 'meena-2', decided_by: meena.user, updated_at: new Date(fresh!.updated_at as string).toISOString() })
    expect((await pinned(admin).post<Record<string, Record<string, { acting?: unknown }>>>('/api/row_people', { table: WORK, rows: ['meena-2'], columns: ['decided_by'] }))['meena-2']!.decided_by!.acting).toBeUndefined()
    expect(session).not.toBe(second)
  })

  test('a row whose retire is refused is left whole: its later changes are not taken back either', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    const made = await save(priya, WORK, { row_id: 'keep', title: 'Keep me' })
    await save(priya, WORK, { row_id: 'keep', title: 'Other', updated_at: made.updated_at })
    await exit(priya)
    expect(await undo(priya, session)).toEqual({ retired: 0, restored: 0, already_undone: false, skipped: [{ table: WORK, row: 'keep', title: 'keep', reason: 'A row titled Keep me stays' }] })
    expect(await sql`select title, retired_at from actionproof.work`).toEqual([{ title: 'Other', retired_at: null }])
    expect((await priya.get<Session>(`/api/view_as/sessions/${session}`)).changes.map((c) => [c.kind, c.undone, c.skipped])).toEqual([
      ['created', false, 'A row titled Keep me stays'], ['changed', false, 'A row titled Keep me stays']])
  })

  test('a row the session made and deleted is not brought back', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const shelf = await shelfTable(admin)
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    const made = await save(priya, 'Shelf Count', { note: 'made and deleted' })
    expect(await answer(send(priya, 'DELETE', `/api/table/Shelf Count/${made.row_id}`))).toEqual([200, ''])
    await exit(priya)
    expect(await undo(priya, session)).toEqual({ retired: 0, restored: 0, skipped: [], already_undone: false })
    expect(await sql`select count(*)::int as n from ${sql(shelf)}`).toEqual([{ n: 0 }])
  })
})

// #1496: who is named on rows, for every screen; and the corners of Undo the full suite measures.
describe('Act as: row_people and Undo, at the edges', () => {
  test('row_people refuses a malformed request, and names nobody on rows nobody may read or with no one in a column', async ({ admin, createUser }) => {
    const { meena, ravi } = await actAsWorld(admin, createUser, withGridAndDecider)
    await save(meena, WORK, { row_id: 'meena-1', title: 'One' })
    expect((await answer(send(admin, 'POST', '/api/row_people', { table: WORK, rows: 'meena-1', columns: ['created_by'] })))[0]).toBe(417)
    expect((await answer(send(admin, 'POST', '/api/row_people', { table: WORK, rows: ['meena-1'], columns: [] })))[0]).toBe(417)
    expect((await answer(admin.fetch('/api/row_people', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not json' })))[0]).toBe(417)
    expect(await pinned(admin).post('/api/row_people', { table: WORK, rows: [], columns: ['created_by'] })).toEqual({})
    // Ravi reads only his own rows; decided_by is empty on Meena's.
    expect(await ravi.post('/api/row_people', { table: WORK, rows: ['meena-1'], columns: ['created_by'] })).toEqual({})
    expect(await pinned(admin).post('/api/row_people', { table: WORK, rows: ['meena-1'], columns: ['created_by', 'decided_by'] }))
      .toEqual({ 'meena-1': { created_by: expect.objectContaining({ id: meena.user, name: 'Meena Leader' }) } })
  })

  test('a made row of a Table whose rows cannot be retired is left, and says so', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    const session = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'made', title: 'Made while acting' })
    await exit(priya)
    // As if the session had made a Permission row (a Table rows of which are never retired), as it stands now.
    const [grant] = await sql`select row_id, updated_at from permission limit 1`
    await sql`update act_as_change set ref_table = 'Permission', ref_name = ${String(grant!.row_id)},
      after = jsonb_set(after, '{updated_at}', to_jsonb(${new Date(grant!.updated_at as string).toISOString()}::text)) where session = ${session}`
    expect(await undo(priya, session)).toMatchObject({ retired: 0, skipped: [{ table: 'Permission', reason: 'Its Table\'s rows cannot be retired, and Undo never deletes.' }] })
  })

  test('the team feed names the tester of a change made while acting', async ({ admin, createUser }) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await start(priya, meena.user)
    await save(priya, WORK, { row_id: 'made', title: 'Made while acting' })
    await exit(priya)
    const { items } = await pinned(admin).get<{ items: { kind: string; label: string; who_name: string; acting?: { tester_name: string } }[] }>('/api/activity_feed?scope=team')
    expect(items.find((i) => i.kind === 'change' && i.label === 'made')).toMatchObject({ who_name: 'Meena Leader', acting: { tester_name: 'Priya Tester' } })
  })
})

// #1508: the tester's own sessions, so a change made before an Exit can be found and undone.
describe('Act as: your sessions', () => {
  test('today\'s by default, newest first, each with its changes and people; every one with all; never anyone else\'s', async ({ admin, createUser }) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    type Mine = { sessions: { id: string; changes: number; people: string[]; undone_at: string | null }[] }
    await start(priya, meena.user)
    const first = await sessionOf(priya)
    await save(priya, WORK, { row_id: 'one', title: 'One' })
    await exit(priya)
    await start(priya, meena.user)
    const second = await sessionOf(priya)
    await exit(priya)
    await start(priya, meena.user)
    const old = await sessionOf(priya)
    await exit(priya)
    await sql`update act_as_session set started_at = now() - interval '3 days' where id = ${old}`
    // A test runs in one transaction, where now() is one instant: the two of today start a minute apart, as two requests would.
    await sql`update act_as_session set started_at = now() - interval '2 minutes' where id = ${first}`
    await sql`update act_as_session set started_at = now() - interval '1 minute' where id = ${second}`
    expect((await priya.get<Mine>('/api/view_as/sessions')).sessions).toEqual([
      expect.objectContaining({ id: second, changes: 0, people: [] }),
      expect.objectContaining({ id: first, changes: 1, people: ['Meena Leader'], undone_at: null })])
    expect((await priya.get<Mine>('/api/view_as/sessions?all=1')).sessions.map((s) => s.id)).toEqual([second, first, old])
    // A System Manager sees their own here, not Priya's.
    expect((await arun.get<Mine>('/api/view_as/sessions?all=1')).sessions).toEqual([])
  })
})
