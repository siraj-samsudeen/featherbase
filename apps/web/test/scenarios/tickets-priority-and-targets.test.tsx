// tickets-priority-and-targets (#1553), each fenced scenario of the capability's spec step by step:
// Tickets' own page rendered in jsdom against the real in-process server.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe } from 'vitest'
import { scenarioFor } from 'server/test/scenario'
import { sql } from 'server/src/db'
import { pinning, Tickets, type Ticket } from 'server/test/tickets-world'
import { test as base, expect } from '../pg-test'
import { openTickets, selectTicket, sidebar, ticketOpens } from '../tickets-page'

const test = base.extend(pinning)
const scenario = scenarioFor(test, 'tickets-priority-and-targets')
const TITLE = 'Sales report is late'
const RAISED = 'Anjali raised a ticket and support has it open'
const LATE = 'Anjali raised a ticket whose targets have passed'

async function raise(t: Tickets): Promise<Ticket> {
  await t.create('report', { format: 'Excel' }, TITLE)
  return t.ticket
}
async function openAs(t: Tickets, actor: string) {
  const { session } = await openTickets(t.people[actor]!)
  await ticketOpens(selectTicket(session, t.ticket.row_id))
}
/** Both targets an hour gone, as if the ticket had sat. */
const pastTargets = (ticket: Ticket) => {
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
  return sql`update tickets.ticket set reply_by = ${hourAgo}, resolve_by = ${hourAgo} where row_id = ${ticket.row_id}`
}
/** A fact of the ticket's header, by its name. */
const panel = () => screen.getByRole('complementary', { name: 'Properties' })
const fact = (name: string) => within(panel()).getAllByRole('term').find(dt => dt.textContent === name)?.nextElementSibling as HTMLElement | undefined
const line = () => within(screen.getByRole('main')).getAllByRole('button').find(el => el.classList.contains('ticket') && el.textContent?.includes(TITLE))!
const flags = () => [...line().querySelectorAll('.flag')].map(el => el.textContent ?? '')
const navRow = (name: RegExp) => [...sidebar().querySelectorAll(':scope > :is(button, a)')].find(el => name.test(el.textContent ?? '')) as HTMLElement | undefined
const thread = () => within(screen.getByRole('list', { name: 'Updates' })).getAllByRole('listitem').map(item => item.textContent ?? '')
const choose = (label: string, value: string) => fireEvent.change(within(panel()).getByRole('combobox', { name: label }), { target: { value } })
/** The view lists the ticket, and counts it. */
async function viewLists(name: RegExp) {
  const row = await waitFor(() => { const found = navRow(name); expect(found, `the shared navigation lists ${name}`).toBeTruthy(); return found! }, { timeout: 8000 })
  fireEvent.click(row)
  await waitFor(() => expect(line()).toBeTruthy(), { timeout: 8000 })
}

describe('tickets-priority-and-targets', () => {
  scenario('Support raises the priority', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(RAISED, async () => { await raise(t); await openAs(t, 'Support') })
    await step('the user sets its priority to Urgent', () => {
      expect(within(panel()).getByRole('combobox', { name: 'Priority' })).toHaveValue('Normal')
      choose('Priority', 'Urgent')
    })
    await step('the ticket shows Urgent', () => waitFor(() => expect(within(panel()).getByRole('combobox', { name: 'Priority' })).toHaveValue('Urgent'), { timeout: 8000 }))
    await step('its line in the queue is marked Urgent', () => waitFor(() => expect(flags()).toContain('Urgent'), { timeout: 8000 }))
    await step('Anjali opens the ticket', () => openAs(t, 'Anjali'))
    await step('Anjali sees Urgent and cannot change it', () => {
      expect(fact('Priority')).toHaveTextContent('Urgent')
      expect(within(panel()).queryByRole('combobox', { name: 'Priority' })).toBeNull()
    })
  })

  scenario('Waiting on the requester', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(RAISED, async () => { await raise(t); await openAs(t, 'Support') })
    await step('the user marks it as waiting on the requester', () => choose('Waiting On', 'Requester'))
    await step('the ticket and its line in the queue say it is waiting on the requester', async () => {
      await waitFor(() => expect(within(panel()).getByRole('combobox', { name: 'Waiting On' })).toHaveValue('Requester'), { timeout: 8000 })
      await waitFor(() => expect(flags().some(flag => /^Waiting on the requester · \d+m$/.test(flag)), flags().join(', ')).toBe(true), { timeout: 8000 })
    })
    await step('the view of tickets waiting on a requester lists it', () => viewLists(/^Waiting On Requester\s*1\s*$/))
  })

  scenario('A question and its answer', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(RAISED, async () => { await raise(t); await openAs(t, 'Support') })
    await step('the user asks a question in a public update and sets the ticket to wait on the requester', () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Public update' }), { target: { value: 'Which month do you need?' } })
      fireEvent.click(screen.getByRole('checkbox', { name: 'Then wait on the requester' }))
      fireEvent.click(screen.getByRole('button', { name: 'Post update' }))
    })
    await step('the ticket says it is waiting on the requester', async () => {
      await waitFor(() => expect(within(panel()).getByRole('combobox', { name: 'Waiting On' })).toHaveValue('Requester'), { timeout: 8000 })
      // One step records the wait once, beside the question.
      expect(thread().some(text => text.includes('Which month do you need?'))).toBe(true)
      expect(thread().filter(text => /Waiting on/.test(text))).toHaveLength(1)
    })
    await step('Anjali opens the ticket and replies', async () => {
      await openAs(t, 'Anjali')
      expect(fact('Waiting On')).toHaveTextContent('Requester')
      fireEvent.change(screen.getByRole('textbox', { name: 'Reply' }), { target: { value: 'October, please' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send reply' }))
    })
    await step('the reply joins the thread under the question', async () => {
      await waitFor(() => expect(thread().some(text => text.includes('October, please'))).toBe(true), { timeout: 8000 })
      const texts = thread()
      expect(texts.findIndex(text => text.includes('Which month do you need?'))).toBeLessThan(texts.findIndex(text => text.includes('October, please')))
      expect(texts.find(text => text.includes('October, please'))).toMatch(/^Reply.*Anjali.*Public/)
    })
    await step('the ticket no longer says it is waiting', () => waitFor(() => expect(fact('Waiting On')).toBeUndefined(), { timeout: 8000 }))
  })

  scenario('The first reply meets its target', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(RAISED, async () => { await raise(t); await openAs(t, 'Support') })
    await step('the ticket shows its first reply and its resolution as due', () => {
      expect(fact('First Reply')).toHaveTextContent(/^Due in \d/)
      expect(fact('Resolve By')).toHaveTextContent(/Due in \d/)
      expect(fact('In This State')).toHaveTextContent(/^\d+m$/)
    })
    await step('the user posts a public update', () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Public update' }), { target: { value: 'Looking now' } })
      fireEvent.click(screen.getByRole('button', { name: 'Post update' }))
    })
    await step('the first reply shows as met', () => waitFor(() => expect(fact('First Reply')).toHaveTextContent(/^Met$/), { timeout: 8000 }))
  })

  scenario('A late ticket is marked overdue', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(LATE, async () => { await pastTargets(await raise(t)) })
    await step('the user opens Tickets', () => openAs(t, 'Support'))
    await step("the ticket's line is marked overdue", () => waitFor(() => expect(flags()).toContain('Overdue'), { timeout: 8000 }))
    await step('the view of overdue tickets lists it', () => viewLists(/^Overdue\s*1\s*$/))
    await step('the ticket shows its resolution as overdue', () => {
      expect(fact('Resolve By')).toHaveTextContent(/Overdue by 1h/)
      expect(fact('First Reply')).toHaveTextContent(/^Overdue by 1h/)
    })
  })

  scenario('A paused target is not overdue', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(LATE, async () => { await pastTargets(await raise(t)); await openAs(t, 'Support') })
    await step('the user marks it as waiting on the requester', () => choose('Waiting On', 'Requester'))
    await step('the ticket shows its resolution as paused', () =>
      waitFor(() => expect(fact('Resolve By')).toHaveTextContent('Paused while waiting on the requester'), { timeout: 8000 }))
  })
})
