// request-log's fenced scenarios (#1468). The `barproof` app refuses a note saying "over the cap"; the Team Leader,
// the tester and every row are made up.
import { afterEach, describe, expect } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { test } from '../pg-test'
import { scenarioFor } from '../scenario'
import { sql } from '../../src/db'
import { drainJobs, enqueue, registerJob } from '../../src/jobs'
import { PAGE_HEADER, REQUEST_TRAIL_PATH, STARTED_BY_HEADER, STARTED_FROM_HEADER, STARTED_LABEL_HEADER } from 'shared'
import { purgeRequestLog, REQUEST_ID_HEADER } from '../../src/request-log'
import { connectAgent, issueToken } from '../agent-driver'
import { expectRefused, expectStatus } from '../fixtures'
import { NOTE, REFUSAL, askRead, installed, recordsOf, removeLogProof, saveNote, type LogRow } from '../request-log-app'

const scenario = scenarioFor(test, 'request-log')
afterEach(removeLogProof)

const LOG = `/api/table/${encodeURIComponent('Request Log')}`
const search = async (client: TestClient, filters: unknown[]) =>
  (await client.get<{ data: LogRow[] }>(`${LOG}?${new URLSearchParams({ filters: JSON.stringify(filters), fields: JSON.stringify(['person', 'kind', 'outcome', 'ref_row', 'message']), order_by: 'started_at asc' })}`)).data
const refusedSave = { kind: 'save', outcome: 'refused', ref_table: NOTE, ref_row: 'n-1468', message: REFUSAL, error_type: 'ValidationError', http_status: 417, method: 'POST', path: '/api/save_row' }

describe('request-log', () => {
  scenario("An app's read names who asked", async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    await step('an app with a read called "yes"', async () => { people = await installed(admin, createUser) })
    await step('a made-up Team Leader who may use the app')
    await step('the Team Leader\'s page asks the app for "yes"', async () => { await expectStatus(await askRead(people.leader, 'yes'), 200) })
    await step('the Request Log has a record naming the Team Leader, the read "barproof.yes" and the result "ok"', async () =>
      expect(await recordsOf(people.leader.user!)).toEqual([expect.objectContaining({
        person: people.leader.user, person_name: 'Made-up Team Leader', kind: 'app_read', operation: 'barproof.yes', outcome: 'ok', http_status: 200, message: null,
      })]))
  })

  scenario('A refused save says who, which row and why', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    let answer!: Response
    await step('an app that refuses a note saying "over the cap"', async () => { people = await installed(admin, createUser) })
    await step('a made-up Team Leader who may use the app')
    await step('the Team Leader saves note "n-1468" saying "over the cap"', async () => { answer = await saveNote(people.leader, 'n-1468', 'over the cap') })
    await step('the save is refused saying "This note is over the cap"', async () => {
      await expectStatus(answer, 417)
      expect(await answer.json()).toEqual({ error: { type: 'ValidationError', message: REFUSAL } })
    })
    await step('the note is not saved', async () => expect(await sql`select 1 from barproof.note where row_id = 'n-1468'`).toHaveLength(0))
    await step('the Request Log has a record naming the Team Leader, the note\'s Table, row "n-1468", the result "refused" and that message', async () =>
      expect(await recordsOf(people.leader.user!)).toEqual([expect.objectContaining({ person: people.leader.user, person_name: 'Made-up Team Leader', ...refusedSave })]))
  })

  scenario('A read and a refused save from one click carry its id', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    const answers: Response[] = []
    await step('an app that refuses a note saying "over the cap"', async () => { people = await installed(admin, createUser) })
    await step('a made-up Team Leader who may use the app')
    await step('one click on the page "/barproof/notes" asks the app for "yes" and saves note "n-1468" saying "over the cap"', async () => {
      const click = { [STARTED_FROM_HEADER]: 'click-1468', [PAGE_HEADER]: '/barproof/notes' }
      answers.push(await askRead(people.leader, 'yes', click), await saveNote(people.leader, 'n-1468', 'over the cap', click))
    })
    let records: LogRow[] = []
    await step('both records carry that click\'s id and the page "/barproof/notes"', async () => {
      records = await recordsOf(people.leader.user!)
      expect(records.map((r) => [r.kind, r.outcome, r.started_from, r.page])).toEqual([
        ['app_read', 'ok', 'click-1468', '/barproof/notes'], ['save', 'refused', 'click-1468', '/barproof/notes']])
    })
    await step('each record has an id of its own, which the server also answered the call with', () => {
      expect(answers.map((a) => a.headers.get(REQUEST_ID_HEADER))).toEqual(records.map((r) => r.row_id))
      expect(new Set(records.map((r) => r.row_id)).size).toBe(2)
    })
  })

  scenario('A preview fetched by resting on a link says so', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    await step('an app that refuses a note saying "over the cap"', async () => { people = await installed(admin, createUser) })
    await step('a made-up Team Leader who may use the app')
    await step('the Team Leader rests on the link "North store" and the page fetches the list of notes for its preview', async () => {
      await expectStatus(await people.leader.fetch(`/api/table/${NOTE}`, { headers: { [STARTED_FROM_HEADER]: 'hover-1468', [STARTED_BY_HEADER]: 'hover', [STARTED_LABEL_HEADER]: encodeURIComponent('link: North store') } }), 200)
    })
    await step('the record of that read says it was started by a hover on "link: North store"', async () =>
      expect(await recordsOf(people.leader.user!)).toEqual([expect.objectContaining({ kind: 'read', ref_table: NOTE, started_from: 'hover-1468', started_by: 'hover', started_label: 'link: North store' })]))
  })

  scenario('A count the page refreshes by itself is nobody\'s doing', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    await step('an app that refuses a note saying "over the cap"', async () => { people = await installed(admin, createUser) })
    await step('a made-up Team Leader who may use the app')
    await step("the Team Leader's page asks for the list of notes by itself", async () => {
      await expectStatus(await people.leader.fetch(`/api/table/${NOTE}`, { headers: { [STARTED_FROM_HEADER]: 'poll-1468', [STARTED_BY_HEADER]: 'background' } }), 200)
    })
    await step('the record of that read says it was started in the background, with no control named', async () =>
      expect(await recordsOf(people.leader.user!)).toEqual([expect.objectContaining({ kind: 'read', person: people.leader.user, started_by: 'background', started_label: null })]))
  })

  scenario('A Cancel is found beside the refused save before it', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    await step('a made-up Team Leader whose save of note "n-1468" was refused', async () => {
      people = await installed(admin, createUser)
      await saveNote(people.leader, 'n-1468', 'over the cap')
    })
    await step('the Team Leader\'s page reports a click on the button "Cancel"', async () => {
      await people.leader.post(REQUEST_TRAIL_PATH, { clicks: [{ id: 'click-1468', by: 'click', label: 'button: Cancel', page: '/barproof/notes', at: Date.now() + 1 }] })
    })
    await step('the Request Log has a click record naming the Team Leader and "button: Cancel"', async () =>
      expect((await recordsOf(people.leader.user!)).at(-1)).toMatchObject({
        person: people.leader.user, person_name: 'Made-up Team Leader', kind: 'click', started_by: 'click', started_label: 'button: Cancel', started_from: 'click-1468', page: '/barproof/notes' }))
    await step("a System Manager searching for the Team Leader's calls finds the refused save and then the Cancel", async () =>
      expect((await search(admin, [['person', '=', people.leader.user]])).map((r) => [r.kind, r.outcome])).toEqual([['save', 'refused'], ['click', 'ok']]))
  })

  scenario('A read made while viewing as a Team Leader', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    await step('a tester viewing as a made-up Team Leader', async () => {
      people = await installed(admin, createUser)
      await people.tester.post('/api/view_as/start', { person: people.leader.user })
    })
    await step('the tester opens the list of notes', async () => { await people.tester.get(`/api/table/${NOTE}`) })
    await step('the Request Log has a record naming the tester, viewing as the Team Leader', async () => {
      const records = (await recordsOf(people.tester.user!)).filter((r) => r.path === `/api/table/${NOTE}`)
      expect(records).toEqual([expect.objectContaining({
        person: people.tester.user, person_name: 'Made-up Tester', viewing_as: people.leader.user, viewing_as_name: 'Made-up Team Leader', kind: 'read', ref_table: NOTE, outcome: 'ok',
      })])
      // Nothing the tester did is recorded under the Team Leader's name.
      expect(await recordsOf(people.leader.user!)).toEqual([])
    })
  })

  scenario("An agent's refused change names its token", async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    let agent!: Awaited<ReturnType<typeof connectAgent>>
    await step('an app that refuses a note saying "over the cap"', async () => { people = await installed(admin, createUser) })
    await step('an agent connected with the Team Leader\'s access token "Planning agent"', async () => {
      agent = await connectAgent(await issueToken(people.leader, 'Planning agent'))
    })
    await step('the agent adds a note saying "over the cap"', async () => {
      expect((await agent.call('create_row', { table: NOTE, values: { row_id: 'n-1468', body: 'over the cap' } })).isError).toBe(true)
    })
    let refused!: LogRow
    await step('the Request Log has a record naming the Team Leader, the token "Planning agent", the result "refused" and the message "This note is over the cap"', async () => {
      refused = (await recordsOf(people.leader.user!)).find((r) => r.outcome === 'refused')!
      expect(refused).toMatchObject({ person: people.leader.user, key_label: 'Planning agent', kind: 'save', ref_table: NOTE, message: REFUSAL })
    })
    await step("that record says it started from the agent's own call", async () => {
      const [outer] = await sql`select kind, path, key_label, person from request_log where row_id = ${refused.started_from}`
      expect(outer).toEqual({ kind: 'mcp', path: '/mcp', key_label: 'Planning agent', person: people.leader.user })
    })
  })

  scenario('A job that fails says why', async ({}, step) => {
    await step('a job that fails saying "The warehouse did not answer"', async () => {
      registerJob('request_log_proof_1468', async () => { throw new Error('The warehouse did not answer') })
      // Due already: the sandbox's clock is the time its transaction began.
      await enqueue('request_log_proof_1468', {}, { maxAttempts: 1, runAt: new Date(Date.now() - 60_000) })
    })
    await step('the job runs', async () => { expect(await drainJobs()).toBe(1) })
    await step('the Request Log has a record of the job with the result "error" and that message', async () =>
      expect(await sql`select kind, outcome, message, person from request_log where operation = 'request_log_proof_1468'`).toEqual([
        { kind: 'job', outcome: 'error', message: 'The warehouse did not answer', person: null }]))
  })

  scenario('An administrator finds the refused save and the read', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    await step('a made-up Team Leader whose read was answered and whose save of note "n-1468" was refused', async () => {
      people = await installed(admin, createUser)
      await askRead(people.leader, 'yes')
      await saveNote(people.leader, 'n-1468', 'over the cap')
    })
    const manager = await createUser({ email: 'manager-1468@example.test', roles: ['System Manager'] })
    let found: LogRow[] = []
    await step("a System Manager searches the Request Log for the Team Leader's calls of the last hour", async () => {
      found = await search(manager, [['person', '=', people.leader.user], ['started_at', '>', new Date(Date.now() - 3_600_000).toISOString()]])
    })
    await step('both calls are listed', () => expect(found.map((r) => [r.kind, r.outcome])).toEqual([['app_read', 'ok'], ['save', 'refused']]))
    await step('searching for row "n-1468" of the note\'s Table lists the refused save alone', async () =>
      expect(await search(manager, [['ref_table', '=', NOTE], ['ref_row', '=', 'n-1468']])).toEqual([
        expect.objectContaining({ person: people.leader.user, kind: 'save', outcome: 'refused', message: REFUSAL })]))
  })

  scenario('The Team Leader cannot read or change the records', async ({ admin, createUser }, step) => {
    let people!: Awaited<ReturnType<typeof installed>>
    let asked!: Promise<unknown>
    await step('a made-up Team Leader whose save of note "n-1468" was refused', async () => {
      people = await installed(admin, createUser)
      await saveNote(people.leader, 'n-1468', 'over the cap')
    })
    await step('the Team Leader asks for the Request Log', () => { asked = people.leader.get(LOG); asked.catch(() => {}) })
    await step('they are refused', () => expectRefused(asked, 403))
    await step('a System Manager who tries to change a record is refused too', async () => {
      const [record] = await recordsOf(people.leader.user!)
      await expectRefused(admin.post('/api/save_row', { table: 'Request Log', row: { row_id: record.row_id, message: 'nothing happened' } }), 403, 'written only by the platform')
      await expectRefused(admin.delete(`${LOG}/${record.row_id}`), 403, 'written only by the platform')
      expect((await recordsOf(people.leader.user!))[0].message).toBe(REFUSAL)
    })
  })

  scenario('A failed sign-in records neither the name nor the password', async ({ api, admin }, step) => {
    let record!: Record<string, unknown>
    await step('someone signs in as "meena.rao" with the password "not-her-password" and is refused', async () => {
      const answer = await api.fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usr: 'meena.rao', pwd: 'not-her-password' }) })
      await expectStatus(answer, 401)
    })
    await step('a System Manager reads that record', async () => {
      const [{ row_id }] = await sql`select row_id from request_log where path = '/api/login'`
      record = await admin.get<Record<string, unknown>>(`${LOG}/${row_id}`)
    })
    await step('it says a sign-in was refused with the message they saw', () =>
      expect(record).toMatchObject({ kind: 'sign_in', outcome: 'refused', message: 'Invalid login credentials', person: null }))
    await step('it holds neither "meena.rao" nor "not-her-password"', () => {
      expect(JSON.stringify(record)).not.toContain('meena.rao')
      expect(JSON.stringify(record)).not.toContain('not-her-password')
    })
  })

  scenario('What follows the "?" of an address is left out', async ({ admin, createUser }, step) => {
    const people = await installed(admin, createUser)
    await step('the Team Leader opens a list with "?secret=hunter2" on its address', async () => {
      await expectStatus(await people.leader.fetch(`/api/table/${NOTE}?secret=hunter2`, { headers: { [PAGE_HEADER]: '/barproof/notes?secret=hunter2#top' } }), 200)
    })
    await step('the record holds the address up to the "?" and nothing after it', async () => {
      const records = await recordsOf(people.leader.user!)
      expect(records).toEqual([expect.objectContaining({ path: `/api/table/${NOTE}`, page: '/barproof/notes' })])
      expect(JSON.stringify(records)).not.toContain('hunter2')
    })
  })

  scenario('An old read goes and an old refusal stays', async ({ admin, createUser }, step) => {
    const people = await installed(admin, createUser)
    const age = async (id: unknown, days: number) => { await sql`update request_log set started_at = now() - make_interval(days => ${days}) where row_id = ${id as string}` }
    await step('a read that succeeded and a refused save, both 31 days old', async () => {
      await askRead(people.leader, 'yes')
      await saveNote(people.leader, 'n-1468', 'over the cap')
      for (const record of await recordsOf(people.leader.user!)) await age(record.row_id, 31)
    })
    await step('a refused save 401 days old', async () => {
      await saveNote(people.leader, 'n-1469', 'over the cap')
      await age((await recordsOf(people.leader.user!)).find((r) => r.ref_row === 'n-1469')!.row_id, 401)
    })
    await step('the daily clean-up runs', async () => { expect(await purgeRequestLog()).toBeGreaterThanOrEqual(2) })
    let left: LogRow[] = []
    await step('the read and the 401-day-old refusal are gone', async () => {
      left = await recordsOf(people.leader.user!)
      expect(left.filter((r) => r.kind === 'app_read' || r.ref_row === 'n-1469')).toEqual([])
    })
    await step('the 31-day-old refusal is still there', () => expect(left).toEqual([expect.objectContaining({ ref_row: 'n-1468', outcome: 'refused' })]))
  })
})
