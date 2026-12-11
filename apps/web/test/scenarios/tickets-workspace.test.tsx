// tickets-workspace (#941), each fenced scenario of
// openspec/specs/tickets-workspace/spec.md step by step: Tickets' own page
// rendered in jsdom against the real in-process server. Tickets gives the
// shared app navigation its views and types as rows (#1385), drawn beside it;
// the shared top bar is the platform's, drawn around the page when it is
// served, so it is not part of this page.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { scenarioFor } from 'server/test/scenario'
import { sql } from 'server/src/db'
import { pinning, Tickets, TicketTypes, type Ticket } from 'server/test/tickets-world'
import { test as base, expect, type Session } from '../pg-test'
import { openTickets, selectTicket, sidebar, ticketOpens } from '../tickets-page'

const test = base.extend(pinning)
const scenario = scenarioFor(test, 'tickets-workspace')
// The shared sidebar, and the rows Tickets gives it drawn beside the page (tickets-page.ts).
const SIDEBAR = 'featherbase-sidebar, [data-testid=app-sidebar-rows]'
const BAR = 'featherbase-bar'
const NO_CONNECTIONS = "none of Tickets' outside connections is set up"
const SETTINGS_LINK = /\/featherbase\/admin\/table\/app-setting/
type Titled = Ticket & { title: string }

/** A ticket Anjali raised, assigned by support when an assignee is named. */
async function ticket(t: Tickets, kind: string, title: string, details: Record<string, unknown>, assignee?: string): Promise<Titled> {
  await t.create(kind, details, title)
  if (assignee) await t.action('edit', { assigned_to: t.ids[assignee] }, 'Support')
  return { ...t.ticket, title }
}
const ACCESS = { email: 'anjali@example.com', scope: 'Gold sales, read only' }

/** A row of the shared navigation, by its name. */
const navRow = (name: RegExp) => [...sidebar().querySelectorAll(':scope > :is(button, a)')].find(el => name.test(el.textContent ?? '')) as HTMLElement | undefined
/** The text of the app's own page: the shared bar and navigation left out. */
function ownText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => node.nodeType === 1
      ? ((node as Element).matches(`${BAR}, ${SIDEBAR}, .connection-status, script, style`) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)
      : NodeFilter.FILTER_ACCEPT,
  })
  const parts: string[] = []
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '')
  return parts.join(' ').replace(/\s+/g, ' ')
}
const queueRows = (title: string) => within(screen.getByRole('main')).queryAllByRole('button').filter(el => el.textContent?.includes(title))
async function expectQueue(shown: Titled, hidden: Titled) {
  await waitFor(() => {
    expect(queueRows(shown.title).length, `the queue shows "${shown.title}"`).toBeGreaterThan(0)
    expect(queueRows(hidden.title), `the queue still shows "${hidden.title}"`).toHaveLength(0)
  }, { timeout: 8000 })
}
/** The ticket's header: the nearest box around its title that names its assignee. */
function header(title: string) {
  const heading = within(screen.getByRole('main')).getAllByRole('heading').find(h => h.textContent?.trim() === title && !h.closest(`${BAR}, ${SIDEBAR}`))
  expect(heading, `a heading for "${title}"`).toBeTruthy()
  let box = heading!.parentElement
  while (box && box.tagName !== 'MAIN' && !/Assigned To/.test(box.textContent ?? '')) box = box.parentElement
  const named = !!box && box.tagName !== 'MAIN'
  const actions = named ? [...box!.querySelectorAll('button')]
    .filter(b => b.getAttribute('role') !== 'tab' && !b.closest('[role=tablist]') && !b.disabled).map(b => b.textContent?.trim()) : []
  return { heading: heading!, box: named ? box! : null, actions }
}
/** The connection status, beside the queue's toolbar. */
const connectionStatus = () => within(screen.getByRole('main')).getByRole('status')
async function statusLinks() {
  await waitFor(() => expect(connectionStatus()).toHaveTextContent(/not set up/i))
  return [...connectionStatus().querySelectorAll('a')].map(a => a.getAttribute('href') ?? '')
}

// #1535: the queue and the updates thread.
const REPORT = { format: 'Excel' }
const OPEN_AND_FINISHED = 'support has one open ticket and one finished ticket in the queue'
const BALA_AND_NOBODY = 'the queue holds a ticket assigned to Bala and a ticket assigned to nobody'
/** Open work and one finished ticket, both Anjali's. */
async function openAndFinished(t: Tickets) {
  await t.choose('Support')
  const finished = await ticket(t, 'report', 'Finished report', REPORT)
  await t.action('resolve', { reason: 'Report refreshed', reference: 'report-check-1' }, 'Support')
  const waiting = await ticket(t, 'report', 'Open report', REPORT)
  return { waiting, finished }
}
async function balaAndNobody(t: Tickets) {
  await t.choose('Support')
  return { balas: await ticket(t, 'report', 'Report with Bala', REPORT, 'Bala'), nobodys: await ticket(t, 'report', 'Report with nobody', REPORT) }
}
/** Moves the day a ticket was raised back, as if it had waited. */
async function raisedDaysAgo(row: Titled, days: number) {
  const [def] = await sql`select physical_schema, physical_relation from table_def where name = 'tickets.ticket'`
  await sql.unsafe(`update "${def!.physical_schema}"."${def!.physical_relation}" set created_at = now() - interval '${days} days' where row_id = '${row.row_id}'`)
}
const line = (title: string) => queueRows(title)[0]!
const listed = () => [...document.querySelectorAll('.ticket-list .ticket .ticket-title')].map(el => el.textContent?.trim())
const openTitle = () => document.querySelector('.ticket-header h2')?.textContent
const thread = () => within(screen.getByRole('list', { name: 'Updates' })).getAllByRole('listitem')
const entry = (text: string) => thread().find(item => item.textContent?.includes(text))
/** Writes in the box under the thread and sends it. */
function write(label: string, text: string, send: string) {
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: send }))
}

describe('tickets-workspace', () => {
  scenario('Moving between views in the shared navigation', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let session!: Session
    let mine: Titled, theirs: Titled
    await step('the user is support staff with tickets assigned to them', async () => {
      await t.choose('Support')
      mine = await ticket(t, 'access', 'Assigned access', ACCESS, 'Support')
      theirs = await ticket(t, 'report', 'Colleague report', { format: 'Excel' }, 'Bala')
    })
    await step('the user opens Tickets', async () => {
      ;({ session } = await openTickets(t.people.Support!))
    })
    await step("Tickets' views are listed in the shared app navigation", async () => {
      expect(sidebar(), 'the page draws the shared app navigation').toBeTruthy()
      for (const view of [/^\s*All Tickets/, /^\s*My Requests/, /^\s*Assigned To Me/])
        await waitFor(() => expect(navRow(view), `the shared navigation lists ${view}`).toBeTruthy())
    })
    await step('Tickets shows no navigation or account controls of its own', () => {
      const own = [...document.querySelectorAll('nav, [role=navigation], aside')].filter(el => !el.closest(`${BAR}, ${SIDEBAR}`))
      expect(own.map(el => el.outerHTML.slice(0, 80)), 'Tickets draws navigation of its own').toEqual([])
      expect(ownText(), 'Tickets draws account controls of its own').not.toMatch(/Signed in|Sign out|Support workspace|Requester workspace/)
    })
    await step('the user chooses the view of tickets assigned to them', () => { void session; fireEvent.click(navRow(/^Assigned To Me/)!) })
    await step('the queue shows only the tickets assigned to the user', () => expectQueue(mine, theirs))
  })

  scenario('Narrowing the queue to one ticket type', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let access: Titled, dataQuality: Titled
    await step('the queue holds an access request and a data quality issue', async () => {
      await t.choose('Support')
      access = await ticket(t, 'access', 'Access in queue', ACCESS)
      const types = new TicketTypes(t)
      await types.configure()
      const title = 'Data quality in queue'
      await t.action('create', { title, original: title, kind: types.key, details: { urgency: 'Now' } }, 'Anjali')
      dataQuality = { ...t.ticket, title }
    })
    await step('the user chooses the access request type in the shared app navigation', async () => {
      await openTickets(t.people.Support!)
      fireEvent.click(await waitFor(() => { const row = navRow(/^Access/); expect(row, 'the shared navigation lists the access type').toBeTruthy(); return row! }))
    })
    await step('the queue shows the access request and not the data quality issue', () => expectQueue(access, dataQuality))
  })

  scenario('The ticket and its actions are at the top', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let selected: Titled
    await step('the user is support staff and a new access ticket waits in the queue', async () => {
      await t.choose('Support')
      selected = await ticket(t, 'access', 'New access', ACCESS)
    })
    await step('the user opens Tickets and selects that ticket', async () => {
      const { session } = await openTickets(t.people.Support!)
      await session
        .within('main', (page) => page.clickButton(selected.title))
        .until('the ticket header names its assignee', () => header(selected.title).box)
    })
    await step("the ticket's title, state and assignee are shown at the top of the page", () => {
      const { box } = header(selected.title)
      expect(box, 'the ticket header shows who it is assigned to ("Assigned To")').toBeTruthy()
      expect(box!.textContent).toMatch(new RegExp(selected.ticket_state, 'i'))
      // No introductory text sits above the work: the page opens on the queue's toolbar.
      const main = screen.getByRole('main')
      expect(main.firstElementChild?.className).toBe('toolbar')
    })
    await step('the actions the user can take on it now are offered beside them', () => {
      const { box, actions } = header(selected.title)
      expect(box).toBeTruthy()
      expect(actions.length, 'an action is offered beside the ticket title, state and assignee').toBeGreaterThan(0)
    })
  })

  scenario('Unconfigured connections show as a short status', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(NO_CONNECTIONS, () => t.choose('Support'))
    await step('the user opens Tickets', () => openTickets(t.people.Support!))
    await step("a short status beside the queue's toolbar says the connections are not set up", async () => {
      const status = await waitFor(() => { expect(connectionStatus()).toHaveTextContent(/not set up/i); return connectionStatus() })
      expect((status.textContent ?? '').trim().length, 'the connection status is short').toBeLessThanOrEqual(80)
    })
    await step('no connections banner is shown above the queue', () =>
      expect(ownText(), 'a connections banner is shown on the page').not.toMatch(/Connections|Unconfigured|not set up|Employee lookup|Inbound email/i))
  })

  scenario('Only someone who can change the settings is led to them', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step(NO_CONNECTIONS, () => t.choose('Support'))
    await step('a System Manager opens Tickets', () => openTickets(admin as TestClient))
    await step("the status leads to Tickets' settings", async () => {
      const hrefs = await statusLinks()
      expect(hrefs.some(href => SETTINGS_LINK.test(href)), `the status leads nowhere near Tickets' settings: ${JSON.stringify(hrefs)}`).toBe(true)
    })
    await step('the user opens Tickets', () => openTickets(t.people.Support!))
    await step('the status leads nowhere', async () => expect(await statusLinks(), 'the status offers a link this person cannot open').toEqual([]))
  })
  scenario('Finished tickets are out of the way', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let waiting: Titled, finished: Titled
    await step(OPEN_AND_FINISHED, async () => { ({ waiting, finished } = await openAndFinished(t)) })
    await step('the user opens Tickets', () => openTickets(t.people.Support!))
    await step('the queue shows the open ticket and not the finished one', () => expectQueue(waiting, finished))
    await step('the user asks for finished tickets', () =>
      fireEvent.change(screen.getByRole('combobox', { name: 'Filter by state' }), { target: { value: 'done' } }))
    await step('the queue shows the finished ticket and not the open one', () => expectQueue(finished, waiting))
  })

  scenario('A link to a finished ticket opens it', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let finished: Titled
    await step(OPEN_AND_FINISHED, async () => { ({ finished } = await openAndFinished(t)) })
    await step('the user follows a link to the finished ticket', () => openTickets(t.people.Support!, `?ticket=${finished.row_id}`))
    await step('the finished ticket is open on the page', async () => {
      await waitFor(() => expect(openTitle()).toBe(finished.title), { timeout: 8000 })
      await waitFor(() => expect(queueRows(finished.title).length, 'the list still shows the ticket the link opened').toBeGreaterThan(0), { timeout: 8000 })
    })
  })

  scenario('A ticket nobody has says so', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let waiting: Titled
    await step('Anjali raised a ticket three days ago that is assigned to nobody', async () => {
      await t.choose('Support')
      waiting = await ticket(t, 'report', 'Report nobody has', REPORT)
      await raisedDaysAgo(waiting, 3)
    })
    await step('the user opens Tickets', () => openTickets(t.people.Support!))
    await step("the ticket's line names Anjali and says it is unassigned", async () => {
      await waitFor(() => expect(line(waiting.title)).toHaveTextContent('Anjali'), { timeout: 8000 })
      expect(line(waiting.title).querySelector('.ticket-hands')).toHaveTextContent(/^Anjali\s*→\s*to\s*Unassigned$/)
    })
    await step('the line says it was raised three days ago', () => {
      const age = line(waiting.title).querySelector('.ticket-age')!
      expect(age).toHaveTextContent('Raised 3d ago')
      // The exact time is there for whoever wants it.
      expect(age.getAttribute('title')).toMatch(/\d{4}/)
    })
  })

  scenario('The tickets nobody has, on their own', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let balas: Titled, nobodys: Titled
    await step(BALA_AND_NOBODY, async () => { ({ balas, nobodys } = await balaAndNobody(t)) })
    await step('the user chooses the view of tickets assigned to nobody', async () => {
      await openTickets(t.people.Support!)
      // The view counts its open tickets.
      const row = await waitFor(() => { const found = navRow(/^Unassigned\s*1\s*$/); expect(found, 'the shared navigation lists Unassigned with one ticket').toBeTruthy(); return found! }, { timeout: 8000 })
      fireEvent.click(row)
    })
    await step("the queue shows the unassigned ticket and not Bala's", () => expectQueue(nobodys, balas))
  })

  scenario("One person's tickets", async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let balas: Titled, nobodys: Titled
    await step(BALA_AND_NOBODY, async () => { ({ balas, nobodys } = await balaAndNobody(t)) })
    await step('the user narrows the queue to Bala', async () => {
      await openTickets(t.people.Support!)
      const who = await waitFor(() => screen.getByRole('combobox', { name: 'Filter by who it is assigned to' }))
      await waitFor(() => expect(within(who).getByRole('option', { name: 'Bala (1)' })).toBeTruthy(), { timeout: 8000 })
      expect([...who.querySelectorAll('option')].slice(0, 2).map(o => o.textContent)).toEqual(['Assigned to anyone', 'Unassigned (1)'])
      fireEvent.change(who, { target: { value: t.ids.Bala } })
    })
    await step("the queue shows Bala's ticket and not the unassigned one", () => expectQueue(balas, nobodys))
  })

  scenario('The longest-waiting ticket is first', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let old: Titled, fresh: Titled
    await step('the queue holds a ticket raised three days ago and a ticket raised today', async () => {
      await t.choose('Support')
      // Raised second, so only its age puts it first.
      fresh = await ticket(t, 'report', 'Report from today', REPORT)
      old = await ticket(t, 'report', 'Report from three days ago', REPORT)
      await raisedDaysAgo(old, 3)
    })
    await step('the user opens Tickets', () => openTickets(t.people.Support!))
    await step('the ticket raised three days ago is listed first', () =>
      waitFor(() => expect(listed()).toEqual([old.title, fresh.title]), { timeout: 8000 }))
    await step('the user asks for the newest first', () =>
      fireEvent.change(screen.getByRole('combobox', { name: 'Sort tickets' }), { target: { value: 'newest' } }))
    await step('the ticket raised today is listed first', () => expect(listed()).toEqual([fresh.title, old.title]))
  })

  scenario('Moving to the next ticket by keyboard', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let first: Titled, second: Titled
    if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function () {}
    await step('the queue holds two tickets and the first is open', async () => {
      await t.choose('Support')
      first = await ticket(t, 'report', 'First report', REPORT)
      second = await ticket(t, 'report', 'Second report', REPORT)
      await openTickets(t.people.Support!)
      await waitFor(() => expect(openTitle()).toBe(first.title), { timeout: 8000 })
    })
    await step('the user presses the key for the next ticket', () => { fireEvent.keyDown(document.body, { key: 'j' }) })
    await step('the second ticket is open', () => waitFor(() => expect(openTitle()).toBe(second.title), { timeout: 8000 }))
    await step('the user types that key into the search', () => {
      const search = screen.getByRole('searchbox', { name: 'Search tickets' })
      fireEvent.keyDown(search, { key: 'k' })
      fireEvent.keyDown(search, { key: 'c' })
    })
    await step('the second ticket is still open', () => {
      expect(openTitle()).toBe(second.title)
      expect(document.querySelector('dialog[open]'), 'a key typed into the search opened the new ticket form').toBeNull()
    })
  })

  scenario('Support reads public updates and internal notes together', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    let raised: Titled
    await step("support posted a public update and then an internal note on Anjali's ticket", async () => {
      await t.choose('Support')
      raised = await ticket(t, 'report', 'Report with updates', REPORT)
      await t.action('edit', { public_update: 'We are checking the numbers' }, 'Support')
      await t.action('note', { text: 'Finance confirmed the gap' }, 'Support')
    })
    await step('the user opens the ticket as support', async () => {
      const { session } = await openTickets(t.people.Support!)
      await ticketOpens(selectTicket(session, raised.row_id))
    })
    await step('the public update and the internal note are listed together, the update first', async () => {
      await waitFor(() => expect(entry('Finance confirmed the gap')).toBeTruthy(), { timeout: 8000 })
      const texts = thread().map(item => item.textContent ?? '')
      expect(texts[0], 'the thread starts when the ticket was raised').toMatch(/Ticket raised/)
      expect(texts.findIndex(text => text.includes('We are checking the numbers')))
        .toBeLessThan(texts.findIndex(text => text.includes('Finance confirmed the gap')))
      expect(entry('We are checking the numbers')).toHaveTextContent(/Support.*ago|Support.*just now/)
      expect(screen.queryByRole('tab', { name: 'Activity' }), 'the updates need no tab of their own').toBeNull()
    })
    await step('each says who can read it', () => {
      expect(entry('We are checking the numbers')!.querySelector('.privacy')).toHaveTextContent('Public')
      expect(entry('Finance confirmed the gap')!.querySelector('.privacy')).toHaveTextContent('Support only')
    })
    await step('Anjali opens the ticket', async () => {
      const { session } = await openTickets(t.people.Anjali!)
      await ticketOpens(selectTicket(session, raised.row_id))
    })
    await step('Anjali sees the public update and not the internal note', async () => {
      await waitFor(() => expect(entry('We are checking the numbers')).toBeTruthy(), { timeout: 8000 })
      expect(entry('Finance confirmed the gap')).toBeUndefined()
      expect(screen.queryByRole('form', { name: 'Write an update' }), 'only support writes updates').toBeNull()
    })
  })

  scenario('An internal note from the same box', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    await step("support has Anjali's ticket open", async () => {
      await t.choose('Support')
      const raised = await ticket(t, 'report', 'Report to update', REPORT)
      const { session } = await openTickets(t.people.Support!)
      await ticketOpens(selectTicket(session, raised.row_id))
    })
    await step('the user writes a public update and sends it', () => write('Public update', 'Refresh is running', 'Post update'))
    await step('the update joins the thread, marked as public', async () => {
      await waitFor(() => expect(entry('Refresh is running')).toBeTruthy(), { timeout: 8000 })
      expect(entry('Refresh is running')!.querySelector('.privacy')).toHaveTextContent('Public')
      // Posting changed nothing of the request, so no record of an edit sits beside the update.
      expect(thread().map(item => item.querySelector('h4')?.textContent)).toEqual(['Ticket raised', 'Public update'])
      // The box is ready for the next update.
      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Public update' })).toHaveValue(''))
    })
    await step('the user switches to an internal note, writes it and sends it', () => {
      fireEvent.click(screen.getByRole('button', { name: 'Internal Note' }))
      write('Internal note', 'Source file arrived late', 'Save note')
    })
    await step('the note joins the thread, marked as for support only', async () => {
      await waitFor(() => expect(entry('Source file arrived late')).toBeTruthy(), { timeout: 8000 })
      expect(entry('Source file arrived late')!.querySelector('.privacy')).toHaveTextContent('Support only')
    })
  })

  scenario('Taking an unassigned ticket', async ({ admin, createUser }, step) => {
    const t = new Tickets(admin, createUser)
    const facts = () => document.querySelector('.assignee-fact')!
    await step("support has Anjali's unassigned ticket open", async () => {
      await t.choose('Support')
      const raised = await ticket(t, 'report', 'Report to take', REPORT)
      const { session } = await openTickets(t.people.Support!)
      await ticketOpens(selectTicket(session, raised.row_id))
      expect(facts()).toHaveTextContent('Unassigned')
    })
    // #1575: an unassigned ticket offers it in the Properties panel's next step.
    await step('the user takes the ticket', () => fireEvent.click(within(screen.getByRole('complementary', { name: 'Properties' })).getByRole('button', { name: 'Assign to me' })))
    await step('the ticket is assigned to the user', () => waitFor(() => expect(facts()).toHaveTextContent('Support'), { timeout: 8000 }))
    await step('taking it is no longer offered', () => expect(within(screen.getByRole('complementary', { name: 'Properties' })).queryByRole('button', { name: 'Assign to me' })).toBeNull())
  })
})
