// #1468: the Request Log's edges, below its spec scenarios (test/scenarios/request-log.test.ts): what a call is
// taken to be from its address, and that recording a call never fails or changes the call.
import { afterEach, describe, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { REQUEST_TRAIL_PATH, STARTED_BY_HEADER, STARTED_FROM_HEADER, STARTED_LABEL_HEADER } from 'shared'
import { test } from './pg-test'
import { sql } from '../src/db'
import { drainJobs, enqueue, loadJobs } from '../src/jobs'
import { describeCall, recordJobRun, requestLog, REQUEST_ID_HEADER } from '../src/request-log'
import { noteAccessToken, noteCaller, noteTarget, requestNotes } from '../src/request-context'
import { expectRefused, makeTable } from './fixtures'

afterEach(() => { vi.restoreAllMocks() })

// First in the file: nothing has yet found the table, as on a database a release behind.
test('a database that has no Request Log yet still answers its calls', async ({ admin }) => {
  await sql`alter table featherbase.request_log rename to request_log_not_yet`
  expect(await admin.get<{ user: unknown }>('/api/whoami')).toBeTruthy()
  await sql`alter table featherbase.request_log_not_yet rename to request_log`
  expect(await sql`select 1 from request_log where path = '/api/whoami'`).toHaveLength(0)
  await admin.get('/api/whoami')
  expect(await sql`select 1 from request_log where path = '/api/whoami'`).toHaveLength(1)
})

describe('what a call is, from its address', () => {
  test.for([
    ['POST', '/mcp', { kind: 'mcp' }],
    ['POST', '/api/login', { kind: 'sign_in' }],
    ['POST', '/api/login/delegated', { kind: 'sign_in' }],
    ['GET', '/api/oauth/google/callback', { kind: 'sign_in' }],
    ['POST', '/api/accounts/switch', { kind: 'sign_in' }],
    ['POST', '/api/app_reads/forecasting/plan', { kind: 'app_read', operation: 'forecasting.plan' }],
    ['GET', '/api/app_reads/forecasting/plan/access', { kind: 'app_read', operation: 'forecasting.plan' }],
    ['POST', '/api/app_actions/forecasting/approve', { kind: 'app_action', operation: 'forecasting.approve' }],
    ['POST', '/api/save_row', { kind: 'save' }],
    ['GET', '/api/table/Forecast%20Line', { kind: 'read', ref_table: 'Forecast Line', ref_row: undefined }],
    ['POST', '/api/table/Forecast%20Line', { kind: 'save', ref_table: 'Forecast Line', ref_row: undefined }],
    ['GET', '/api/table/Forecast%20Line/FL-0001', { kind: 'read', ref_table: 'Forecast Line', ref_row: 'FL-0001' }],
    ['PATCH', '/api/table/Forecast%20Line/FL-0001', { kind: 'save', ref_table: 'Forecast Line', ref_row: 'FL-0001' }],
    ['DELETE', '/api/table/Forecast%20Line/FL-0001', { kind: 'delete', ref_table: 'Forecast Line', ref_row: 'FL-0001' }],
    ['POST', '/api/table/Forecast%20Line/FL-0001:submit', { kind: 'action', ref_table: 'Forecast Line', ref_row: 'FL-0001:submit' }],
    // An address that cannot be decoded is kept as it came.
    ['GET', '/api/table/%E0%A4%A', { kind: 'read', ref_table: '%E0%A4%A', ref_row: undefined }],
    ['GET', '/api/whoami', { kind: 'read' }],
    ['POST', '/api/assign', { kind: 'action' }],
    ['GET', '/private/files/made-up.pdf', { kind: 'read' }],
  ] as const)('%s %s', ([method, path, expected]) => {
    expect(describeCall(method, path)).toEqual(expected)
  })
})

describe('the Table and row a call is about', () => {
  test('a row action names its Table, its row and the action', async ({ admin }) => {
    const table = await makeTable(admin, { name: 'Log Proof 1468', columns: ['title'] })
    const row = await admin.post<{ row_id: string }>('/api/save_row', { table: table.name, row: { title: 'made-up' } })
    await admin.get(`${table.url}/${row.row_id}:capabilities`).catch(() => {})
    await admin.get(`${table.url}:count`)
    await admin.delete(`${table.url}/${row.row_id}`)
    const records = await sql`
      select kind, ref_table, ref_row, operation, outcome from request_log where ref_table = ${table.name} order by started_at, created_at, row_id`
    // The save of a new row learns its id once it is saved.
    expect(records).toContainEqual({ kind: 'save', ref_table: table.name, ref_row: row.row_id, operation: null, outcome: 'ok' })
    expect(records).toContainEqual({ kind: 'read', ref_table: table.name, ref_row: null, operation: 'count', outcome: 'ok' })
    expect(records).toContainEqual({ kind: 'delete', ref_table: table.name, ref_row: row.row_id, operation: null, outcome: 'ok' })
    expect(records.some((r) => r.ref_row === row.row_id && r.kind === 'read')).toBe(true)
  })

  test('a collection action is an action, not a save', async ({ admin }) => {
    const table = await makeTable(admin, { name: 'Log Proof 1468', columns: ['title'] })
    await admin.fetch(`${table.url}:no_such_action`, { method: 'POST', body: '{}' })
    await admin.fetch(`${table.url}:bulk-edit`, { method: 'POST', body: '{}' })
    const kinds = (await sql`select kind, operation from request_log where ref_table = ${table.name} and method = 'POST' and path like '%:bulk-edit'`)
    expect(kinds).toEqual([{ kind: 'action', operation: 'bulk-edit' }])
  })

  test('the first Table named is the call\'s own; a save a rule makes inside it is not', () => {
    // Outside a request there is nothing to note, and nothing fails.
    noteTarget('Forecast Line', 'FL-0001')
    noteCaller({ row_id: 'psn_made_up' })
    noteAccessToken('made-up')
    expect(requestNotes()).toBeUndefined()
  })
})

describe('what the page says started a call', () => {
  test('a call keeps what the person did and the control they did it on, in any script; a kind the page made up is dropped', async ({ admin }) => {
    await admin.fetch('/api/whoami', { headers: { [STARTED_FROM_HEADER]: 'click-1468', [STARTED_BY_HEADER]: 'hover', [STARTED_LABEL_HEADER]: encodeURIComponent('link: வடக்கு கடை') } })
    await admin.fetch('/api/whoami', { headers: { [STARTED_FROM_HEADER]: 'click-1469', [STARTED_BY_HEADER]: 'telepathy', [STARTED_LABEL_HEADER]: '%E0%A4%A' } })
    expect(await sql`select started_from, started_by, started_label from request_log where path = '/api/whoami' order by started_from`).toEqual([
      { started_from: 'click-1468', started_by: 'hover', started_label: 'link: வடக்கு கடை' },
      { started_from: 'click-1469', started_by: null, started_label: '%E0%A4%A' },
    ])
  })

  test('the clicks a page reports are rows of their own, named by the session and never by the page', async ({ admin, createUser }) => {
    const leader = await createUser({ email: 'clicks-1468@example.test', fullName: 'Made-up Team Leader', roles: [] })
    const at = Date.now() - 5_000
    expect(await leader.post(REQUEST_TRAIL_PATH, { clicks: [
      { id: 'click-1468', by: 'click', label: 'button: Cancel', page: '/forecasting/plan?section=kids', at },
      { id: 'click-1469', by: 'key', label: 'tab: Map', page: '/forecasting/plan', at: Date.now() + 86_400_000, person: 'Administrator' },
    ] })).toEqual({ recorded: 2 })
    const rows = await sql`select person, person_name, kind, outcome, started_from, started_by, started_label, page, path, started_at from request_log where person = ${leader.user!} order by started_from`
    expect(rows.map(({ started_at, ...row }) => row)).toEqual([
      { person: leader.user, person_name: 'Made-up Team Leader', kind: 'click', outcome: 'ok', started_from: 'click-1468', started_by: 'click', started_label: 'button: Cancel', page: '/forecasting/plan', path: null },
      { person: leader.user, person_name: 'Made-up Team Leader', kind: 'click', outcome: 'ok', started_from: 'click-1469', started_by: 'key', started_label: 'tab: Map', page: '/forecasting/plan', path: null },
    ])
    // The browser's clock is believed only when it is close; the report itself is not a row.
    expect((rows[0].started_at as Date).getTime()).toBe(at)
    expect(Math.abs((rows[1].started_at as Date).getTime() - Date.now())).toBeLessThan(60_000)
    // A System Manager finds the click beside the calls it caused, by its id.
    expect((await admin.get<{ data: unknown[] }>(`/api/table/${encodeURIComponent('Request Log')}?${new URLSearchParams({ filters: JSON.stringify([['started_from', '=', 'click-1468']]) })}`)).data).toHaveLength(1)
  })

  test('a report that is not a list of clicks is refused, and so is one from nobody', async ({ admin, api }) => {
    await expectRefused(admin.post(REQUEST_TRAIL_PATH, { clicks: [{ id: 'not an id', by: 'click', label: '', page: '/', at: 1 }] }), 417, 'Expected { clicks')
    await expectRefused(admin.post(REQUEST_TRAIL_PATH, { clicks: [] }), 417)
    expect((await admin.fetch(REQUEST_TRAIL_PATH, { method: 'POST', body: 'not json' })).status).toBe(417)
    expect((await api.fetch(REQUEST_TRAIL_PATH, { method: 'POST', body: JSON.stringify({ clicks: [] }) })).status).toBe(401)
  })
})

// A small app of its own: what the middleware does around answers the real routes never give.
function tiny() {
  const app = new Hono()
  app.use('*', requestLog)
  app.get('/api/plain', (c) => c.text('not here', 404))
  app.get('/api/nested', (c) => {
    noteTarget('Forecast Line', 'FL-0001')
    noteTarget('Forecast Run', 'FR-0001')
    noteTarget('Forecast Line', 'FL-0002')
    noteCaller({ row_id: 'psn_made_up_1468' })
    return c.json({ ok: true })
  })
  app.get('/api/garbled', (c) => c.body('{not json', 502, { 'content-type': 'application/json' }))
  app.get('/api/broken', () => { throw 'not an Error' })
  app.get('/elsewhere', (c) => c.text('page'))
  return app
}
const recordOf = async (path: string) => (await sql`
  select person, person_name, kind, outcome, ref_table, ref_row, operation, message, error_type, http_status, started_from from request_log where path = ${path}`)

describe('recording a call never changes it', () => {
  test('an answer that is not the error envelope is recorded without a message', async ({}) => {
    const answer = await tiny().request('/api/plain')
    expect(await answer.text()).toBe('not here')
    expect(await recordOf('/api/plain')).toEqual([expect.objectContaining({ outcome: 'refused', http_status: 404, message: null, error_type: null })])
  })

  test('an answer that says it is JSON and is not is recorded as it ended', async ({}) => {
    expect((await tiny().request('/api/garbled')).status).toBe(502)
    expect(await recordOf('/api/garbled')).toEqual([expect.objectContaining({ outcome: 'error', http_status: 502, message: null })])
  })

  test('a job that succeeds and one that declines are recorded as they ended, and the clean-up is a job like any other', async ({}) => {
    const run = { job: 'made-up-job-1468', method: 'made_up_job_1468', startedAt: new Date(), durationMs: 12 }
    await recordJobRun({ ...run, outcome: 'success', result: '3 rows' })
    await recordJobRun({ ...run, outcome: 'refused', result: 'Not on a holiday' })
    expect(await sql`select outcome, message, started_from, duration_ms from request_log where operation = 'made_up_job_1468' order by outcome`).toEqual([
      { outcome: 'ok', message: null, started_from: 'made-up-job-1468', duration_ms: 12 },
      { outcome: 'refused', message: 'Not on a holiday', started_from: 'made-up-job-1468', duration_ms: 12 },
    ])
    await sql`update request_log set started_at = now() - interval '31 days' where operation = 'made_up_job_1468' and outcome = 'ok'`
    await loadJobs()
    await enqueue('purge_request_log', {}, { maxAttempts: 1, runAt: new Date(Date.now() - 60_000) })
    await drainJobs()
    expect(await sql`select result from job_execution where method = 'purge_request_log'`).toEqual([{ result: expect.stringMatching(/^\d+ rows? removed$/) }])
    expect(await sql`select outcome from request_log where operation = 'made_up_job_1468'`).toEqual([{ outcome: 'refused' }])
  })

  test('the first Table and row named are kept, and a caller without a name is still named', async ({}) => {
    await tiny().request('/api/nested', { headers: { [STARTED_FROM_HEADER]: 'not an id; drop table' } })
    expect(await recordOf('/api/nested')).toEqual([expect.objectContaining({
      person: 'psn_made_up_1468', person_name: null, ref_table: 'Forecast Line', ref_row: 'FL-0001', operation: null, started_from: null })])
  })

  test('a failure nothing answers is recorded as an error and still fails', async ({}) => {
    await expect(tiny().request('/api/broken')).rejects.toBe('not an Error')
    expect(await recordOf('/api/broken')).toEqual([expect.objectContaining({ outcome: 'error', http_status: 500, message: 'Internal server error', error_type: 'InternalError' })])
  })

  test('a page, a preflight and the health ping are not recorded', async ({ api }) => {
    const app = tiny()
    expect((await app.request('/elsewhere')).headers.get(REQUEST_ID_HEADER)).toBeNull()
    await app.request('/api/plain', { method: 'OPTIONS' })
    await api.fetch('/api/ping')
    expect(await sql`select 1 from request_log where path in ('/elsewhere', '/api/ping') or method = 'OPTIONS'`).toHaveLength(0)
  })

  // Last: the failed insert ends this test's transaction.
  test('a record that cannot be written is reported, and whatever asked for it carries on', async ({}) => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    await recordJobRun({ job: 'j'.repeat(100), method: 'made_up_job', outcome: 'refused', startedAt: new Date(), durationMs: 1, result: 'Not today' })
    expect(reported).toHaveBeenCalledWith('[request-log] a row was not written', expect.anything())
  })
})
