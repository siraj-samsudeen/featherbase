// #1469: Act as, as its spec promises it (openspec act-as). The write paths, one by one, are in
// test/act-as.test.ts; the bar and the button in apps/web/test/scenarios/act-as.test.tsx.
import { afterEach, describe, expect } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { test } from '../pg-test'
import { scenarioFor } from '../scenario'
import { sql } from '../../src/db'
import { ACTOR, VIEW_ONLY, WORK, actAsWorld, answer, exit, removeActAsApps, send, start, withGridAndDecider } from '../act-as-app'

const scenario = scenarioFor(test, 'act-as')
afterEach(removeActAsApps)

type Saved = { row_id: string; updated_at: string; title: string }
const make = (client: TestClient, row_id: string, title: string) => client.post<Saved>('/api/save_row', { table: WORK, row: { row_id, title } })
const retitle = (client: TestClient, row: Saved, title: string) => send(client, 'PATCH', `/api/table/${WORK}/${row.row_id}`, { title, updated_at: row.updated_at })
const titleOf = async (row_id: string) => (await sql`select title, updated_by from actionproof.work where row_id = ${row_id}`)[0]
type Activity = { versions: { created_by: string; author_name: string; data: { changed: unknown[]; acting?: { tester_name: string; person_name: string } } }[] }

describe('act-as', () => {
  scenario('The change is the person\'s', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    let row!: Saved
    await step('Priya may act as others, and Meena can change her own work', async () => { row = await make(meena, 'meena-1', 'Count the shelf') })
    await step('Priya acts as Meena and changes one of Meena\'s rows', async () => {
      expect(await answer(start(priya, meena.user))).toEqual([200, ''])
      expect(await answer(retitle(priya, row, 'Count the shelf twice'))).toEqual([200, ''])
    })
    await step('the row is changed, and it reads as changed by Meena', async () => {
      expect(await titleOf('meena-1')).toEqual({ title: 'Count the shelf twice', updated_by: meena.user })
    })
  })

  scenario('What the person cannot do is refused', async ({ admin, createUser }, step) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    let row!: Saved
    await step('Priya may act as others, and Meena can change only her own work', async () => { row = await make(arun, 'arun-1', 'Arun\'s own') })
    let refused!: readonly [number, string]
    await step('Priya acts as Meena and changes a row that is someone else\'s', async () => {
      await start(priya, meena.user)
      refused = await answer(retitle(priya, row, 'Taken over'))
    })
    await step('it is refused, and the row is as it was', async () => {
      expect(refused[0]).toBe(403)
      expect(await titleOf('arun-1')).toEqual({ title: 'Arun\'s own', updated_by: arun.user })
      expect(await sql`select count(*)::int as n from act_as_change`).toEqual([{ n: 0 }])
    })
  })

  scenario('History names both people', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    let row!: Saved
    await step('Priya, acting as Meena, changed one of Meena\'s rows', async () => {
      row = await make(meena, 'meena-1', 'Count the shelf')
      await start(priya, meena.user)
      row = await (await retitle(priya, row, 'Count the shelf twice')).json() as Saved
      await exit(priya)
    })
    await step('Meena later changes the same row herself', async () => {
      expect(await answer(retitle(meena, row, 'Count the shelf three times'))).toEqual([200, ''])
    })
    await step('the row\'s history shows the first change as Meena\'s, by Priya acting as her, and the second as Meena\'s alone', async () => {
      const { versions } = await meena.get<Activity>(`/api/activity/${WORK}/meena-1`)
      expect(versions.map((v) => [v.created_by, v.author_name, v.data.acting ?? null])).toEqual([
        [meena.user, 'Meena Leader', expect.objectContaining({ tester_name: 'Priya Tester', person_name: 'Meena Leader' })],
        [meena.user, 'Meena Leader', null],
      ])
    })
  })

  scenario('The mark cannot be left out', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const row = await make(meena, 'meena-1', 'Count the shelf')
    await step('Priya is acting as Meena', async () => { await start(priya, meena.user) })
    await step('Priya sends a change that claims no one was acting', async () => {
      const sent = await priya.fetch(`/api/table/${WORK}/meena-1`, { method: 'PATCH',
        headers: { 'content-type': 'application/json', 'X-Featherbase-Acting': 'false', 'X-Featherbase-Tester': meena.user! },
        body: JSON.stringify({ title: 'Unmarked?', updated_at: row.updated_at, updated_by: priya.user, created_by: priya.user }) })
      expect(await answer(Promise.resolve(sent))).toEqual([200, ''])
    })
    await step('the change is still marked as made by Priya acting as Meena', async () => {
      expect(await sql`select tester, person, kind from act_as_change where ref_name = 'meena-1'`).toEqual([{ tester: priya.user, person: meena.user, kind: 'changed' }])
      const [version] = await sql`select created_by, data->'acting' as acting from version where ref_table = ${WORK} and ref_name = 'meena-1'`
      expect(version).toMatchObject({ created_by: meena.user, acting: { tester: priya.user, person: meena.user } })
      expect((await titleOf('meena-1'))!.updated_by).toBe(meena.user)
    })
  })

  scenario('A viewer\'s change is refused', async ({ admin, createUser }, step) => {
    const { ravi, meena } = await actAsWorld(admin, createUser)
    const row = await make(meena, 'meena-1', 'Count the shelf')
    await step('Ravi may view as others but not act as them', async () => {
      expect(await ravi.get('/api/view_as')).toMatchObject({ may: true, mode: 'view' })
    })
    let refused!: readonly [number, string]
    await step('Ravi views as Meena and tries to change one of Meena\'s rows', async () => {
      expect(await answer(start(ravi, meena.user))).toEqual([200, ''])
      refused = await answer(retitle(ravi, row, 'Changed by a viewer'))
    })
    await step('it is refused as read-only, and the row is as it was', async () => {
      expect(refused).toEqual([403, expect.stringContaining(VIEW_ONLY)])
      expect(await titleOf('meena-1')).toEqual({ title: 'Count the shelf', updated_by: meena.user })
    })
  })

  scenario('Roles cannot be changed while acting', async ({ admin, createUser }, step) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    await step('Priya, a System Manager who may act as others, is acting as Arun, another System Manager', async () => {
      await sql`insert into has_role (row_id, parent, parenttype, parentfield, role) values ('priya-sm', ${priya.user!}, 'Person', 'roles', 'System Manager')`
      expect(await answer(start(priya, arun.user))).toEqual([200, ''])
    })
    let refused!: readonly [number, string]
    await step('Priya gives Meena a role', async () => {
      refused = await answer(send(priya, 'POST', '/api/save_row', { table: 'Person', row: { row_id: meena.user, roles: [{ role: 'All' }, { role: 'System Manager' }] } }))
    })
    await step('it is refused, and Meena\'s roles are as they were', async () => {
      expect(refused).toEqual([403, 'Person rows cannot be changed while acting as someone'])
      expect((await sql`select role from has_role where parent = ${meena.user!} order by role`).map((r) => r.role)).toEqual(['All'])
    })
  })

  scenario('A System Manager is not acted as by someone who is not one', async ({ admin, createUser }, step) => {
    const { priya, arun } = await actAsWorld(admin, createUser)
    await step('Priya may act as others and is not a System Manager', async () => {
      expect(await priya.get('/api/view_as')).toMatchObject({ may: true, mode: 'act' })
    })
    let refused!: readonly [number, string]
    await step('Priya chooses Arun, a System Manager, to act as', async () => { refused = await answer(start(priya, arun.user)) })
    await step('it is refused, and Priya stays herself', async () => {
      expect(refused).toEqual([403, 'Only a System Manager can act as a System Manager'])
      expect((await priya.get<{ row_id: string }>('/api/whoami')).row_id).toBe(priya.user)
    })
  })

  scenario('The grant is taken away mid-session', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    const row = await make(meena, 'meena-1', 'Count the shelf')
    await step('Priya is acting as Meena', async () => { await start(priya, meena.user) })
    let refused!: readonly [number, string]
    await step('a System Manager takes Priya\'s grant away and Priya changes one of Meena\'s rows', async () => {
      await sql`delete from has_role where parent = ${priya.user!} and role = ${ACTOR}`
      refused = await answer(retitle(priya, row, 'After the grant went'))
    })
    await step('the change is not made, and Priya is herself again', async () => {
      expect(refused).toEqual([409, expect.stringContaining('View as has ended')])
      expect(await titleOf('meena-1')).toEqual({ title: 'Count the shelf', updated_by: meena.user })
      expect((await priya.get<{ row_id: string }>('/api/whoami')).row_id).toBe(priya.user)
      expect(await priya.get('/api/view_as')).toEqual({ may: false })
    })
  })

  scenario('The log names both people', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await step('Priya may act as others')
    await step('Priya acts as Meena and then stops', async () => { await start(priya, meena.user); await exit(priya) })
    await step('the access log shows Priya started and ended acting as Meena', async () => {
      const logged = await sql`select "user", operation, ref_table, reference_name, method from access_log where operation like 'act_as_%' order by created_at, operation desc`
      expect(logged).toEqual([
        { user: priya.user, operation: 'act_as_start', ref_table: 'Person', reference_name: meena.user, method: 'act_as' },
        { user: priya.user, operation: 'act_as_end', ref_table: 'Person', reference_name: meena.user, method: 'exit' },
      ])
    })
  })

  /** Priya, acting as Meena, retitles Meena's row and leaves; the session and the row as it then is. */
  async function sessionWithOneChange(priya: TestClient, meena: TestClient) {
    const row = await make(meena, 'meena-1', 'Count the shelf')
    await start(priya, meena.user)
    const { viewing } = await priya.get<{ viewing: { session: string } }>('/api/view_as')
    const changed = await (await retitle(priya, row, 'Count the shelf twice')).json() as Saved
    await exit(priya)
    return { session: viewing.session, changed }
  }
  type Undone = { restored: number; skipped: { row: string; reason: string }[] }

  scenario('Undo puts the row back', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    let session!: string
    await step('Priya, acting as Meena, changed one of Meena\'s rows', async () => { ({ session } = await sessionWithOneChange(priya, meena)) })
    await step('Priya undoes the session', async () => {
      expect(await priya.post<Undone>(`/api/view_as/sessions/${session}/undo`, {})).toMatchObject({ restored: 1, skipped: [] })
    })
    await step('the row is as it was before, and its history says Priya undid the change', async () => {
      expect(await titleOf('meena-1')).toEqual({ title: 'Count the shelf', updated_by: meena.user })
      const { versions } = await meena.get<{ versions: { author_name: string; data: { undo?: unknown; changed: unknown[] } }[] }>(`/api/activity/${WORK}/meena-1`)
      expect(versions.at(-1)).toMatchObject({ author_name: 'Priya Tester', data: { undo: { session }, changed: [['title', 'Count the shelf twice', 'Count the shelf']] } })
    })
  })

  scenario('A row changed since is left alone', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    let session!: string
    await step('Priya, acting as Meena, changed one of Meena\'s rows, and Meena has changed it again herself', async () => {
      const made = await sessionWithOneChange(priya, meena)
      session = made.session
      expect(await answer(retitle(meena, made.changed, 'Hers again'))).toEqual([200, ''])
    })
    let undone!: Undone
    await step('Priya undoes the session', async () => { undone = await priya.post<Undone>(`/api/view_as/sessions/${session}/undo`, {}) })
    await step('the row keeps Meena\'s own change, and Priya is told it was left as it is', async () => {
      expect(await titleOf('meena-1')).toEqual({ title: 'Hers again', updated_by: meena.user })
      expect(undone).toMatchObject({ restored: 0, skipped: [{ row: 'meena-1', reason: 'It was changed again since, outside this session.' }] })
    })
  })

  scenario('Someone else cannot undo it', async ({ admin, createUser }, step) => {
    const { priya, ravi, meena } = await actAsWorld(admin, createUser)
    let session!: string
    await step('Priya, acting as Meena, changed one of Meena\'s rows', async () => { ({ session } = await sessionWithOneChange(priya, meena)) })
    let refused!: readonly [number, string]
    await step('Ravi, who is neither the tester nor a System Manager, tries to undo the session', async () => {
      refused = await answer(send(ravi, 'POST', `/api/view_as/sessions/${session}/undo`, {}))
    })
    await step('it is refused, and the row is as the session left it', async () => {
      expect(refused).toEqual([403, 'Only the tester of this session or a System Manager can see or undo it'])
      expect(await titleOf('meena-1')).toEqual({ title: 'Count the shelf twice', updated_by: meena.user })
    })
  })

  scenario('A mention made while acting', async ({ admin, createUser }, step) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser)
    await make(meena, 'meena-1', 'Count the shelf')
    await step('Priya is acting as Meena', async () => { await start(priya, meena.user) })
    await step('Priya mentions Arun in a comment on one of Meena\'s rows', async () => {
      expect(await answer(send(priya, 'POST', '/api/table/Comment', { ref_table: WORK, ref_name: 'meena-1', content: 'Please look, @[Arun Manager]' }))).toEqual([201, ''])
    })
    await step('Arun\'s notice says Priya, acting as Meena, mentioned him', async () => {
      expect(await sql`select for_user, subject, created_by from notification_log`).toEqual([
        { for_user: arun.user, subject: 'Priya Tester, acting as Meena Leader, mentioned you in a comment', created_by: meena.user }])
    })
  })

  scenario('A decision names both people', async ({ admin, createUser }, step) => {
    const { priya, meena, arun } = await actAsWorld(admin, createUser, withGridAndDecider)
    let row!: Saved
    await step('a row whose "decided by" names a person', async () => { row = await make(meena, 'meena-1', 'Count the shelf') })
    await step('Priya, acting as Meena, decided it', async () => {
      await start(priya, meena.user)
      expect(await answer(send(priya, 'PATCH', `/api/table/${WORK}/meena-1`, { decided_by: meena.user, updated_at: row.updated_at }))).toEqual([200, ''])
      await exit(priya)
    })
    let named!: Record<string, Record<string, { id: string; name: string; acting?: { tester: { id: string; name: string } } }>>
    await step('anyone who may read the row asks who decided it', async () => {
      named = await arun.post('/api/row_people', { table: WORK, rows: ['meena-1'], columns: ['created_by', 'decided_by'] })
    })
    await step('the platform answers Meena, by Priya acting as her', async () => {
      expect(named['meena-1']).toEqual({
        created_by: expect.objectContaining({ id: meena.user, name: 'Meena Leader' }),
        decided_by: expect.objectContaining({ id: meena.user, name: 'Meena Leader', acting: { tester: expect.objectContaining({ id: priya.user, name: 'Priya Tester' }) } }),
      })
      expect(named['meena-1']!.created_by!.acting).toBeUndefined()
    })
  })

  scenario('A row the session made is retired with its grid', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser, withGridAndDecider)
    let session!: string
    await step('Priya, acting as Meena, made a row with two lines in its grid', async () => {
      await start(priya, meena.user)
      session = (await priya.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
      await priya.post('/api/save_row', { table: WORK, row: { row_id: 'made', title: 'Two reasons', lines: [{ item: 'one' }, { item: 'two' }] } })
      await exit(priya)
    })
    let undone!: { retired: number; restored: number }
    await step('Priya undoes the session', async () => { undone = await priya.post(`/api/view_as/sessions/${session}/undo`, {}) })
    await step('the row is retired with its lines, its history is kept, and Priya is told 1 row was retired', async () => {
      expect(await sql`select retired_by, retired_reason from actionproof.work where row_id = 'made'`).toEqual([{ retired_by: priya.user, retired_reason: `Undone: Act as session ${session}` }])
      expect(await sql`select item from actionproof.work_line where parent = 'made' order by position`).toEqual([{ item: 'one' }, { item: 'two' }])
      expect(await meena.get<{ data: unknown[] }>(`/api/table/${WORK}?fields=${encodeURIComponent('["row_id"]')}`)).toMatchObject({ data: [] })
      expect(await sql`select count(*)::int as n from version where ref_name = 'made'`).toEqual([{ n: 2 }])
      expect(undone).toMatchObject({ retired: 1, restored: 0 })
    })
  })

  scenario('A changed row gets its grid back', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser, withGridAndDecider)
    let session!: string
    await step('Priya, acting as Meena, changed one of Meena\'s rows and replaced the lines in its grid', async () => {
      const own = await meena.post<Saved>('/api/save_row', { table: WORK, row: { row_id: 'meena-1', title: 'Before', lines: [{ item: 'kept' }, { item: 'also kept' }] } })
      await start(priya, meena.user)
      session = (await priya.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
      expect(await answer(send(priya, 'PATCH', `/api/table/${WORK}/meena-1`, { title: 'After', lines: [{ item: 'new' }], updated_at: own.updated_at }))).toEqual([200, ''])
      expect(await sql`select item from actionproof.work_line where parent = 'meena-1'`).toEqual([{ item: 'new' }])
      await exit(priya)
    })
    let undone!: { retired: number; restored: number }
    await step('Priya undoes the session', async () => { undone = await priya.post(`/api/view_as/sessions/${session}/undo`, {}) })
    await step('the row and its lines are as they were before', async () => {
      expect(undone).toMatchObject({ retired: 0, restored: 1, skipped: [] })
      expect(await titleOf('meena-1')).toEqual({ title: 'Before', updated_by: meena.user })
      expect(await sql`select item from actionproof.work_line where parent = 'meena-1' order by position`).toEqual([{ item: 'kept' }, { item: 'also kept' }])
    })
  })

  scenario('The Table\'s own rule can refuse', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    let session!: string
    await step('Priya, acting as Meena, made a row of a Table whose rules refuse to retire it', async () => {
      await start(priya, meena.user)
      session = (await priya.get<{ viewing: { session: string } }>('/api/view_as')).viewing.session
      await make(priya, 'keep', 'Keep me')
      await exit(priya)
    })
    let undone!: { retired: number; skipped: { row: string; reason: string }[] }
    await step('Priya undoes the session', async () => { undone = await priya.post(`/api/view_as/sessions/${session}/undo`, {}) })
    await step('the row is left, and Priya is told the Table\'s reason', async () => {
      expect(undone).toMatchObject({ retired: 0, skipped: [{ row: 'keep', reason: 'A row titled Keep me stays' }] })
      expect(await sql`select retired_at from actionproof.work where row_id = 'keep'`).toEqual([{ retired_at: null }])
    })
  })
})
