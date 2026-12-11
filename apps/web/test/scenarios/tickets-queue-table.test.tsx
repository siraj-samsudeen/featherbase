// tickets-queue-table (#1569), each fenced scenario of the capability's spec step by step: Tickets'
// own page rendered in jsdom against the real in-process server, each view on its own default layout.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe } from 'vitest'
import { scenarioFor } from 'server/test/scenario'
import { pinning, Tickets, type Ticket } from 'server/test/tickets-world'
import { test as base, expect } from '../pg-test'
import { openTickets, sidebar } from '../tickets-page'

const test = base.extend(pinning)
const scenario = scenarioFor(test, 'tickets-queue-table')
const WAIT = { timeout: 8000 }

async function raise(t: Tickets, title: string, change: Record<string, unknown> = {}): Promise<Ticket> {
  await t.create('report', { format: 'Excel' }, title)
  if (Object.keys(change).length) await t.action('edit', change, 'Support')
  return t.ticket
}
const open = (t: Tickets, actor: string, query = '') => openTickets(t.people[actor]!, query, 'own')
const table = () => screen.getByRole('table', { name: 'Tickets' })
const tableShows = () => waitFor(() => expect(table()).toBeTruthy(), WAIT)
/** The table's rows, each as its cells' words. */
const rows = () => within(table()).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent ?? ''))
const column = (name: string) => within(table()).getAllByRole('columnheader').findIndex(th => th.textContent?.trim().replace(/ [↑↓]$/, '') === name)
const cells = (name: string) => rows().map(row => row[column(name)])
const go = (name: RegExp) => fireEvent.click([...sidebar().querySelectorAll(':scope > :is(button, a)')].find(el => name.test(el.textContent ?? ''))!)
const heading = () => screen.getByRole('heading', { level: 1 }).textContent ?? ''

describe('tickets-queue-table', () => {
  scenario('Each view opens in its own layout', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step('Anjali raised a ticket and it is assigned to the support user', async () => {
      await raise(t, 'Sales report is late')
      await t.action('edit', { assigned_to: t.people.Support!.user }, 'Support')
    })
    await step('the user opens Tickets', () => open(t, 'Support'))
    await step('All Tickets shows as a table', async () => {
      await tableShows()
      expect(heading()).toMatch(/^All Tickets/)
      expect(cells('Subject')).toEqual([expect.stringContaining('Sales report is late')])
      expect(within(screen.getByRole('group', { name: 'Layout' })).getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true')
    })
    await step('the user opens Assigned To Me', () => go(/^Assigned To Me/))
    await step('it shows the list beside the open ticket', async () => {
      await waitFor(() => expect(document.querySelector('.ticket-kicker')).toBeTruthy(), WAIT)
      expect(screen.queryByRole('table', { name: 'Tickets' })).toBeNull()
      expect(document.querySelector('.ticket-list .ticket')).toHaveTextContent('Sales report is late')
    })
    await step('the user switches Assigned To Me to Table and opens Tickets again there', async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Layout' })).getByRole('button', { name: 'Table' }))
      await tableShows()
      await openTickets(t.people.Support!, '#view=assigned', 'kept')
    })
    await step('Assigned To Me shows as a table', async () => {
      await tableShows()
      expect(heading()).toMatch(/^Assigned To Me/)
    })
  })

  scenario('Sorting by priority', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step('three tickets with priorities Low, Urgent and Normal', async () => {
      await raise(t, 'First', { priority: 'Low' })
      await raise(t, 'Second', { priority: 'Urgent' })
      await raise(t, 'Third')
    })
    const sort = () => fireEvent.click(within(table()).getByRole('button', { name: /^Priority/ }))
    await step('the user opens Tickets and sorts the table by Priority', async () => {
      await open(t, 'Support')
      await tableShows()
      expect(cells('Subject')).toEqual(['First', 'Second', 'Third'])
      sort()
    })
    await step('the rows run Urgent, Normal, Low', () => {
      expect(cells('Priority')).toEqual(['Urgent', 'Normal', 'Low'])
      expect(within(table()).getByRole('columnheader', { name: /^Priority/ })).toHaveAttribute('aria-sort', 'ascending')
    })
    await step('the user sorts by Priority again', () => sort())
    await step('the rows run Low, Normal, Urgent', () => {
      expect(cells('Priority')).toEqual(['Low', 'Normal', 'Urgent'])
      expect(within(table()).getByRole('columnheader', { name: /^Priority/ })).toHaveAttribute('aria-sort', 'descending')
    })
  })

  scenario('Opening a ticket from the table', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step('Anjali raised a ticket and support has the table open', async () => {
      await raise(t, 'Sales report is late')
      await open(t, 'Support')
      await tableShows()
    })
    await step("the user opens the ticket's subject", () => fireEvent.click(within(table()).getByRole('link', { name: 'Sales report is late' })))
    await step('the ticket shows in place of the table', async () => {
      await waitFor(() => expect(screen.getByRole('banner', { name: 'Ticket' })).toHaveTextContent('Sales report is late'), WAIT)
      expect(screen.queryByRole('table', { name: 'Tickets' })).toBeNull()
    })
    await step('the user goes back', () => fireEvent.click(screen.getByRole('button', { name: /Back to All Tickets/ })))
    await step('the table shows again', () => tableShows())
  })

  scenario('Assigning two tickets at once', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step('two unassigned tickets and support has the table open', async () => {
      await raise(t, 'First')
      await raise(t, 'Second')
      await open(t, 'Support')
      await tableShows()
      expect(cells('Assignee')).toEqual(['Unassigned', 'Unassigned'])
    })
    await step('the user ticks both and assigns them to Support', () => {
      fireEvent.click(within(table()).getByRole('checkbox', { name: 'Tick every ticket' }))
      expect(screen.getByRole('group', { name: 'Change the ticked tickets' })).toHaveTextContent('2 selected')
      fireEvent.change(screen.getByRole('combobox', { name: 'Assign the ticked tickets to' }), { target: { value: t.people.Support!.user } })
    })
    await step('the page says 2 tickets changed', () => waitFor(() => expect(screen.getAllByRole('status').map(el => el.textContent)).toContain('2 tickets changed.'), WAIT))
    await step('both rows show Support as the assignee', () =>
      waitFor(() => { const names = cells('Assignee'); expect(names).toHaveLength(2); for (const name of names) expect(name).toMatch(/Support/) }, WAIT))
  })

  scenario('A requester has nothing to tick', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step('Anjali raised a ticket', () => raise(t, 'Sales report is late'))
    await step('Anjali opens Tickets', () => open(t, 'Anjali'))
    await step('her ticket shows in a table with no tick boxes', async () => {
      await tableShows()
      expect(cells('Subject')).toEqual(['Sales report is late'])
      expect(within(table()).queryAllByRole('checkbox')).toHaveLength(0)
      expect([...sidebar().querySelectorAll(':scope > :is(button, a)')].some(el => /Team Queues/.test(el.textContent ?? ''))).toBe(false)
    })
  })

  scenario('Who holds what', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step('two tickets assigned to Support, one of them waiting on the requester, and one unassigned ticket', async () => {
      const support = () => t.people.Support!.user
      await raise(t, 'First')
      await t.action('edit', { assigned_to: support() }, 'Support')
      await raise(t, 'Second')
      await t.action('edit', { assigned_to: support(), waiting_on: 'Requester' }, 'Support')
      await raise(t, 'Third')
    })
    const team = () => screen.getByRole('table', { name: 'Team queues' })
    const queue = (name: RegExp) => {
      const heads = within(team()).getAllByRole('columnheader').map(th => th.textContent ?? '')
      const row = within(team()).getAllByRole('row').slice(1).find(tr => name.test(within(tr).getByRole('rowheader').textContent ?? ''))!
      const words = [...row.children].map(cell => cell.textContent ?? '')
      return Object.fromEntries(heads.map((head, i) => [head, words[i]]))
    }
    await step('the user opens Team Queues', async () => {
      await open(t, 'Support')
      await tableShows()
      go(/^Team Queues/)
      await waitFor(() => expect(team()).toBeTruthy(), WAIT)
    })
    await step("Support's row counts 2 open, 1 new and 1 waiting", () => {
      expect(queue(/Support/)).toMatchObject({ Open: '2', New: '1', 'In Progress': '0', Waiting: '1', Overdue: '0' })
    })
    await step('the Unassigned row counts 1 open', () => expect(queue(/^Unassigned$/)).toMatchObject({ Open: '1', New: '1' }))
    await step("the user opens Support's tickets from the row", () => fireEvent.click(within(team()).getByRole('button', { name: /^Open tickets of .*Support.*: 2$/ })))
    await step('the table lists the two tickets assigned to Support', async () => {
      await tableShows()
      await waitFor(() => expect(cells('Subject')).toEqual(['First', expect.stringMatching(/^SecondWaiting on the requester/)]), WAIT)
    })
  })
})
