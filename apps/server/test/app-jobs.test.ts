// #700: a runtime app declares its own scheduled jobs. Each is registered as
// `<app>.<job>`, kept as a Scheduled Job row for as long as the app is
// installed, follows the app through disable, upgrade and removal, and runs
// as its own system actor holding only the grants it declares. The packages
// are written per test, so each case shows exactly the manifest it proves.
import { makeQueuedJobsDue } from './jobs-due'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect } from 'vitest'
import { test } from './pg-test'
import { scenarioFor } from './scenario'
import { expectApiError, makeTable } from './fixtures'
import { sql } from '../src/db'
import { drainJobs, jobRegistrant, registerJob, syncScheduledJobs } from '../src/jobs'
import { discoverPackages, packageFailures } from '../src/runtime-packages'
import { loadInstalledApps, uninstallApp } from '../src/apps'
import { deleteDoc } from '../src/document'
import { applyInstanceSettings } from '../src/instance-settings'
import { newIdentifierId } from '../src/person-identifiers'
import { withNamedVariable } from '../src/env'
import { validateAppJobs } from '../src/app-jobs'

const APP = 'fbjobsa'
const SWEEP = `${APP}.sweep`
const OVERREACH = `${APP}.overreach`
const scenario = scenarioFor(test, 'trusted-runtime-packages')
const SYSTEM = 'fbjobs-code'

interface Job {
  readsAllRows?: string[]
  name: string
  title?: string
  cadence: string
  description: string
  grants?: string[]
  identifiers?: string[]
  datasets?: string[]
  needs?: string[]
}

const sweep: Job = {
  name: 'sweep', cadence: 'daily', description: 'Disable everyone whose code says they have left.',
  grants: ['read_people', 'disable_people', 'email_system_managers'], identifiers: [SYSTEM],
}
const overreach: Job = { name: 'overreach', cadence: 'hourly', description: 'Reads people, then tries to disable one.', grants: ['read_people'] }

// The handlers a version ships: only the jobs its manifest declares, as the
// platform requires.
const HANDLERS: Record<string, string> = {
  read_profile: `async read_profile(ctx) { calls.push({ job: ctx.job.name, people: await ctx.people.list() }) }`,
  sweep: `async sweep(ctx) {
    const people = await ctx.people.list()
    const gone = []
    for (const p of people)
      if ((p.identifiers['${SYSTEM}'] ?? []).includes('LEFT') && await ctx.people.disable(p.person, 'their code says they left')) gone.push(p.person)
    const mailed = await ctx.email.systemManagers({ subject: 'Sweep summary', body: 'Disabled ' + gone.length })
    calls.push({ job: ctx.job.name, gone })
    ctx.setResult('disabled ' + gone.length + '; mailed ' + mailed)
  }`,
  overreach: `async overreach(ctx) {
    const [someone] = (await ctx.people.list()).filter((p) => !p.privileged)
    calls.push({ job: ctx.job.name, tried: someone.person })
    await ctx.people.disable(someone.person, 'not allowed')
  }`,
  tidy: `async tidy(ctx) { ctx.setResult('tidied') }`,
  leak_result: `async leak_result(ctx) { ctx.setResult('used token ' + ctx.secrets.FBJOBS_TOKEN) }`,
  leak_refusal: `async leak_refusal(ctx) { ctx.refuse('upstream refused token ' + ctx.secrets.FBJOBS_TOKEN) }`,
  leak_reason: `async leak_reason(ctx) {
    const [someone] = (await ctx.people.list()).filter((p) => !p.privileged)
    await ctx.people.disable(someone.person, 'token ' + ctx.secrets.FBJOBS_TOKEN)
  }`,
  mail_then_overreach: `async mail_then_overreach(ctx) {
    await ctx.email.systemManagers({ subject: 'Before overreach', body: 'sent once' })
    await ctx.people.disable('psn_anyone', 'not allowed')
  }`,
  mail_swap: `async mail_swap(ctx) {
    const message = { subject: 'Swap', body: 'original text' }
    const sent = ctx.email.systemManagers(message)
    message.body = 'token ' + ctx.secrets.FBJOBS_TOKEN
    ctx.setResult('mailed ' + await sent)
  }`,
  mail_then_read: `async mail_then_read(ctx) {
    await ctx.email.systemManagers({ subject: 'Before reading', body: 'sent once' })
    try { await ctx.datasets.active('exits') } catch { ctx.setResult('caught it') }
  }`,
  read_declared: `async read_declared(ctx) {
    const answers = []
    for (const read of ['active', 'live'])
      try { await ctx.datasets[read]('exits'); answers.push(read + ': answered') } catch (e) { answers.push(read + ': ' + e.message) }
    ctx.setResult(answers.join('; '))
  }`,
  read_secret_name: `async read_secret_name(ctx) {
    try { await ctx.datasets.active(ctx.secrets.FBJOBS_TOKEN) } catch {}
    await ctx.datasets.live('also ' + ctx.secrets.FBJOBS_TOKEN)
  }`,
  hold: `async hold(ctx) { calls.push({ job: ctx.job.name }); ctx.refuse('the feed is stale') }`,
  disable_empty_person: `async disable_empty_person(ctx) { await ctx.people.disable('', 'left') }`,
  disable_nonstring_person: `async disable_nonstring_person(ctx) { await ctx.people.disable(null, 'left') }`,
  disable_blank_reason: `async disable_blank_reason(ctx) {
    const [person] = (await ctx.people.list()).filter((p) => !p.privileged)
    await ctx.people.disable(person.person, '   ')
  }`,
  disable_nonstring_reason: `async disable_nonstring_reason(ctx) {
    const [person] = (await ctx.people.list()).filter((p) => !p.privileged)
    await ctx.people.disable(person.person, null)
  }`,
  disable_twice: `async disable_twice(ctx) {
    const [person] = (await ctx.people.list()).filter((p) => !p.privileged)
    const first = await ctx.people.disable(person.person, 'left')
    const second = await ctx.people.disable(person.person, 'left again')
    ctx.setResult(JSON.stringify([first, second]))
  }`,
  disable_protected: `async disable_protected(ctx) {
    const manager = (await ctx.people.list()).find((p) => p.email === 'protected@example.test')
    ctx.setResult(JSON.stringify([
      await ctx.people.disable('psn_missing_job_target', 'left'),
      await ctx.people.disable('Administrator', 'left'),
      await ctx.people.disable(manager.person, 'left')
    ]))
  }`,
  mail_null: `async mail_null(ctx) { await ctx.email.systemManagers(null) }`,
  read_all: `async read_all(ctx) {
    const all = await ctx.documents.list('${APP}.note')
    const one = await ctx.documents.get('${APP}.note', all[0].row_id)
    const some = await ctx.documents.list('${APP}.note', { filters: [['body', 'in', ['first']], ['shared', '=', false]], limit: 5 })
    const none = await ctx.documents.get('${APP}.note', 'nope')
    const errors = []
    for (const args of [{ filters: 'x' }, { limit: 0 }, { filters: [['nope', '=', 1]] }, { filters: [['body', 'like', 'x']] }])
      try { await ctx.documents.list('${APP}.note', args) } catch (e) { errors.push(e.message) }
    try { await ctx.documents.get('${APP}.note', '') } catch (e) { errors.push(e.message) }
    ctx.setResult(JSON.stringify({ all: all.map((r) => [r.body, r.created_by]), one: one.body, some: some.map((r) => r.body), none, errors, writes: typeof ctx.documents.create }))
  }`,
  read_other: `async read_other(ctx) { await ctx.documents.list('Person') }`,
  read_base: `async read_base(ctx) {
    const stores = await ctx.baseTables.list('Shop Store', { fields: ['row_id', 'code', 'manager'], filters: [['code', '=', 'LKS']] })
    ctx.setResult(JSON.stringify({ stores: stores.map((s) => [s.code, s.manager]), helpers: Object.keys(ctx.baseTables).sort() }))
  }`,
  peek_base: `async peek_base(ctx) {
    // A refusal fails the run even when the app catches it.
    try { await ctx.baseTables.list('Shop Store', { fields: ['secret'] }) } catch { ctx.setResult('caught it') }
  }`,
  notify_them: `async notify_them(ctx) {
    const told = []
    told.push(await ctx.people.notify('lead@example.test', { subject: 'GJ01 moved 12%', body: 'Your line went back to waiting.', email: true, path: '/review', ref_table: '${APP}.note', reference_name: 'n1' }))
    told.push(await ctx.people.notify(globalThis.__fbjobsManager, { subject: 'GJ01 moved 12%', body: 'In the bell only.' }))
    told.push(await ctx.people.notify('gone@example.test', { subject: 'Not sent', body: 'Turned off.' }))
    told.push(await ctx.people.notify('nobody@example.test', { subject: 'Not sent', body: 'Unknown.' }))
    told.push(await ctx.people.notify('Administrator', { subject: 'Not sent', body: 'Built in.' }))
    const refusals = []
    for (const [who, note] of [['', { subject: 'x', body: 'y' }], ['lead@example.test', null], ['lead@example.test', { subject: 'x', body: 'y', email: 'yes' }],
      ['lead@example.test', { subject: 'x', body: 'y', path: 'review' }], ['lead@example.test', { subject: 'x', body: 'y', ref_table: 'other.note', reference_name: 'n1' }]])
      try { await ctx.people.notify(who, note) } catch (e) { refusals.push(e.message) }
    ctx.setResult(JSON.stringify({ told, refusals }))
  }`,
  mail_string: `async mail_string(ctx) { await ctx.email.systemManagers('not a message') }`,
  mail_blank_subject: `async mail_blank_subject(ctx) { await ctx.email.systemManagers({ subject: '  ', body: 'body' }) }`,
  mail_nonstring_subject: `async mail_nonstring_subject(ctx) { await ctx.email.systemManagers({ subject: 42, body: 'body' }) }`,
  mail_nonstring_body: `async mail_nonstring_body(ctx) { await ctx.email.systemManagers({ subject: 'Invalid body', body: null }) }`,
}
const server = (jobs: Job[]) => `export const platformVersion = '2026-10'
const calls = (globalThis.__fbjobsCalls ??= [])
export const jobs = {
${jobs.flatMap((job) => HANDLERS[job.name] ? [HANDLERS[job.name]] : []).join(',\n')}
}
`

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  ;(globalThis as { __fbjobsCalls?: unknown[] }).__fbjobsCalls = []
})

async function writeApp(opts: { name?: string; version?: string; jobs: Job[]; migrations?: unknown[]; settings?: unknown[]; extra?: Record<string, unknown> }) {
  // Inside the server directory, where the test runner can import from.
  const dir = await mkdtemp(resolve('test/.app-jobs-'))
  dirs.push(dir)
  const name = opts.name ?? APP
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: `featherbase-${name}`, version: opts.version ?? '1.0.0', type: 'module' }))
  await writeFile(join(dir, 'featherbase.json'), JSON.stringify({
    manifestVersion: 1, platformVersion: '2026-10', name, title: 'Jobs proof', entryTable: `${name}.note`, server: 'server.mjs',
    tables: [{ name: `${name}.note`, label: 'Note', id_pattern: 'prompt', columns: [{ column_name: 'body', column_type: 'Data' }] }],
    jobs: opts.jobs, migrations: opts.migrations ?? [], ...(opts.settings ? { settings: opts.settings } : {}), ...opts.extra,
  }))
  await writeFile(join(dir, 'server.mjs'), server(opts.jobs))
  return dir
}

// The sandbox's clock is its transaction's start, earlier than a run queued
// just now; make every queued run due, then drain the queue.
async function runDue() {
  await makeQueuedJobsDue()
  await drainJobs()
}

const calls = () => (globalThis as { __fbjobsCalls?: unknown[] }).__fbjobsCalls ?? []
const row = async (method: string) => (await sql`select * from scheduled_job where method = ${method}`)[0]
const queued = async (method: string) => (await sql`select * from background_job where method = ${method} and job_status = 'queued'`).length
const enabled = async (person: string | null) => (await sql`select enabled from person where row_id = ${person}`)[0].enabled as boolean

async function link(person: string | null, value: string, valid = '[2020-01-01,)') {
  const [system] = await sql`select 1 from identifier_system where row_id = ${SYSTEM}`
  if (!system) await sql`insert into identifier_system (row_id, label, kind, sensitivity, match, enabled) values (${SYSTEM}, 'Jobs proof code', 'employee-record', 'Restricted', 'Off', true)`
  await sql`insert into person_identifier ${sql({ id: newIdentifierId(), person_id: person, system: SYSTEM, assigner: '', value, valid,
    verified: true, one_holder: false, one_per_person: false, source: 'test', recorded_by: 'test' } as unknown as Record<string, never>)}`
}

describe('an app declares its scheduled jobs', () => {
  test('installing gives each job its own Scheduled Job row, under the app-prefixed name, with the declared default', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep, overreach] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    expect(await row(SWEEP)).toMatchObject({ row_id: SWEEP, cadence: 'daily', enabled: true, owner_app: APP, description: sweep.description })
    expect(await row(OVERREACH)).toMatchObject({ cadence: 'hourly', owner_app: APP })
    expect(await queued(SWEEP)).toBe(1)
  })

  // #1330: a job reads by a title, never its code: the manifest's, else one made from its name.
  test("each job's row carries a readable title: the manifest's, else its name in words", async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [{ ...sweep, title: 'Sweep Out Leavers' }, overreach] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    expect((await row(SWEEP)).title).toBe('Sweep Out Leavers')
    expect((await row(OVERREACH)).title).toBe('Overreach')
  })

  test('a job runs as its own actor: it disables people, never a System Manager, and mails the System Managers', async ({ admin, createUser }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const leaver = await createUser({ email: 'leaver@example.test', roles: [] })
    const stayer = await createUser({ email: 'stayer@example.test', roles: [] })
    const boss = await createUser({ email: 'boss@example.test', roles: ['System Manager'] })
    await link(leaver.user, 'LEFT')
    await link(stayer.user, 'HERE')
    await link(boss.user, 'LEFT')
    await runDue()
    expect(await enabled(leaver.user)).toBe(false)
    expect(await enabled(stayer.user)).toBe(true)
    expect(await enabled(boss.user)).toBe(true)
    // The save is recorded as the job, not as a person or as Administrator.
    expect((await sql`select updated_by from person where row_id = ${leaver.user}`)[0].updated_by).toBe(SWEEP)
    expect(await sql`select operation from activity_log where "user" = ${SWEEP}`).toEqual([{ operation: `disabled ${leaver.user}: their code says they left` }])
    expect(await sql`select recipient from email_queue where subject = 'Sweep summary'`).toEqual([{ recipient: 'boss@example.test' }])
    expect(await row(SWEEP)).toMatchObject({ last_outcome: 'success', last_result: 'disabled 1; mailed 1' })
  })

  test('a job sees only identifiers valid today: not one that starts later, but one that ends later', async ({ admin, createUser }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const starting = await createUser({ email: 'starting@example.test', roles: [] })
    const ending = await createUser({ email: 'ending@example.test', roles: [] })
    const [{ today }] = await sql`select (now() at time zone 'Asia/Kolkata')::date::text as today`
    const later = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
    await link(starting.user, 'LEFT', `[${later(30)},)`)
    await link(ending.user, 'LEFT', `[2020-01-01,${later(30)})`)
    await runDue()
    expect(await enabled(starting.user)).toBe(true)
    expect(await enabled(ending.user)).toBe(false)
  })

  test('a write the job did not declare is refused, recorded, and not retried', async ({ admin, createUser }) => {
    expect(await discoverPackages([await writeApp({ jobs: [overreach] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const target = await createUser({ email: 'target@example.test', roles: [] })
    await runDue()
    expect(calls()).toEqual([{ job: OVERREACH, tried: expect.any(String) }])
    expect(await enabled(target.user)).toBe(true)
    const [run] = await sql`select outcome, error, attempt from job_execution where method = ${OVERREACH}`
    expect(run).toEqual({ outcome: 'error', attempt: 1, error: `The job ${OVERREACH} has not declared the grant disable_people` })
    expect(await sql`select "user", operation, method from access_log where "user" = ${OVERREACH}`)
      .toEqual([{ user: OVERREACH, operation: 'app_access_denied', method: `${OVERREACH}:disable_people` }])
    // The schedule carries on; the refused run is not retried a minute later.
    expect((await sql`select job_status from background_job where method = ${OVERREACH} order by created_at`).map((r) => r.job_status)).toEqual(['failed', 'queued'])
  })

  test('a job that declines to act ends its run as refused', async ({ admin }) => {
    const hold: Job = { name: 'hold', cadence: 'daily', description: 'Refuses on a stale feed.' }
    expect(await discoverPackages([await writeApp({ jobs: [hold] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    expect(await row(`${APP}.hold`)).toMatchObject({ last_outcome: 'refused', last_result: 'the feed is stale' })
  })

  test('a job of an app that is not set up yet is refused without running its handler', async ({ admin }) => {
    const hold: Job = { name: 'hold', cadence: 'daily', description: 'Refuses on a stale feed.' }
    expect(await discoverPackages([await writeApp({ jobs: [hold], settings: [{ name: 'feed_id', required: true }] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    expect(calls()).toEqual([])
    expect(await row(`${APP}.hold`)).toMatchObject({ last_outcome: 'refused', last_result: expect.stringContaining('is not set up yet') })
  })

  test('the job actor holds no role outside its grants', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const { getRoles } = await import('../src/permissions')
    expect(await getRoles(SWEEP)).toEqual(['All'])
  })
})

describe("a job follows its app's lifecycle", () => {
  test('disabling the app stops its jobs; enabling it starts them again; the row is kept throughout', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await admin.post('/api/set_app_enabled', { name: APP, enabled: false })
    expect(await queued(SWEEP)).toBe(0)
    expect(await row(SWEEP)).toMatchObject({ enabled: true })
    await runDue()
    expect(calls()).toEqual([])
    // Even a run queued by hand does not reach a disabled app's handler.
    await sql`insert into background_job (row_id, method, payload, job_status, attempts, max_attempts, run_at, trigger)
      values ('fbjobs-manual', ${SWEEP}, '{}', 'queued', 0, 3, now(), 'manual')`
    await runDue()
    expect(calls()).toEqual([])
    expect((await sql`select job_status from background_job where row_id = 'fbjobs-manual'`)[0].job_status).toBe('failed')
    await admin.post('/api/set_app_enabled', { name: APP, enabled: true })
    expect(await queued(SWEEP)).toBe(1)
    await runDue()
    expect(calls()).toEqual([{ job: SWEEP, gone: [] }])
  })

  test('enabling the app re-creates a job row that was deleted while it was off', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await admin.post('/api/set_app_enabled', { name: APP, enabled: false })
    await sql`delete from scheduled_job where method = ${SWEEP}`
    await admin.post('/api/set_app_enabled', { name: APP, enabled: true })
    expect(await row(SWEEP)).toMatchObject({ owner_app: APP, cadence: 'daily', enabled: true })
  })

  test('an upgrade adds, changes and removes jobs as the new manifest says, once it is activated', async ({ admin }) => {
    const v1 = await writeApp({ jobs: [sweep, overreach] })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const v2 = await writeApp({ version: '2.0.0',
      jobs: [{ ...sweep, cadence: 'hourly', description: 'Hourly now.' }, { name: 'tidy', cadence: 'every 4 hours', description: 'Tidy notes.' }],
      migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
    expect(await discoverPackages([v1, v2])).toEqual([])
    const plan = await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }) as { planId: string; jobs: unknown[] }
    expect(plan.jobs).toEqual([
      { change: { name: 'sweep', cadence: 'hourly', description: 'Hourly now.' } },
      { add: { name: 'tidy', cadence: 'every 4 hours', description: 'Tidy notes.', grants: [] } },
      { remove: { name: 'overreach' } },
    ])
    await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
    expect(await row(SWEEP)).toMatchObject({ cadence: 'hourly', description: 'Hourly now.' })
    expect(await row(`${APP}.tidy`)).toMatchObject({ owner_app: APP, cadence: 'every 4 hours' })
    expect(await row(OVERREACH)).toBeUndefined()
    // Waiting for activation, like the rest of the app.
    expect(await queued(`${APP}.tidy`)).toBe(0)
    await admin.post('/api/activate_app_upgrade', { name: APP, version: '2.0.0' })
    expect(await queued(`${APP}.tidy`)).toBe(1)
    const [entry] = await sql`select repeat_every from background_job where method = ${SWEEP} and job_status = 'queued'`
    expect(Number(entry.repeat_every)).toBe(3600)
  })

  // #1330: a new title reaches the row, unless an administrator gave the job their own.
  test("an upgrade brings a job's new title, and keeps a title an administrator wrote", async ({ admin }) => {
    const v1 = await writeApp({ jobs: [sweep, overreach] })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await admin.post('/api/save_row', { table: 'Scheduled Job', row: { row_id: OVERREACH, title: 'Our Own Check', updated_at: (await row(OVERREACH)).updated_at } })
    const v2 = await writeApp({ version: '2.0.0',
      jobs: [{ ...sweep, title: 'Sweep Out Leavers' }, { ...overreach, title: 'Overreach Check' }, { name: 'tidy', title: 'Tidy the Notes', cadence: 'daily', description: 'Tidy notes.' }],
      migrations: [{ id: 'titles_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
    expect(await discoverPackages([v1, v2])).toEqual([])
    const plan = await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }) as { planId: string; jobs: unknown[] }
    expect(plan.jobs).toEqual(expect.arrayContaining([
      { change: { name: 'sweep', title: 'Sweep Out Leavers' } },
      { add: expect.objectContaining({ name: 'tidy', title: 'Tidy the Notes' }) },
    ]))
    await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
    expect((await row(SWEEP)).title).toBe('Sweep Out Leavers')
    expect((await row(`${APP}.tidy`)).title).toBe('Tidy the Notes')
    expect((await row(OVERREACH)).title).toBe('Our Own Check')
  })

  test("an upgrade keeps an administrator's own cadence", async ({ admin }) => {
    const v1 = await writeApp({ jobs: [sweep] })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await admin.post('/api/save_row', { table: 'Scheduled Job', row: { row_id: SWEEP, cadence: 'every 15 minutes', updated_at: (await row(SWEEP)).updated_at } })
    const v2 = await writeApp({ version: '2.0.0', jobs: [{ ...sweep, cadence: 'hourly' }],
      migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
    await discoverPackages([v1, v2])
    const plan = await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }) as { planId: string }
    await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
    expect(await row(SWEEP)).toMatchObject({ cadence: 'every 15 minutes' })
  })

  // #1523: a job may gain access in an upgrade; the preview lists the gain and the activity log records it.
  scenario("A job's new right to disable people is listed", async ({ admin }, step) => {
    let plan!: { planId: string; jobs: unknown[] }
    await step('an installed app whose job may only see people', async () => {
      const v1 = await writeApp({ jobs: [overreach] })
      expect(await discoverPackages([v1])).toEqual([])
      await admin.post('/api/install_app', { name: APP })
      const v2 = await writeApp({ version: '2.0.0', jobs: [{ ...overreach, grants: ['read_people', 'disable_people'] }],
        migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
      await discoverPackages([v1, v2])
    })
    await step('the user previews a version that lets the job disable people', async () => {
      plan = await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' })
    })
    await step('the preview lists the job gaining the right to disable people', () =>
      expect(plan.jobs).toEqual([{ change: { name: 'overreach', grants: ['read_people', 'disable_people'], gains: ['disable_people'] } }]))
    await step('once the upgrade is applied, the activity log records the gain', async () => {
      await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
      expect((await sql`select operation from activity_log where operation like 'app_job_access_added%'`).map(r => r.operation))
        .toEqual([`app_job_access_added ${APP}@2.0.0: ${OVERREACH} gains disable_people`])
    })
  })

  test("removing the app leaves a schedule of the same name that someone else holds, and its queued runs", async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    // Forced past the save path: the app's row replaced by a platform one, with a run queued.
    await sql`delete from background_job where method = ${SWEEP}`
    await sql`delete from scheduled_job where method = ${SWEEP}`
    await sql`insert into scheduled_job (row_id, method, cadence, enabled, description) values (${SWEEP}, ${SWEEP}, 'daily', true, 'Theirs.')`
    await sql`insert into background_job (row_id, method, payload, job_status, attempts, max_attempts, run_at, trigger)
      values ('fbjobs-theirs', ${SWEEP}, '{}', 'queued', 0, 3, now() + interval '1 hour', 'schedule')`
    await uninstallApp(APP)
    expect(await row(SWEEP)).toMatchObject({ owner_app: null, description: 'Theirs.' })
    expect(await queued(SWEEP)).toBe(1)
  })

  test('removing the app removes its jobs and their pending runs', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep, overreach] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await uninstallApp(APP)
    expect(await sql`select method from scheduled_job where owner_app = ${APP}`).toEqual([])
    expect(await queued(SWEEP)).toBe(0)
    expect(await queued(OVERREACH)).toBe(0)
  })
})

describe('a job name belongs to one owner', () => {
  for (const { label, job, extra, error } of [
    { label: 'a missing server module', job: sweep, extra: { server: undefined }, error: 'Declared jobs require a server module' },
    { label: 'an undeclared dataset', job: { ...sweep, datasets: ['missing'] }, extra: {},
      error: 'The job sweep reads the dataset missing, which the app does not declare in its datasets' },
    { label: 'an undeclared optional secret', job: { ...sweep, needs: ['FBJOBS_UNDECLARED'] }, extra: {},
      error: 'The job sweep needs the secret FBJOBS_UNDECLARED, which the app does not declare in its secrets' },
  ]) {
    test(`package discovery rejects ${label}`, async ({ admin: _admin }) => {
      expect(await discoverPackages([await writeApp({ name: 'fbjobsinvalid', jobs: [job], extra })])).toEqual([{ path: expect.any(String), error }])
      expect(jobRegistrant('fbjobsinvalid.sweep')).toBeNull()
      expect(await row('fbjobsinvalid.sweep')).toBeUndefined()
    })
  }

  test("a name Featherbase already schedules is refused, and the install leaves nothing behind", async ({ admin }) => {
    await sql`insert into scheduled_job (row_id, method, cadence, enabled, description) values (${SWEEP}, ${SWEEP}, 'daily', false, 'A platform job.')`
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await expectApiError(admin.post('/api/install_app', { name: APP }),
      { status: 409, message: expect.stringContaining(`The job ${SWEEP} is already a scheduled job of Featherbase`) })
    expect(await sql`select 1 from installed_app where name = ${APP}`).toEqual([])
    expect(await row(SWEEP)).toMatchObject({ owner_app: null, description: 'A platform job.' })
  })

  test("another app's job is refused", async ({ admin }) => {
    await sql`insert into scheduled_job (row_id, method, cadence, enabled, description, owner_app) values (${SWEEP}, ${SWEEP}, 'daily', true, 'Theirs.', 'otherapp')`
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await expectApiError(admin.post('/api/install_app', { name: APP }),
      { status: 409, message: expect.stringContaining(`The job ${SWEEP} is already a scheduled job of the app otherapp`) })
  })

  test('an app whose job would take a handler Featherbase registered is rejected when its files load', async ({ admin: _admin }) => {
    registerJob('fbjobsb.sweep', async () => {})
    expect(await discoverPackages([await writeApp({ name: 'fbjobsb', jobs: [sweep] })])).toEqual([
      { path: expect.any(String), error: 'The job sweep would be registered as fbjobsb.sweep, which Featherbase already uses' },
    ])
    expect(packageFailures).toHaveLength(1)
  })

  test('a handler claimed after discovery cannot be taken during installation', async ({ admin }) => {
    const name = 'fbjobsclaim'
    expect(await discoverPackages([await writeApp({ name, jobs: [sweep] })])).toEqual([])
    registerJob(`${name}.sweep`, async () => {})
    await expectApiError(admin.post('/api/install_app', { name }), {
      status: 409, message: expect.stringContaining('already registered by Featherbase'),
    })
    expect(await sql`select name from installed_app where name = ${name}`).toHaveLength(0)
  })

  test('an app with no jobs needs no job server module', () => {
    expect(() => validateAppJobs('jobfree', { jobs: [] }, new Set())).not.toThrow()
  })

  test('the manifest is checked: a made-up cadence or grant, or a handler the server module does not export', async ({ admin: _admin }) => {
    const failures = async (jobs: Job[]) => (await discoverPackages([await writeApp({ jobs })])).map((f) => f.error)
    expect((await failures([{ ...sweep, cadence: 'fortnightly' }]))[0]).toContain("A job's cadence must be one of every minute, every 15 minutes, hourly, every 4 hours, daily")
    expect((await failures([{ ...sweep, grants: ['delete_everything'] }]))[0]).toContain('A job grant must be one of read_people, disable_people, email_system_managers')
    expect(await failures([{ ...sweep, name: 'missing' }])).toEqual(['Package handlers and authorization callbacks must match declared names'])
    expect(await failures([{ ...overreach, grants: [], identifiers: [SYSTEM] }])).toEqual(['The job overreach names identifier systems, which only a job granted read_people reads'])
  })
})

const TOKEN = 'fbjobs-secret-7d2e91'
const SECRETS = { secrets: ['FBJOBS_TOKEN'] }
const withToken = <T>(run: () => Promise<T>) => withNamedVariable('FBJOBS_TOKEN', TOKEN, run)
// Everywhere a job's words are kept: run records, its schedule, mail, the
// activity log and the queue.
async function leaksAnywhere() {
  const places = [
    await sql`select result, error from job_execution`,
    await sql`select last_result from scheduled_job`,
    await sql`select subject, body from email_queue`,
    await sql`select operation from activity_log`,
    await sql`select error from background_job`,
  ]
  return JSON.stringify(places).includes(TOKEN)
}

describe("a job's secrets stay in", () => {
  test('a result holding a secret is withheld from the run record', async ({ admin }) => {
    const job: Job = { name: 'leak_result', cadence: 'daily', description: 'Puts its token in its result.' }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: SECRETS })])).toEqual([])
    await withToken(() => admin.post('/api/install_app', { name: APP }))
    await withToken(runDue)
    expect(await row(`${APP}.leak_result`)).toMatchObject({ last_outcome: 'success', last_result: "The app's message was withheld: it held one of the app's secrets" })
    expect(await leaksAnywhere()).toBe(false)
  })

  test('a refusal holding a secret reaches neither the run record nor the alert email', async ({ admin, createUser }) => {
    await createUser({ email: 'alerted@example.test', roles: ['System Manager'] })
    const job: Job = { name: 'leak_refusal', cadence: 'daily', description: 'Refuses, naming its token.' }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: SECRETS })])).toEqual([])
    await withToken(() => admin.post('/api/install_app', { name: APP }))
    await withToken(runDue)
    expect(await row(`${APP}.leak_refusal`)).toMatchObject({ last_outcome: 'refused' })
    expect((await sql`select 1 from email_queue where recipient = 'alerted@example.test'`).length).toBeGreaterThan(0)
    expect(await leaksAnywhere()).toBe(false)
  })

  test('a disable reason holding a secret is refused before anyone is disabled', async ({ admin, createUser }) => {
    const target = await createUser({ email: 'kept@example.test', roles: [] })
    const job: Job = { name: 'leak_reason', cadence: 'daily', description: 'Disables, giving its token as the reason.', grants: ['read_people', 'disable_people'] }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: SECRETS })])).toEqual([])
    await withToken(() => admin.post('/api/install_app', { name: APP }))
    await withToken(runDue)
    expect(await enabled(target.user)).toBe(true)
    expect(await row(`${APP}.leak_reason`)).toMatchObject({ last_outcome: 'error' })
    expect(await leaksAnywhere()).toBe(false)
  })

  test('an undeclared capability stays final when the app has a secret: one attempt, one email', async ({ admin, createUser }) => {
    await createUser({ email: 'once@example.test', roles: ['System Manager'] })
    const job: Job = { name: 'mail_then_overreach', cadence: 'daily', description: 'Mails, then tries to disable someone.', grants: ['email_system_managers'] }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: SECRETS })])).toEqual([])
    await withToken(() => admin.post('/api/install_app', { name: APP }))
    await withToken(runDue)
    const method = `${APP}.mail_then_overreach`
    // Failed for good, and only the next scheduled occurrence is queued: no retry.
    expect((await sql`select job_status from background_job where method = ${method} order by created_at`).map((r) => r.job_status)).toEqual(['failed', 'queued'])
    expect(await sql`select attempt, outcome, error from job_execution where method = ${method}`)
      .toEqual([{ attempt: 1, outcome: 'error', error: `The job ${method} has not declared the grant disable_people` }])
    expect(await sql`select recipient from email_queue where subject = 'Before overreach'`).toEqual([{ recipient: 'once@example.test' }])
  })
})

describe('what a job mails is what was checked', () => {
  test('changing the message after handing it over changes nothing that is sent', async ({ admin, createUser }) => {
    await createUser({ email: 'swap@example.test', roles: ['System Manager'] })
    const job: Job = { name: 'mail_swap', cadence: 'daily', description: 'Mails, then edits its message.', grants: ['email_system_managers'] }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: SECRETS })])).toEqual([])
    await withToken(() => admin.post('/api/install_app', { name: APP }))
    await withToken(runDue)
    expect(await sql`select recipient, body from email_queue where subject = 'Swap'`).toEqual([{ recipient: 'swap@example.test', body: 'original text' }])
    expect(await leaksAnywhere()).toBe(false)
  })
})

// #1428 (Siraj, 28-Nov-2026): an app's own job reads every row of the app's
// own Tables it declares, past their row privacy, read-only.
describe('a job that reads every row of its app\'s Tables', () => {
  const PRIVATE = { tables: [{ name: `${APP}.note`, label: 'Note', id_pattern: 'prompt',
    access_policy: { version: 1, roles: ['Jobs Writer'], shared_column: 'shared' },
    columns: [{ column_name: 'body', column_type: 'Data' }, { column_name: 'shared', column_type: 'Check' }] }],
    roles: ['Jobs Writer'], permissions: [{ table: `${APP}.note`, role: 'Jobs Writer', can_read: true, can_create: true }] }
  const readAll: Job = { name: 'read_all', cadence: 'daily', description: 'Reads every note.', readsAllRows: [`${APP}.note`] }

  test('reads each person\'s private rows, filtered or by id, and cannot write them', async ({ admin, createUser }) => {
    expect(await discoverPackages([await writeApp({ jobs: [readAll], extra: PRIVATE })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const [asha, omar] = [await createUser({ roles: ['Jobs Writer'] }), await createUser({ roles: ['Jobs Writer'] })]
    await sql`insert into ${sql(APP)}.note (row_id, body, shared, created_by, updated_by) values
      ('n1', 'first', false, ${asha.user!}, ${asha.user!}), ('n2', 'second', false, ${omar.user!}, ${omar.user!})`
    // Each writer sees only their own note: the Table's privacy holds for people.
    expect((await asha.get<{ data: { row_id: string }[] }>(`/api/table/${APP}.note`)).data.map((r) => r.row_id)).toEqual(['n1'])
    await runDue()
    const [run] = await sql`select outcome, result from job_execution where method = ${`${APP}.read_all`} order by started_at desc limit 1`
    expect(run.outcome).toBe('success')
    expect(JSON.parse(String(run.result))).toEqual({
      all: [['first', asha.user], ['second', omar.user]], one: 'first', some: ['first'], none: null, writes: 'undefined',
      errors: ['A job list takes filters as [column, operator, value] lists', 'A job list reads 1 to 50000 rows at a time',
        `${APP}.note has no column nope to filter on`, "A job list's filter is [column, '=', value] or [column, 'in', [values]]", 'get needs a row id'],
    })
  })

  test('may name only its own app\'s stored Tables and read-only copies', async () => {
    const problems = async (readsAllRows: string[], extra: Record<string, unknown> = PRIVATE) =>
      (await discoverPackages([await writeApp({ jobs: [{ ...readAll, readsAllRows }], extra })])).map((f) => f.error)
    expect(await problems(['otherapp.note'])).toEqual(["The job read_all may read every row only of its own app's Tables, not otherapp.note"])
    expect(await problems(['Person'])).toEqual(["The job read_all may read every row only of its own app's Tables, not Person"])
    expect(await problems([`${APP}.exits`], { ...PRIVATE, datasets: [{ name: 'exits', store: 'json', source: 's', query: 'select 1', columns: [{ name: 'code', type: 'text' }], keys: ['code'], unscoped: true }] }))
      .toEqual([`The job read_all may read every row only of its own app's Tables, not ${APP}.exits`])
  })

  test('a Table it did not name is refused when it asks, and recorded', async ({ admin }) => {
    const readOther: Job = { name: 'read_other', cadence: 'daily', description: 'Reads people.', readsAllRows: [`${APP}.note`] }
    expect(await discoverPackages([await writeApp({ jobs: [readOther], extra: PRIVATE })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    const [run] = await sql`select outcome, error from job_execution where method = ${`${APP}.read_other`} order by started_at desc limit 1`
    expect(run).toMatchObject({ outcome: 'error', error: expect.stringContaining('has not declared the Table it asked to read') })
    expect(await sql`select method from access_log where "user" = ${`${APP}.read_other`} and operation = 'app_access_denied'`)
      .toEqual([{ method: `${APP}.read_other:reads_all_rows` }])
  })

  // #1428: the instance Tables the app reads, as its reads and actions do.
  test('reads the declared columns of the instance Tables the app reads, and nothing else', async ({ admin }) => {
    await makeTable(admin, { name: 'Shop Store', columns: ['code', 'manager', 'secret'] })
    await admin.post('/api/save_row', { table: 'Shop Store', row: { code: 'LKS', manager: 'Omar', secret: 'not for apps' } })
    const job: Job = { name: 'read_base', cadence: 'daily', description: 'Finds the store manager.' }
    const peek: Job = { name: 'peek_base', cadence: 'daily', description: 'Asks for a column it does not declare.' }
    expect(await discoverPackages([await writeApp({ jobs: [job, peek], settings: [{ name: 'linked_tables', required: false }],
      extra: { baseTables: { read: { 'Shop Store': ['code', 'manager'] } } } })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await admin.post('/api/save_row', { table: 'App Setting', row: { row_id: `${APP}.linked_tables`, value: JSON.stringify(['Shop Store']) } })
    await runDue()
    const runs = Object.fromEntries((await sql`select method, outcome, result, error from job_execution where method like ${`${APP}.%`}`)
      .map((r) => [String(r.method).split('.')[1], r]))
    expect(runs.read_base).toMatchObject({ outcome: 'success', error: null })
    // Reads only: no helper writes a base Table.
    expect(JSON.parse(String(runs.read_base.result))).toEqual({ stores: [['LKS', 'Omar']], helpers: ['available', 'changedBy', 'list'] })
    expect(runs.peek_base).toMatchObject({ outcome: 'error', error: expect.stringContaining('The app has not declared column secret of Table Shop Store') })
  })

  test('an upgrade that gives a kept job every row of its Table lists it', async ({ admin }) => {
    const plain: Job = { name: 'read_all', cadence: 'daily', description: 'Reads every note.' }
    const v1 = await writeApp({ jobs: [plain], extra: PRIVATE })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const v2 = await writeApp({ version: '1.1.0', jobs: [readAll], extra: PRIVATE,
      migrations: [{ id: 'reads', fromVersion: '1.0.0', toVersion: '1.1.0', operations: [] }] })
    expect(await discoverPackages([v1, v2])).toEqual([])
    expect(await admin.post('/api/preview_app_upgrade', { name: APP, version: '1.1.0' }))
      .toMatchObject({ jobs: [{ change: { name: 'read_all', gains: [`every row of ${APP}.note`] } }] })
  })
})

// #1418: Forecasting's new-run job tells the Team Leader and the Store Manager.
describe('a job granted notify_people', () => {
  test('tells a person in the bell, and by email when asked; never someone turned off, unknown or built in', async ({ admin, createUser }) => {
    const lead = await createUser({ email: 'lead@example.test', roles: [] })
    const manager = await createUser({ email: 'manager@example.test', roles: [] })
    const gone = await createUser({ email: 'gone@example.test', roles: [] })
    await sql`update person set enabled = false where row_id = ${gone.user}`
    ;(globalThis as { __fbjobsManager?: string }).__fbjobsManager = manager.user!
    const job: Job = { name: 'notify_them', cadence: 'daily', description: 'Tells people their lines moved.', grants: ['notify_people'] }
    expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    const [run] = await sql`select outcome, result from job_execution where method = ${`${APP}.notify_them`} order by started_at desc limit 1`
    expect(run.outcome).toBe('success')
    expect(JSON.parse(String(run.result))).toEqual({ told: [true, true, false, false, false], refusals: [
      'notify needs a person', 'A notice needs a subject and a body', "A notice's email is true or false", "A notice's path starts with /",
      "A notice links to a row of one of the app's own Tables, by ref_table and reference_name together"] })
    expect(await sql`select for_user, subject, ref_table, ref_name, read, created_by from notification_log where created_by = ${`${APP}.notify_them`} order by for_user`)
      .toEqual([lead.user, manager.user].sort().map((person) => ({ for_user: person, subject: 'GJ01 moved 12%', created_by: `${APP}.notify_them`, read: false,
        ref_table: person === lead.user ? `${APP}.note` : null, ref_name: person === lead.user ? 'n1' : null })))
    expect(await sql`select recipient, subject from email_queue where subject = 'GJ01 moved 12%'`).toEqual([{ recipient: 'lead@example.test', subject: 'GJ01 moved 12%' }])
    expect((await sql`select body from email_queue where subject = 'GJ01 moved 12%'`)[0].body).toMatch(/^Your line went back to waiting\.\n\nOpen it here: .+\/review$/)
    expect((await sql`select count(*)::int as n from activity_log where operation like 'notified %'`)[0].n).toBe(2)
  })

  test('a job without the grant cannot notify anyone', async ({ admin }) => {
    const job: Job = { name: 'notify_them', cadence: 'daily', description: 'Tells people, ungranted.' }
    expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    const [run] = await sql`select outcome, error from job_execution where method = ${`${APP}.notify_them`} order by started_at desc limit 1`
    expect(run).toMatchObject({ outcome: 'error', error: expect.stringContaining('has not declared the grant notify_people') })
    expect(await sql`select 1 from notification_log where created_by = ${`${APP}.notify_them`}`).toEqual([])
  })
})

describe('an app job row stays the app\'s', () => {
  const tidy: Job = { name: 'tidy', cadence: 'daily', description: 'Tidy notes.' }

  test("Admin cannot move an app job's method, nor give another job the app's name", async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await expectApiError(admin.post('/api/save_row', { table: 'Scheduled Job', row: { row_id: SWEEP, method: 'unused_name', updated_at: (await row(SWEEP)).updated_at } }),
      { status: 417, message: expect.stringContaining("A scheduled job's method cannot be changed") })
    await expectApiError(admin.post('/api/save_row', { table: 'Scheduled Job', row: { row_id: 'check_sla', method: SWEEP, updated_at: (await row('check_sla')).updated_at } }),
      { status: 417, message: expect.stringContaining("A scheduled job's method cannot be changed") })
    await expectApiError(admin.post('/api/save_row', { table: 'Scheduled Job', row: { method: `${APP}.extra`, cadence: 'hourly', enabled: true } }),
      { status: 417, message: expect.stringContaining(`${APP}.extra is a job name of the app ${APP}`) })
    expect(await row(SWEEP)).toMatchObject({ owner_app: APP })
    expect(await row('check_sla')).toMatchObject({ owner_app: null })
    await runDue()
    expect(calls()).toEqual([{ job: SWEEP, gone: [] }])
  })

  test('Admin may add a job whose dotted name no app holds', async ({ admin }) => {
    const saved = await admin.post<{ method: string }>('/api/save_row', { table: 'Scheduled Job', row: { method: 'nobody.job', cadence: 'hourly', enabled: false } })
    expect(saved.method).toBe('nobody.job')
  })

  test("the app's code never runs on a schedule row that is not the app's", async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    // Forced past the save path: the app's row moved aside, a platform row given its name.
    await sql`update scheduled_job set method = 'moved_aside', row_id = 'moved_aside' where method = ${SWEEP}`
    await sql`update scheduled_job set method = ${SWEEP} where method = 'check_sla'`
    await runDue()
    expect(calls()).toEqual([])
    expect(await sql`select outcome, error from job_execution where method = ${SWEEP}`)
      .toEqual([{ outcome: 'error', error: `The scheduled job ${SWEEP} is not the app ${APP}'s, so its code did not run` }])
  })

  test('Admin cannot delete it', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await expect(deleteDoc('Scheduled Job', SWEEP, 'Administrator')).rejects.toMatchObject({ message: expect.stringContaining(`This job belongs to the app ${APP}`) })
    expect(await row(SWEEP)).toMatchObject({ owner_app: APP })
  })

  test('after a restart, a job whose row someone else now holds is not loaded; the app\'s other jobs are', async ({ admin }) => {
    const dir = await writeApp({ jobs: [sweep, tidy] })
    expect(await discoverPackages([dir])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    // The row re-created without its owner, as a hand-made platform job.
    await sql`delete from scheduled_job where method = ${SWEEP}`
    await sql`insert into scheduled_job (row_id, method, cadence, enabled, description) values (${SWEEP}, ${SWEEP}, 'daily', true, 'Made by hand.')`
    await sql`delete from background_job where job_status = 'queued'`
    // A restart: the app's files are found again and its jobs reloaded.
    expect(await discoverPackages([dir])).toEqual([])
    await loadInstalledApps()
    await syncScheduledJobs()
    expect(jobRegistrant(SWEEP)).toBeNull()
    expect(jobRegistrant(`${APP}.tidy`)).toBe(APP)
    await runDue()
    expect(calls()).toEqual([])
    expect(await row(`${APP}.tidy`)).toMatchObject({ last_outcome: 'success', last_result: 'tidied' })
    expect(await row(SWEEP)).toMatchObject({ owner_app: null, description: 'Made by hand.' })
  })
})

describe('a dataset the job declares', () => {
  test('reaches the platform\'s dataset reads, cached and live, with no refusal', async ({ admin }) => {
    const datasets = { datasets: [{ name: 'exits', store: 'json', source: 'fbjobs-absent-source', query: 'select code, store from exits',
      columns: [{ name: 'code', type: 'text' }, { name: 'store', type: 'text' }], keys: ['code'], filters: { store: 'store' } }] }
    const job: Job = { name: 'read_declared', cadence: 'daily', description: 'Reads its own dataset.', datasets: ['exits'] }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: datasets })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    // Its source is not connected here, so both reads say so, as an app's reads do.
    expect(await row(`${APP}.read_declared`)).toMatchObject({ last_outcome: 'success',
      last_result: 'active: Jobs proof is not set up yet. An administrator needs to finish setting it up.; live: Jobs proof is not set up yet. An administrator needs to finish setting it up.' })
    expect(await sql`select 1 from access_log where "user" = ${`${APP}.read_declared`}`).toEqual([])
  })
})

describe('a dataset the job does not declare', () => {
  test('is refused for good and recorded, even when the handler catches it: one attempt, one email', async ({ admin, createUser }) => {
    await createUser({ email: 'reader@example.test', roles: ['System Manager'] })
    const job: Job = { name: 'mail_then_read', cadence: 'daily', description: 'Mails, then reads a dataset it does not declare.', grants: ['email_system_managers'] }
    expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    const method = `${APP}.mail_then_read`
    expect(await sql`select attempt, outcome, error from job_execution where method = ${method}`)
      .toEqual([{ attempt: 1, outcome: 'error', error: `The job ${method} has not declared the dataset it asked for` }])
    expect((await sql`select job_status from background_job where method = ${method} order by created_at`).map((r) => r.job_status)).toEqual(['failed', 'queued'])
    expect(await sql`select recipient from email_queue where subject = 'Before reading'`).toEqual([{ recipient: 'reader@example.test' }])
    expect(await sql`select operation, method from access_log where "user" = ${method}`)
      .toEqual([{ operation: 'app_access_denied', method: `${method}:dataset` }])
  })
})

describe('a refusal never repeats what the app passed', () => {
  test('a secret given as a dataset name, cached or live, caught or not, reaches no record and no alert', async ({ admin, createUser }) => {
    await createUser({ email: 'alert@example.test', roles: ['System Manager'] })
    const job: Job = { name: 'read_secret_name', cadence: 'daily', description: 'Reads a dataset named by its token.' }
    expect(await discoverPackages([await writeApp({ jobs: [job], extra: SECRETS })])).toEqual([])
    await withToken(() => admin.post('/api/install_app', { name: APP }))
    await withToken(runDue)
    const method = `${APP}.read_secret_name`
    expect(await sql`select outcome, error from job_execution where method = ${method}`)
      .toEqual([{ outcome: 'error', error: `The job ${method} has not declared the dataset it asked for` }])
    // Both reads were refused and recorded; the alert went out.
    expect(await sql`select method from access_log where "user" = ${method}`).toEqual([{ method: `${method}:dataset` }, { method: `${method}:dataset` }])
    expect((await sql`select 1 from email_queue where recipient = 'alert@example.test'`).length).toBeGreaterThan(0)
    expect(await leaksAnywhere()).toBe(false)
    expect(JSON.stringify(await sql`select * from access_log`)).not.toContain(TOKEN)
  })
})

describe('an upgrade lists what a kept job gains', () => {
  const tidy: Job = { name: 'tidy', cadence: 'daily', description: 'Tidy notes.' }
  const v2 = (job: Job, extra: Record<string, unknown>) => writeApp({ version: '2.0.0', jobs: [job], extra,
    migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })

  test('a kept job gains a dataset, listed', async ({ admin }) => {
    const datasets = { datasets: [{ name: 'exits', store: 'json', source: 'fbjobs-warehouse', query: 'select code, store from exits',
      columns: [{ name: 'code', type: 'text' }, { name: 'store', type: 'text' }], keys: ['code'], filters: { store: 'store' } }] }
    const v1 = await writeApp({ jobs: [tidy], extra: datasets })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    expect(await discoverPackages([v1, await v2({ ...tidy, datasets: ['exits'] }, datasets)])).toEqual([])
    expect(await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }))
      .toMatchObject({ jobs: [{ change: { name: 'tidy', gains: ['the dataset exits'] } }] })
  })

  test('a kept job gains an optional secret, listed', async ({ admin }) => {
    const secrets = { secrets: [{ name: 'FBJOBS_OPTIONAL', optional: true }] }
    const v1 = await writeApp({ jobs: [tidy], extra: secrets })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    expect(await discoverPackages([v1, await v2({ ...tidy, needs: ['FBJOBS_OPTIONAL'] }, secrets)])).toEqual([])
    expect(await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }))
      .toMatchObject({ jobs: [{ change: { name: 'tidy', gains: ['the secret FBJOBS_OPTIONAL'] } }] })
  })
})

describe('the instance settings file sets a job\'s cadence', () => {
  test('a dry run shows the change, the apply makes it, and Admin then shows the cadence locked', async ({ admin }) => {
    expect(await discoverPackages([await writeApp({ jobs: [sweep] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const file = { settings: { 'Scheduled Job': [{ row_id: SWEEP, cadence: 'every 4 hours', enabled: false }] } }
    const preview = await applyInstanceSettings(file, { by: 'Administrator', dryRun: true })
    expect(preview.changes).toEqual([
      { table: 'Scheduled Job', row_id: SWEEP, field: 'cadence', old: 'daily', new: 'every 4 hours' },
      { table: 'Scheduled Job', row_id: SWEEP, field: 'enabled', old: true, new: false },
    ])
    expect(await row(SWEEP)).toMatchObject({ cadence: 'daily' })
    await applyInstanceSettings(file, { by: 'Administrator' })
    expect(await row(SWEEP)).toMatchObject({ cadence: 'every 4 hours', enabled: false })
    expect(await admin.get(`/api/instance-settings/managed/Scheduled%20Job/${SWEEP}`)).toMatchObject({ fields: ['cadence', 'enabled'] })
    await expectApiError(admin.post('/api/save_row', { table: 'Scheduled Job', row: { row_id: SWEEP, cadence: 'hourly', updated_at: (await row(SWEEP)).updated_at } }),
      { status: 403, message: expect.stringContaining('Cadence on Scheduled Job fbjobsa.sweep is set in the instance settings file') })
  })

  test('a cadence that is not on the list is refused and nothing changes', async ({ admin: _admin }) => {
    const file = { settings: { 'Scheduled Job': [{ row_id: 'check_sla', cadence: 'fortnightly' }] } }
    const error = await applyInstanceSettings(file, { by: 'Administrator' }).catch((e: unknown) => e) as { fields?: Record<string, string> }
    expect(Object.keys(error.fields ?? {})).toEqual(['Scheduled Job.check_sla.cadence'])
    expect(await row('check_sla')).toMatchObject({ cadence: 'every minute' })
  })
})

describe('job capability arguments are checked by the platform', () => {
  for (const [name, error] of [
    ['disable_empty_person', 'disable needs a person'],
    ['disable_nonstring_person', 'disable needs a person'],
    ['disable_blank_reason', 'disable needs a reason'],
    ['disable_nonstring_reason', 'disable needs a reason'],
  ]) {
    test(`${name} cannot disable a person`, async ({ admin, createUser }) => {
      const target = await createUser({ email: 'invalid-disable@example.test', roles: [] })
      const job: Job = { name, cadence: 'daily', description: 'Checks a disable argument.', grants: ['read_people', 'disable_people'] }
      expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
      await admin.post('/api/install_app', { name: APP })
      await runDue()
      expect(await row(`${APP}.${name}`)).toMatchObject({ last_outcome: 'error', last_result: error })
      expect(await enabled(target.user)).toBe(true)
      expect(await sql`select operation from activity_log where "user" = ${`${APP}.${name}`}`).toEqual([])
    })
  }

  for (const name of ['mail_null', 'mail_string', 'mail_blank_subject', 'mail_nonstring_subject', 'mail_nonstring_body']) {
    test(`${name} rejects the app email and queues only the scheduler failure alert`, async ({ admin, createUser }) => {
      await createUser({ email: 'invalid-mail@example.test', roles: ['System Manager'] })
      const job: Job = { name, cadence: 'daily', description: 'Checks a mail argument.', grants: ['email_system_managers'] }
      expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
      await admin.post('/api/install_app', { name: APP })
      const before = await sql`select row_id from email_queue order by row_id`
      await runDue()
      expect(await row(`${APP}.${name}`)).toMatchObject({ last_outcome: 'error', last_result: 'An email needs a subject and a body' })
      const queued = await sql`select row_id, recipient, subject, body from email_queue order by row_id`
      expect(queued.filter(mail => !before.some(old => old.row_id === mail.row_id))).toEqual([{
        row_id: expect.any(String), recipient: 'invalid-mail@example.test',
        // #1330: the job by its title (its name in words), not its prefixed code.
        subject: `Scheduled job failed: ${name.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}`,
        body: expect.stringContaining('What failed: An email needs a subject and a body'),
      }])
    })
  }

  test('disabling an already disabled person makes no second write', async ({ admin, createUser }) => {
    const target = await createUser({ email: 'disable-once@example.test', roles: [] })
    const job: Job = { name: 'disable_twice', cadence: 'daily', description: 'Disables the same person twice.', grants: ['read_people', 'disable_people'] }
    expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    expect(await row(`${APP}.disable_twice`)).toMatchObject({ last_outcome: 'success', last_result: '[true,false]' })
    expect(await enabled(target.user)).toBe(false)
    expect(await sql`select operation from activity_log where "user" = ${`${APP}.disable_twice`}`)
      .toEqual([{ operation: `disabled ${target.user}: left` }])
  })

  test('protected disable targets are no-ops', async ({ admin, createUser }) => {
    const manager = await createUser({ email: 'protected@example.test', roles: ['System Manager'] })
    const job: Job = { name: 'disable_protected', cadence: 'daily', description: 'Tries protected disable targets.', grants: ['read_people', 'disable_people'] }
    expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await runDue()
    expect(await row(`${APP}.disable_protected`)).toMatchObject({ last_outcome: 'success', last_result: '[false,false,false]' })
    expect(await enabled(manager.user)).toBe(true)
    expect(await enabled('Administrator')).toBe(true)
    expect(await sql`select operation from activity_log where "user" = ${`${APP}.disable_protected`}`).toEqual([])
  })
})

describe('job upgrade defaults respect the installed choices', () => {
  test('an upgrade removes a grant from the running job', async ({ admin, createUser }) => {
    const target = await createUser({ email: 'downgraded-grant@example.test', roles: [] })
    await link(target.user, 'LEFT')
    const v1 = await writeApp({ jobs: [sweep] })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const v2 = await writeApp({ version: '2.0.0', jobs: [{ ...sweep, grants: ['read_people'] }],
      migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
    expect(await discoverPackages([v1, v2])).toEqual([])
    const plan = await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }) as { planId: string; jobs: unknown[] }
    expect(plan.jobs).toEqual([{ change: { name: 'sweep', grants: ['read_people'] } }])
    await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
    await admin.post('/api/activate_app_upgrade', { name: APP, version: '2.0.0' })
    await runDue()
    expect(await enabled(target.user)).toBe(true)
    expect(await row(SWEEP)).toMatchObject({ last_outcome: 'error', last_result: `The job ${SWEEP} has not declared the grant disable_people` })
    expect(await sql`select operation, method from access_log where "user" = ${SWEEP}`)
      .toEqual([{ operation: 'app_access_denied', method: `${SWEEP}:disable_people` }])
  })

  test('an unchanged job contributes no upgrade step', async ({ admin }) => {
    const v1 = await writeApp({ jobs: [sweep] })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    const v2 = await writeApp({ version: '2.0.0', jobs: [sweep],
      migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
    expect(await discoverPackages([v1, v2])).toEqual([])
    expect(await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' })).toMatchObject({ jobs: [] })
  })

  test('an upgrade keeps a file-managed cadence even when it equals the old default', async ({ admin }) => {
    const v1 = await writeApp({ jobs: [sweep] })
    expect(await discoverPackages([v1])).toEqual([])
    await admin.post('/api/install_app', { name: APP })
    await applyInstanceSettings({ settings: { 'Scheduled Job': [{ row_id: SWEEP, cadence: 'daily' }] } }, { by: 'Administrator' })
    const v2 = await writeApp({ version: '2.0.0', jobs: [{ ...sweep, cadence: 'hourly', description: 'New default description.' }],
      migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
    expect(await discoverPackages([v1, v2])).toEqual([])
    const plan = await admin.post('/api/preview_app_upgrade', { name: APP, version: '2.0.0' }) as { planId: string }
    await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
    await admin.post('/api/activate_app_upgrade', { name: APP, version: '2.0.0' })
    expect(await row(SWEEP)).toMatchObject({ cadence: 'daily', description: 'New default description.' })
    const pending = await sql`select repeat_every from background_job where method = ${SWEEP} and job_status = 'queued'`
    expect(pending.map((entry) => Number(entry.repeat_every))).toEqual([86400])
  })
})

test('discovery refuses a job name held by another app handler', async () => {
  const name = 'fbjobsdiscoveryowner'
  registerJob(`${name}.tidy`, async () => {}, 'anotherjobowner')
  expect(await discoverPackages([await writeApp({ name, jobs: [{ name: 'tidy', cadence: 'hourly', description: 'Tidy.' }] })])).toEqual([
    { path: expect.any(String), error: 'The job tidy would be registered as fbjobsdiscoveryowner.tidy, which the app anotherjobowner already uses' },
  ])
  expect(jobRegistrant(`${name}.tidy`)).toBe('anotherjobowner')
})

test('installation preserves a handler claimed by another app after discovery', async ({ admin }) => {
  const name = 'fbjobsinstallowner'
  expect(await discoverPackages([await writeApp({ name, jobs: [{ name: 'tidy', cadence: 'hourly', description: 'Tidy.' }] })])).toEqual([])
  registerJob(`${name}.tidy`, async () => {}, 'otherinstallowner')
  await expectApiError(admin.post('/api/install_app', { name }), {
    status: 409, message: expect.stringContaining('already registered by the app otherinstallowner'),
  })
  expect(jobRegistrant(`${name}.tidy`)).toBe('otherinstallowner')
  expect(await sql`select 1 from installed_app where name=${name}`).toEqual([])
  expect(await sql`select 1 from scheduled_job where method=${`${name}.tidy`}`).toEqual([])
})

test('removing an upgraded job preserves a replacement schedule owned elsewhere', async ({ admin }) => {
  const v1 = await writeApp({ jobs: [sweep] })
  expect(await discoverPackages([v1])).toEqual([])
  await admin.post('/api/install_app', { name: APP })
  const v2 = await writeApp({ version: '2.0.0', jobs: [],
    migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
  expect(await discoverPackages([v1, v2])).toEqual([])
  const plan = await admin.post<{ planId: string }>('/api/preview_app_upgrade', { name: APP, version: '2.0.0' })
  // Model a restored schedule whose owner changed after preview. Upgrade
  // removal must not erase another owner's row or its already queued run.
  await sql`update scheduled_job set owner_app='replacementowner', description='Replacement schedule' where method=${SWEEP}`
  const before = await sql`select row_id from background_job where method=${SWEEP} and job_status='queued' order by row_id`
  expect(before).toHaveLength(1)
  await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
  expect(await row(SWEEP)).toMatchObject({ owner_app: 'replacementowner', description: 'Replacement schedule' })
  expect(await sql`select row_id from background_job where method=${SWEEP} and job_status='queued' order by row_id`).toEqual(before)
})

test('an upgrade preserves a replacement schedule held by another owner', async ({ admin }) => {
  const v1 = await writeApp({ jobs: [sweep] })
  expect(await discoverPackages([v1])).toEqual([])
  await admin.post('/api/install_app', { name: APP })
  const v2 = await writeApp({ version: '2.0.0', jobs: [{ ...sweep, description: 'A revised default.' }],
    migrations: [{ id: 'jobs_v2', fromVersion: '1.0.0', toVersion: '2.0.0', operations: [] }] })
  expect(await discoverPackages([v1, v2])).toEqual([])
  const plan = await admin.post<{ planId: string }>('/api/preview_app_upgrade', { name: APP, version: '2.0.0' })
  // As with removal, a restored row held by another owner must not receive
  // this app's changed defaults. Ordinary edits cannot reassign app jobs.
  await sql`update scheduled_job set owner_app='replacementowner', description='Keep their description' where method=${SWEEP}`
  await admin.post('/api/upgrade_app', { name: APP, version: '2.0.0', planId: plan.planId })
  expect(await row(SWEEP)).toMatchObject({ owner_app: 'replacementowner', cadence: 'daily', description: 'Keep their description' })
})


test('a people-reading job receives missing optional profile values as null', async ({ admin, createUser }) => {
  const job: Job = { name: 'read_profile', cadence: 'hourly', description: 'Read optional person profile data.', grants: ['read_people'] }
  expect(await discoverPackages([await writeApp({ jobs: [job] })])).toEqual([])
  await admin.post('/api/install_app', { name: APP })
  const person = await createUser({ roles: [], fullName: 'Optional profile', email: 'optional-job-profile@example.test' })
  const before = await admin.get<Record<string, unknown>>(`/api/table/Person/${person.user}`)
  const cleared = await admin.post('/api/save_row', { table: 'Person', row: {
    row_id: person.user, updated_at: before.updated_at, username: before.username || 'optional_job_profile', full_name: null, email: null,
  } })
  expect(cleared).toMatchObject({ enabled: true, full_name: null, email: null })
  await runDue()
  expect(calls()).toEqual([{ job: `${APP}.read_profile`, people: [{
    person: person.user, full_name: null, email: null, privileged: false, identifiers: {},
  }] }])
})
