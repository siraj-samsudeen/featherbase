// tickets-ticket-page (#1575), each fenced scenario of the capability's spec step by step: Tickets'
// own page rendered in jsdom against the real in-process server.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe } from 'vitest'
import { scenarioFor } from 'server/test/scenario'
import { pinning, Tickets } from 'server/test/tickets-world'
import { test as base, expect } from '../pg-test'
import { openTickets, selectTicket, ticketOpens } from '../tickets-page'

const test = base.extend(pinning)
const scenario = scenarioFor(test, 'tickets-ticket-page')
const WAIT = { timeout: 8000 }
const RAISED = 'Anjali raised a ticket and support has it open'

async function openAs(t: Tickets, actor: string) {
  const { session } = await openTickets(t.people[actor]!)
  await ticketOpens(selectTicket(session, t.ticket.row_id))
}
const raisedAndOpen = async (t: Tickets) => { await t.create('report', { format: 'Excel' }, 'Sales report is late'); await openAs(t, 'Support') }
const panel = () => screen.getByRole('complementary', { name: 'Properties' })
const terms = () => within(panel()).getAllByRole('term').map(dt => dt.textContent)
const step = () => within(panel()).getByRole('region', { name: 'Next step' })

describe('tickets-ticket-page', () => {
  scenario('The panel for support and for the requester', async ({ admin, createUser }, at) => {
    const t = new Tickets(admin, createUser)
    await at(RAISED, () => raisedAndOpen(t))
    await at('the Properties panel lists its status, people, times, priority and targets', () => {
      expect(terms()).toEqual(['Status', 'Raised By', 'Assigned To', 'Raised', 'Updated', 'Priority', 'In This State', 'Waiting On', 'First Reply', 'Resolve By'])
      // The header keeps the title and the actions, not the facts.
      expect(within(screen.getByRole('banner', { name: 'Ticket' })).queryAllByRole('term')).toHaveLength(0)
      expect(screen.getByRole('banner', { name: 'Ticket' })).toHaveTextContent('Sales report is late')
    })
    await at('the user can change its priority there', async () => {
      fireEvent.change(within(panel()).getByRole('combobox', { name: 'Priority' }), { target: { value: 'High' } })
      await waitFor(() => expect(within(panel()).getByRole('combobox', { name: 'Priority' })).toHaveValue('High'), WAIT)
    })
    await at('Anjali opens the ticket', () => openAs(t, 'Anjali'))
    await at('Anjali reads the same panel and can change nothing in it', () => {
      expect(terms()).toEqual(['Status', 'Raised By', 'Assigned To', 'Raised', 'Updated', 'Priority', 'In This State', 'First Reply', 'Resolve By'])
      expect(within(panel()).queryAllByRole('combobox')).toHaveLength(0)
      expect(within(panel()).queryAllByRole('button')).toHaveLength(0)
      expect(within(panel()).getAllByRole('term').find(dt => dt.textContent === 'Priority')!.nextElementSibling).toHaveTextContent('High')
    })
  })

  scenario('From needing an owner to waiting on the requester', async ({ admin, createUser }, at) => {
    const t = new Tickets(admin, createUser)
    await at(RAISED, () => raisedAndOpen(t))
    await at('the next step says the ticket needs an owner', () => expect(step()).toHaveTextContent('Needs an owner'))
    await at('the user takes the ticket from the next step', () => fireEvent.click(within(step()).getByRole('button', { name: 'Assign to me' })))
    await at('the ticket is assigned to the user', () =>
      waitFor(() => expect(within(panel()).getAllByRole('term').find(dt => dt.textContent === 'Assigned To')!.nextElementSibling).toHaveTextContent(/Support/), WAIT))
    await at('the next step is to send the first reply', () => {
      expect(step()).toHaveTextContent(/Send the first reply.*Due in \d/)
      expect(within(step()).queryByRole('button')).toBeNull()
    })
    await at('the user asks a question in a public update and sets the ticket to wait on the requester', () => {
      fireEvent.change(screen.getByRole('textbox', { name: 'Public update' }), { target: { value: 'Which month do you need?' } })
      fireEvent.click(screen.getByRole('checkbox', { name: 'Then wait on the requester' }))
      fireEvent.click(screen.getByRole('button', { name: 'Post update' }))
    })
    await at('the next step says the ticket is waiting on the requester', () => waitFor(() => expect(step()).toHaveTextContent('Waiting on the requester'), WAIT))
    await at('Anjali opens the ticket', () => openAs(t, 'Anjali'))
    await at("Anjali's next step says her reply is needed", () => expect(step()).toHaveTextContent('Your reply is needed'))
  })
})
