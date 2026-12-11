// #1553: what a ticket knows for the queue: its priority, who it waits on, its status group, the raiser's
// replies, and its two targets. Tickets' actions and reads over HTTP against the sandboxed server.
import { describe, expect } from 'vitest'
import { test as pgTest } from './pg-test'
import { sql } from '../src/db'
import { pinning, Tickets, type TicketsFixtures } from './tickets-world'
import { DEFAULT_TARGETS, dueTimes, targetsFrom } from '../../../example-apps/tickets/src/working-time'

const test = pgTest.extend<TicketsFixtures>(pinning)
// A week that never closes, so a test's working time is the time on the clock whenever it runs.
const ALWAYS_OPEN = { working_days: [0, 1, 2, 3, 4, 5, 6], day_start: '00:00', day_end: '23:59' }
const queued = async (t: Tickets) => (await t.read('queue', {}, 'Support')).tickets.find((row: any) => row.row_id === t.ticket.row_id)
const mail = (t: Tickets) => sql`select recipient, subject, body from email_queue where ref_table = 'tickets.ticket' and reference_name = ${t.ticket.row_id} order by created_at`
const said = async (t: Tickets) => (await t.open('Anjali')).events.map((e: any) => ({ text: e.text, by: e.by }))
async function report(admin: any, createUser: any) {
  const t = new Tickets(admin, createUser)
  await t.create('report', { format: 'Excel' }, 'Sales report is late')
  return t
}

describe('Tickets: priority (#1553)', () => {
  test('a ticket starts Normal and New, with its two targets counted from when it was raised', async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    const row = await queued(t)
    expect(row).toMatchObject({ priority: 'Normal', group: 'New', waiting_on: null, first_reply_at: null })
    expect({ reply_by: row.reply_by, resolve_by: row.resolve_by }).toEqual(dueTimes(Date.parse(row.state_changed_at), 'Normal', 0, DEFAULT_TARGETS))
    expect((await t.read('session', {}, 'Anjali'))).toMatchObject({ priorities: ['Urgent', 'High', 'Normal', 'Low'],
      targets: { first_reply_hours: 4, resolve_days: { Urgent: 1, High: 2, Normal: 5, Low: 10 } } })
  })

  test('support sets the priority and the resolve-by target follows it; the raiser cannot', async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    const refused = await t.action('edit', { priority: 'Urgent' }, 'Anjali', true)
    expect(refused.status).not.toBe(200)
    expect(JSON.stringify(refused.body)).toMatch(/Only support may triage/)
    expect((await t.action('edit', { priority: 'Soon' }, 'Support', true)).status).not.toBe(200)
    await t.action('edit', { priority: 'Urgent' }, 'Support')
    const row = await queued(t)
    expect(row.priority).toBe('Urgent')
    expect(row.resolve_by).toBe(dueTimes(Date.parse(row.created_at), 'Urgent', 0, DEFAULT_TARGETS).resolve_by)
    // The change is history: what it was and what it became.
    const edit = (await t.open('Support')).privateEvents.filter((e: any) => e.operation === 'edit').at(-1)
    expect(JSON.parse(edit.text)).toMatchObject({ priority: 'Urgent', priority_before: 'Normal' })
  })

  test("an instance's own targets are the ones a new ticket is given", async ({ admin, createUser }) => {
    const t = new Tickets(admin, createUser)
    await t.setup()
    const own = { ...ALWAYS_OPEN, first_reply_hours: 1, resolve_days: { Normal: 2 } }
    await t.configure({ targets: own })
    await t.create('report', { format: 'Excel' }, 'Sales report is late')
    const row = await queued(t)
    expect({ reply_by: row.reply_by, resolve_by: row.resolve_by }).toEqual(dueTimes(Date.parse(row.state_changed_at), 'Normal', 0, targetsFrom(own)))
    expect(Date.parse(row.reply_by) - Date.parse(row.state_changed_at)).toBe(3_600_000)
  })
})

describe('Tickets: status groups (#1553)', () => {
  test('a built-in ticket is New, then In Progress, then Done', async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    const raised = (await queued(t)).state_changed_at
    await t.action('start', {}, 'Support')
    const started = await queued(t)
    expect(started.group).toBe('In Progress')
    expect(Date.parse(started.state_changed_at)).toBeGreaterThan(Date.parse(raised))
    await t.action('resolve', { reason: 'Sent', reference: 'mail-1' }, 'Support')
    expect((await queued(t)).group).toBe('Done')
    expect((await t.open('Anjali')).ticket.group).toBe('Done')
  })

  test('a type names its own waiting states; they must be states, and not done ones', async ({ admin, createUser }) => {
    const t = new Tickets(admin, createUser)
    await t.setup()
    const type = { type_key: 'vendor_query', label: 'Vendor query', enabled: true, states: 'Raised\nWith vendor\nAnswered\nClosed', done_states: 'Closed' }
    const save = (row: object) => t.call('Administrator', '/api/save_row', { table: 'tickets.ticket_type', row })
    expect((await save({ ...type, waiting_states: 'With supplier' })).status).not.toBe(200)
    expect((await save({ ...type, waiting_states: 'Closed' })).status).not.toBe(200)
    expect((await save({ ...type, waiting_states: 'With vendor' })).status).toBe(201)
    await t.action('create', { title: 'Price list', original: 'Price list', kind: 'vendor_query', details: {} }, 'Anjali')
    expect((await queued(t)).group).toBe('New')
    await t.action('edit', { state: 'With vendor' }, 'Support')
    expect((await queued(t)).group).toBe('Waiting')
    await t.action('edit', { state: 'Answered' }, 'Support')
    expect((await queued(t)).group).toBe('In Progress')
    expect((await t.read('form', {}, 'Anjali')).types.find((x: any) => x.key === 'vendor_query').waiting).toEqual(['With vendor'])
  })
})

describe('Tickets: waiting on someone, and the raiser replies (#1553)', () => {
  test('support marks a ticket as waiting and clears it; only support may, and only on a known party', async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    expect((await t.action('edit', { waiting_on: 'Requester' }, 'Anjali', true)).status).not.toBe(200)
    expect((await t.action('edit', { waiting_on: 'The moon' }, 'Support', true)).status).not.toBe(200)
    await t.action('edit', { waiting_on: 'Third party' }, 'Support')
    const waiting = await queued(t)
    expect(waiting).toMatchObject({ waiting_on: 'Third party', group: 'Waiting' })
    expect(Date.parse(waiting.waiting_since)).toBeGreaterThan(Date.now() - 60_000)
    await t.action('edit', { waiting_on: null }, 'Support')
    expect(await queued(t)).toMatchObject({ waiting_on: null, waiting_since: null, group: 'New' })
  })

  test('a ticket that moves stops waiting', async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    await t.action('edit', { waiting_on: 'Third party' }, 'Support')
    await t.action('start', {}, 'Support')
    expect(await queued(t)).toMatchObject({ waiting_on: null, group: 'In Progress' })
  })

  test("the raiser's reply joins the public thread, ends the wait and is emailed to the assignee", async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    await t.action('edit', { assigned_to: t.ids.Bala }, 'Support')
    await t.action('edit', { public_update: 'Which month do you need?', waiting_on: 'Requester' }, 'Support')
    expect(await queued(t)).toMatchObject({ waiting_on: 'Requester', group: 'Waiting' })
    await t.action('reply', { text: 'October, please' }, 'Anjali')
    expect(await queued(t)).toMatchObject({ waiting_on: null, group: 'New' })
    expect(await said(t)).toEqual([{ text: 'Which month do you need?', by: t.ids.Support }, { text: 'October, please', by: t.ids.Anjali }])
    const sent = await mail(t)
    expect(sent.map(m => [m.recipient, m.subject])).toEqual([
      ['bala@people.example.test', 'Ticket assigned to you: Sales report is late'],
      ['anjali@people.example.test', 'Update on your ticket: Sales report is late'],
      ['bala@people.example.test', 'Reply on a ticket assigned to you: Sales report is late'],
    ])
    expect(sent[1]!.body).toContain('Support wrote on')
    expect(sent[1]!.body).toContain('Which month do you need?')
    expect(sent[2]!.body).toContain('October, please')
  })

  test('only the raiser replies; a reply to an unassigned ticket emails nobody', async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    for (const other of ['Support', 'Colleague']) {
      const refused = await t.action('reply', { text: 'Me too' }, other, true)
      expect(refused.status, other).not.toBe(200)
    }
    expect((await t.action('reply', { text: '   ' }, 'Anjali', true)).status).not.toBe(200)
    await t.action('reply', { text: 'Any news?' }, 'Anjali')
    expect(await said(t)).toEqual([{ text: 'Any news?', by: t.ids.Anjali }])
    expect(await mail(t)).toEqual([])
  })
})

describe('Tickets: targets (#1553)', () => {
  test("support's first public update is the first reply; a later one leaves it; the raiser's own word is not one", async ({ admin, createUser }) => {
    const t = await report(admin, createUser)
    await t.action('reply', { text: 'Any news?' }, 'Anjali')
    expect((await queued(t)).first_reply_at).toBeNull()
    await t.action('edit', { public_update: 'Looking now' }, 'Support')
    const first = (await queued(t)).first_reply_at
    expect(Date.parse(first)).toBeGreaterThan(Date.now() - 60_000)
    await t.action('edit', { public_update: 'Found it' }, 'Support')
    expect((await queued(t)).first_reply_at).toBe(first)
  })

  test('the time a ticket waits on the requester is given back to its resolve-by target', async ({ admin, createUser }) => {
    const t = new Tickets(admin, createUser)
    await t.setup()
    await t.configure({ targets: ALWAYS_OPEN })
    await t.create('report', { format: 'Excel' }, 'Sales report is late')
    const before = await queued(t)
    await t.action('edit', { waiting_on: 'Requester' }, 'Support')
    // As if the wait began three hours ago.
    await sql`update tickets.ticket set waiting_since = ${new Date(Date.now() - 3 * 3_600_000).toISOString()} where row_id = ${t.ticket.row_id}`
    await t.action('reply', { text: 'Here it is' }, 'Anjali')
    const after = await queued(t)
    const paused = Number(after.paused_minutes)
    expect(paused).toBeGreaterThanOrEqual(179)
    expect(paused).toBeLessThanOrEqual(181)
    expect(after.resolve_by).toBe(dueTimes(Date.parse(after.created_at), 'Normal', paused, targetsFrom(ALWAYS_OPEN)).resolve_by)
    expect(Date.parse(after.resolve_by) - Date.parse(before.resolve_by)).toBeGreaterThan(178 * 60_000)
    // A wait on a third party is not the requester's time: the target stays.
    await t.action('edit', { waiting_on: 'Third party' }, 'Support')
    await sql`update tickets.ticket set waiting_since = ${new Date(Date.now() - 3 * 3_600_000).toISOString()} where row_id = ${t.ticket.row_id}`
    await t.action('edit', { waiting_on: null }, 'Support')
    expect((await queued(t)).resolve_by).toBe(after.resolve_by)
    // A later change of priority keeps the time given back.
    await t.action('edit', { priority: 'High' }, 'Support')
    expect((await queued(t)).resolve_by).toBe(dueTimes(Date.parse(after.created_at), 'High', paused, targetsFrom(ALWAYS_OPEN)).resolve_by)
  })
})
