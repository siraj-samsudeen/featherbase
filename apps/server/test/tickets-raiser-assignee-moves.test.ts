import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect } from 'vitest'
import type { TestClient, CreateUserFn } from 'feather-testing-postgres'
import { test as pgTest } from './pg-test'
import { discoverPackages } from '../src/runtime-packages'
import { sql } from '../src/db'
import { pinning, TICKETS_DIRECTORY, type Ticket } from './tickets-world'

// #1492: on a plain ticket the raiser and the assignee start, resolve and reopen it as support does,
// the assignee hands it on, and every move is history the raiser, the assignee and support read.
const test = pgTest.extend<{ admin: TestClient; createUser: CreateUserFn }>(pinning)
type Person = TestClient & { user: string }
const call = async (client: TestClient, name: string, payload: object) => {
  const response = await client.fetch(`/api/app_actions/tickets/${name}`, { method: 'POST', body: JSON.stringify({ idempotencyKey: randomUUID(), payload }) })
  return { status: response.status, body: await response.json() as any }
}
const act = async (client: TestClient, name: string, payload: object) => {
  const reply = await call(client, name, payload)
  expect(reply.status, JSON.stringify(reply.body)).toBe(200)
  return reply.body.result.ticket as Ticket
}
const read = async (client: TestClient, name: string, payload: object = {}) =>
  (await client.post<any>(`/api/app_reads/tickets/${name}`, { payload })).result.answer
const detail = (client: TestClient, ticket: Ticket) => read(client, 'detail', { row_id: ticket.row_id })
const revision = (ticket: Ticket) => ({ row_id: ticket.row_id, updated_at: ticket.updated_at })
async function refused(client: TestClient, name: string, ticket: Ticket, payload: object, message: RegExp) {
  const reply = await call(client, name, { ...revision(ticket), ...payload })
  expect(reply.status, JSON.stringify(reply.body)).not.toBe(200)
  expect(JSON.stringify(reply.body)).toMatch(message)
  const [kept] = await sql`select ticket_state, assigned_to from tickets.ticket where row_id = ${ticket.row_id}`
  expect(kept).toEqual({ ticket_state: ticket.ticket_state, assigned_to: ticket.assigned_to ?? null })
}
async function setting(admin: TestClient, name: string, value: unknown) {
  const filters = encodeURIComponent(JSON.stringify([['row_id', '=', `tickets.${name}`]]))
  const current = (await admin.get<any>(`/api/table/App%20Setting?filters=${filters}&fields=${encodeURIComponent('["row_id","updated_at"]')}`)).data[0]
  await admin.post('/api/save_row', { table: 'App Setting', row: { row_id: `tickets.${name}`, updated_at: current?.updated_at, value: JSON.stringify(value) } })
}
async function world(admin: TestClient, createUser: CreateUserFn) {
  await discoverPackages([TICKETS_DIRECTORY])
  await admin.post('/api/install_app', { name: 'tickets' })
  const person = (name: string, roles?: string[]) => createUser({ email: `${name}@tickets.example.test`, fullName: name, ...(roles ? { roles } : {}) }) as Promise<Person>
  const raiser = await person('raiser')
  const worker = await person('worker')
  const next = await person('next')
  const colleague = await person('colleague')
  const support = await person('support', ['Tickets Support'])
  await setting(admin, 'support_users', [support.user])
  await setting(admin, 'assignees', [worker.user, next.user])
  const raise = async (kind = 'generic', details: object = {}) =>
    act(raiser, 'create', { title: 'The printer is jammed', original: 'The printer on the second floor is jammed', kind, details })
  // Support assigns, as it does today; from then on the assignee works the ticket.
  const assigned = async (to: Person = worker) => act(support, 'edit', { ...revision(await raise()), assigned_to: to.user })
  return { raiser, worker, next, colleague, support, raise, assigned }
}
const moves = (answer: any) => (answer.privateEvents ?? answer.moveHistory ?? []).filter((e: any) => ['start', 'resolve', 'reopen', 'hand_over', 'cancel'].includes(e.operation))
  .map((e: any) => ({ operation: e.operation, by: e.by, ...JSON.parse(e.text) }))

describe('Tickets: the raiser and the assignee move a plain ticket (#1492)', () => {
  test('the version step adds the hidden column a private ticket keeps its moves in', async () => {
    const manifest = JSON.parse(await readFile(resolve(TICKETS_DIRECTORY, 'featherbase.json'), 'utf8'))
    expect(manifest.migrations.at(-3)).toEqual({ id: 'raiser_assignee_moves', fromVersion: '0.2.25', toVersion: '0.2.26', operations: [
      { kind: 'addColumn', table: 'tickets.ticket', column: { column_name: 'moves', label: 'Its moves in history (JSON)', column_type: 'Text', hidden: true } }] })
  })

  test('the raiser starts, resolves and reopens their own request, each with what it needs', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    let ticket = await w.raise()
    expect((await detail(w.raiser, ticket)).moves).toEqual({ start: true, resolve: true, reopen: false, cancel: true })
    ticket = await act(w.raiser, 'start', revision(ticket))
    expect(ticket.ticket_state).toBe('In progress')
    await refused(w.raiser, 'start', ticket, {}, /Only a new ticket can be started/)
    await refused(w.raiser, 'resolve', ticket, {}, /Resolution reason is required/)
    ticket = await act(w.raiser, 'resolve', { ...revision(ticket), reason: 'Printer works again' })
    expect(ticket.ticket_state).toBe('Resolved')
    expect((await detail(w.raiser, ticket)).moves).toEqual({ start: false, resolve: false, reopen: true, cancel: false })
    await refused(w.raiser, 'reopen', ticket, {}, /Reopening reason is required/)
    ticket = await act(w.raiser, 'reopen', { ...revision(ticket), reason: 'Jammed again' })
    expect(ticket.ticket_state).toBe('In progress')
  })

  test('the assignee, not support, moves the ticket too', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    let ticket = await w.assigned()
    ticket = await act(w.worker, 'start', revision(ticket))
    ticket = await act(w.worker, 'resolve', { ...revision(ticket), reason: 'Toner replaced' })
    expect(ticket.ticket_state).toBe('Resolved')
    ticket = await act(w.worker, 'reopen', { ...revision(ticket), reason: 'Still streaky' })
    expect(ticket.ticket_state).toBe('In progress')
  })

  test('anyone else is refused by the server, and offered nothing', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    const ticket = await w.assigned()
    expect((await detail(w.colleague, ticket)).moves).toBeUndefined()
    await refused(w.colleague, 'start', ticket, {}, /Not authorized to change this request/)
    await refused(w.colleague, 'resolve', ticket, { reason: 'Not mine' }, /Not authorized to change this request/)
    await refused(w.colleague, 'hand_over', ticket, { to: w.next.user }, /Only the ticket's assignee or Tickets support may hand it over/)
    const resolved = await act(w.support, 'resolve', { ...revision(ticket), reason: 'Done', reference: 'Checked' })
    await refused(w.colleague, 'reopen', resolved, { reason: 'Not mine' }, /Not authorized to change this request/)
  })

  test('an access request keeps its approval steps for its raiser', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    const ticket = await w.raise('access', { email: 'raiser@example.com', scope: 'Gold sales, read only' })
    expect((await detail(w.raiser, ticket)).moves).toBeUndefined()
    await refused(w.raiser, 'resolve', ticket, { reason: 'I have it now' }, /Not authorized to change this request/)
    await refused(w.raiser, 'start', ticket, {}, /Not authorized to change this request/)
  })

  test('a type with actions still moves only through them, whoever asks', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    await admin.post('/api/save_row', { table: 'tickets.ticket_type', row: { type_key: 'repair', label: 'Repair', enabled: true,
      states: 'Raised\nFixed', done_states: 'Fixed', transitions: JSON.stringify([{ state: 'Raised', action: 'Fix', next_state: 'Fixed', allowed: 'any' }]) } })
    const ticket = await w.raise('repair')
    expect((await detail(w.raiser, ticket)).moves).toBeUndefined()
    await refused(w.raiser, 'resolve', ticket, { reason: 'Fixed it' }, /Repair moves only through its actions/)
    await refused(w.raiser, 'start', ticket, {}, /Repair moves only through its actions/)
    await refused(w.support, 'start', ticket, {}, /Repair moves only through its actions/)
  })

  test('a type without actions starts at its first state and resolves to a done state', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    await admin.post('/api/save_row', { table: 'tickets.ticket_type', row: { type_key: 'errand', label: 'Errand', enabled: true,
      states: 'Asked\nDoing\nDone', done_states: 'Done', reopen_state: 'Doing' } })
    let ticket = await w.raise('errand')
    ticket = await act(w.raiser, 'start', revision(ticket))
    expect(ticket.ticket_state).toBe('Doing')
    ticket = await act(w.raiser, 'resolve', { ...revision(ticket), reason: 'Bought the toner' })
    expect(ticket.ticket_state).toBe('Done')
    ticket = await act(w.raiser, 'reopen', { ...revision(ticket), reason: 'Wrong toner' })
    expect(ticket.ticket_state).toBe('Doing')
  })

  test('the assignee hands the ticket on: the new assignee is emailed and the old one loses its rights', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    let ticket = await w.assigned()
    expect((await detail(w.worker, ticket)).handOver.map((p: any) => p.row_id).sort()).toEqual([w.next.user, w.support.user].sort())
    expect((await detail(w.raiser, ticket)).handOver).toBeUndefined()
    await refused(w.raiser, 'hand_over', ticket, { to: w.next.user }, /Only the ticket's assignee or Tickets support may hand it over/)
    await refused(w.worker, 'hand_over', ticket, { to: w.colleague.user }, /one of the people Tickets assigns work to/)
    await refused(w.worker, 'hand_over', ticket, { to: w.worker.user }, /already assigned/)
    ticket = await act(w.worker, 'hand_over', { ...revision(ticket), to: w.next.user })
    expect(ticket.assigned_to).toBe(w.next.user)
    const mail = await sql`select recipient, subject from email_queue where ref_table = 'tickets.ticket' and reference_name = ${ticket.row_id}`
    expect(mail.map(row => row.recipient)).toContain('next@tickets.example.test')
    await refused(w.worker, 'resolve', ticket, { reason: 'Done' }, /Not authorized to change this request/)
    await refused(w.worker, 'hand_over', ticket, { to: w.worker.user }, /Only the ticket's assignee or Tickets support may hand it over/)
    // The new assignee reads the request and moves the ticket.
    expect((await detail(w.next, ticket)).details.original).toBe('The printer on the second floor is jammed')
    expect((await detail(w.worker, ticket)).details).toBeUndefined()
    ticket = await act(w.next, 'resolve', { ...revision(ticket), reason: 'Toner replaced' })
    expect(ticket.ticket_state).toBe('Resolved')
  })

  test('every move is history the raiser, the assignee and support read; nobody else, and no internal note', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    let ticket = await w.assigned()
    await act(w.support, 'note', { ...revision(ticket), text: 'Raiser keeps jamming it' })
    ticket = (await detail(w.support, ticket)).ticket
    ticket = await act(w.worker, 'start', revision(ticket))
    ticket = await act(w.worker, 'resolve', { ...revision(ticket), reason: 'Toner replaced' })
    const expected = [
      { operation: 'start', by: w.worker.user, from: 'New', to: 'In progress' },
      { operation: 'resolve', by: w.worker.user, from: 'In progress', to: 'Resolved', reason: 'Toner replaced' },
    ]
    for (const reader of [w.raiser, w.worker, w.support]) expect(moves(await detail(reader, ticket))).toEqual(expected)
    expect(JSON.stringify(await detail(w.raiser, ticket))).not.toContain('Raiser keeps jamming it')
    expect((await detail(w.colleague, ticket))).not.toHaveProperty('moveHistory')
    expect((await detail(w.raiser, ticket)).privateEvents).toBeUndefined()
    // A hand-over is history too; the new assignee reads what came before, the old one no longer does.
    ticket = await act(w.worker, 'reopen', { ...revision(ticket), reason: 'Still streaky' })
    ticket = await act(w.worker, 'hand_over', { ...revision(ticket), to: w.next.user })
    const all = [...expected,
      { operation: 'reopen', by: w.worker.user, from: 'Resolved', to: 'In progress', reason: 'Still streaky' },
      { operation: 'hand_over', by: w.worker.user, handed_from: w.worker.user, handed_to: w.next.user }]
    for (const reader of [w.raiser, w.next, w.support]) expect(moves(await detail(reader, ticket))).toEqual(all)
    expect((await detail(w.raiser, ticket)).names[w.next.user]).toBe('next')
    expect(await sql`select 1 from share where share_table = 'tickets.event' and person = ${w.worker.user}`).toEqual([])
  })

  test('a ticket raised by accident is cancelled with a reason: closed, not resolved, in its history, and reopenable', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    let ticket = await w.assigned()
    expect((await detail(w.raiser, ticket)).moves).toEqual({ start: true, resolve: true, reopen: false, cancel: true })
    await refused(w.raiser, 'cancel', ticket, {}, /Cancelling reason is required/)
    await refused(w.colleague, 'cancel', ticket, { reason: 'Not mine' }, /Not authorized to change this request/)
    ticket = await act(w.raiser, 'cancel', { ...revision(ticket), reason: 'Raised by accident' })
    expect(ticket.ticket_state).toBe('Cancelled')
    expect((await read(w.raiser, 'queue', { state: 'open' })).tickets.map((t: any) => t.row_id)).not.toContain(ticket.row_id)
    expect((await detail(w.worker, ticket)).moves).toEqual({ start: false, resolve: false, reopen: true, cancel: false })
    await refused(w.worker, 'cancel', ticket, { reason: 'Again' }, /Only an open ticket can be cancelled/)
    await refused(w.worker, 'resolve', ticket, { reason: 'Done' }, /already closed/)
    expect(moves(await detail(w.worker, ticket))).toEqual([{ operation: 'cancel', by: w.raiser.user, from: 'New', to: 'Cancelled', reason: 'Raised by accident' }])
    ticket = await act(w.worker, 'reopen', { ...revision(ticket), reason: 'It was needed after all' })
    expect(ticket.ticket_state).toBe('In progress')
    // An access request is not cancelled by its raiser: it keeps its approval steps.
    const access = await w.raise('access', { email: 'raiser@example.com', scope: 'Gold sales, read only' })
    await refused(w.raiser, 'cancel', access, { reason: 'Oops' }, /Not authorized to change this request/)
  })

  test('an assignee without support rights is told they are assignable, so their Assigned To Me view shows; a raiser is not', async ({ admin, createUser }) => {
    const w = await world(admin, createUser)
    expect((await read(w.worker, 'session')).capabilities).toMatchObject({ support: false, assignable: true })
    expect((await read(w.support, 'session')).capabilities).toMatchObject({ support: true, assignable: true })
    expect((await read(w.raiser, 'session')).capabilities).toMatchObject({ support: false, assignable: false })
  })
})

describe('Tickets: the queue says when each ticket was raised (#1535)', () => {
  test('each ticket of the queue carries when it was raised, for anyone who can see it', async ({ admin, createUser }) => {
    expect(await discoverPackages([TICKETS_DIRECTORY])).toEqual([])
    await admin.post('/api/install_app', { name: 'tickets' })
    const raiser = await createUser({ email: 'raised-when@people.example.test', fullName: 'Raised When', roles: ['All'] })
    const ticket = await act(raiser, 'create', { title: 'When was this raised', original: 'When was this raised', kind: 'report', details: { format: 'Excel' } })
    const listed = (await read(raiser, 'queue')).tickets.find((row: Ticket) => row.row_id === ticket.row_id)
    expect(Date.parse(listed.created_at)).toBeGreaterThan(Date.now() - 60_000)
    expect((await detail(raiser, ticket)).ticket.created_at).toBe(listed.created_at)
  })
})
