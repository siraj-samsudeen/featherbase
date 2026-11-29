// view-as's scenarios about the screens (#1466, View as made clear), rendered in jsdom against the real in-process
// server, with a real View as: the bar, a list's count and its "Why?", a record that says it is read-only, and where
// viewing starts and ends. What the server answers is in apps/server/test/scenarios/view-as-made-clear.test.ts.
// One example runs through them (server/test/view-as-rows-world.ts). Every name and row is made up.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, vi } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { rowHref, tableHref } from 'shared'
import { assertPermission } from 'server/src/permissions'
import { runViewingAs } from 'server/src/view-as-context'
import { grantRole } from 'server/test/fixtures'
import { scenarioFor } from 'server/test/scenario'
import { ROLE, VISITS, viewAs, visitsWorld } from 'server/test/view-as-rows-world'
import { setViewedPerson, viewedPerson } from '../../src/lib/viewing-as'
import { test, expect, renderSession } from '../pg-test'

const scenario = scenarioFor(test, 'view-as')
const LONG = { timeout: 20_000 }
const CHECK = '/featherbase/admin/access/check'
type World = Awaited<ReturnType<typeof visitsWorld>>
const pathOf = (router: unknown) => (router as { state: { location: { pathname: string } } }).state.location.pathname
const recordLink = (within_: HTMLElement, table: string, row: string) => within_.querySelector(`a[data-record-link="link"][data-table="${table}"][data-row="${row}"]`)
const recordText = (within_: HTMLElement, table: string, row: string) => within_.querySelector(`[data-record-link="text"][data-table="${table}"][data-row="${row}"]`)

/** The test app's name for a person (server/test/view-as-app.ts). */
const appName = (person: TestClient) => `Made-up ${person.user!.slice(-4)}`

/** `tester` views as Meena on the server, and this browser knows it (as the reload that starts a view leaves it). */
async function viewing(tester: TestClient, world: World) {
  await viewAs(tester, world.meena)
  setViewedPerson({ row_id: world.meena.user!, full_name: 'Meena' })
}

// The page reloads, or goes elsewhere, when a view starts or ends: jsdom does neither, so both are watched.
let reload: ReturnType<typeof vi.fn>
let assign: ReturnType<typeof vi.fn>
const at = (path: string) => {
  const url = new URL(path, 'http://localhost')
  vi.stubGlobal('location', { ...window.location, href: url.href, pathname: url.pathname, search: url.search, hash: '', reload, assign })
}
beforeEach(() => {
  reload = vi.fn()
  assign = vi.fn()
  window.sessionStorage.clear()
})
afterEach(() => { vi.unstubAllGlobals() })

describe('view-as: made clear', () => {
  scenario('The bar names both people and when it ends', async ({ admin, createUser }, step) => {
    let world!: World
    await step('"Asha", a System Manager who may view as others, views as "Meena", who may open people\'s records', async () => {
      world = await visitsWorld(admin, createUser)
      await grantRole(admin, { role: ROLE, table: 'Person', can_read: true })
      await viewing(world.asha, world)
    })
    await step('"Asha" opens a page', async () => { await renderSession(tableHref(VISITS.name), world.asha) })
    await step('a bar says "Asha" is viewing as "Meena", that it is read-only, and the time it ends', async () => {
      const bar = await screen.findByTestId('view-as-banner', {}, LONG)
      expect(bar).toHaveAttribute('role', 'status')
      // the app that offers View as says who each person is: its name for Meena, her code and her job
      expect(within(bar).getByTestId('view-as-name')).toHaveTextContent(appName(world.meena))
      expect(bar).toHaveTextContent(`Viewing as ${appName(world.meena)} · C-${world.meena.user!.slice(-4)} · Team Leader · Lakeside`)
      expect(within(bar).getByTestId('view-as-terms').textContent).toMatch(/^Read-only · you are Asha · ends \d{2}:\d{2}$/)
      // an hour from its start
      const ends = new Date(within(bar).getByRole('time').getAttribute('datetime')!).getTime()
      expect(ends - Date.now()).toBeGreaterThan(50 * 60_000)
      expect(ends - Date.now()).toBeLessThanOrEqual(60 * 60_000)
    })
    await step('"Meena" and "Asha" are each a link to their record', () => {
      const bar = screen.getByTestId('view-as-banner')
      expect(recordLink(bar, 'Person', world.meena.user!)).toHaveTextContent(appName(world.meena))
      expect(recordLink(bar, 'Person', world.asha.user!)).toHaveTextContent('Asha')
    })
    await step('the bar offers to switch to another person and to exit', async () => {
      const bar = screen.getByTestId('view-as-banner')
      expect(within(bar).getByRole('button', { name: 'Exit' })).toBeInTheDocument()
      await userEvent.click(within(bar).getByRole('button', { name: 'Switch person' }))
      expect(within(bar).getByTestId('view-as-picker')).toBeInTheDocument()
    })
  })

  scenario('The list says the count and leads to why', async ({ admin, createUser }, step) => {
    let world!: World
    let router: unknown
    await step('a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote', async () => { world = await visitsWorld(admin, createUser) })
    await step('"Asha", a System Manager who may view as others, views as "Meena"', () => viewing(world.asha, world))
    await step('"Asha" opens the list of "Vendor Visits"', async () => { ;({ router } = await renderSession(tableHref(VISITS.name), world.asha)) })
    await step('the list says it shows 2 of 5 rows', async () => {
      expect(await screen.findByTestId('view-as-rows', {}, LONG)).toHaveTextContent('Showing 2 of 5 rows · Why?')
      // the list itself holds Meena's 2 visits and no other
      await waitFor(() => expect(screen.getByTestId('list-total')).toHaveTextContent('2 total'), LONG)
      expect(screen.getByTestId('list-view').textContent).not.toContain('visit-3')
    })
    await step('asking why shows the check of "Meena" on "Vendor Visits", step by step, without leaving the list', async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Why?' }))
      const dialog = await screen.findByRole('dialog', { name: 'Check access' })
      const steps = await within(dialog).findByRole('list', { name: 'Steps' }, LONG)
      expect(within(steps).getAllByRole('listitem').map((item) => within(item).getByTestId('check-step-title').textContent))
        .toEqual(['Signed in', 'Reaches the Table', 'Row rule: their own', 'Data Scope', 'App policy', 'Shared with them'])
      expect(within(within(dialog).getByTestId('check-step-reaches')).getByTestId('check-step-rows')).toHaveTextContent('5 rows')
      expect(within(within(dialog).getByTestId('check-step-rule')).getByTestId('check-step-rows')).toHaveTextContent('2 rows')
      expect(within(dialog).getByTestId('check-result')).toHaveTextContent('Result: Meena reads 2 of 5 rows of Vendor Visits, and can change them.')
      // a record is a link only where it opens for the person the pages read as: this Table, not a role
      expect(recordLink(dialog, 'Table', VISITS.name)).toHaveTextContent('Vendor Visits')
      expect(recordText(dialog, 'Role', ROLE)).toHaveTextContent(ROLE)
      expect(recordLink(dialog, 'Role', ROLE)).toBeNull()
      // nor does it lead to where the grants and the rule are changed, which Meena cannot open
      expect(within(dialog).queryByText('Change the rule')).not.toBeInTheDocument()
      expect(within(dialog).getByTestId('view-as-why-note')).toHaveTextContent('To change any of this, exit View as and open Check access.')
      for (const secret of ['secret-note', 'visit-3']) expect(dialog.textContent).not.toContain(secret)
      expect(pathOf(router)).toBe(tableHref(VISITS.name))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
      expect(screen.queryByRole('dialog', { name: 'Check access' })).not.toBeInTheDocument()
    })
  })

  scenario('A record says why it offers no change', async ({ admin, createUser }, step) => {
    let world!: World
    const words = 'View as is read-only: nothing is changed while you view as Meena. Exit View as to change it as yourself.'
    await step('a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote and may change them', async () => {
      world = await visitsWorld(admin, createUser)
      await expect(assertPermission(world.meena.user!, VISITS.name, 'write')).resolves.toBeUndefined()
    })
    await step('"Asha", a System Manager who may view as others, views as "Meena"', () => viewing(world.asha, world))
    await step('"Asha" opens one of the visits "Meena" wrote', async () => { await renderSession(rowHref(VISITS.name, 'visit-1'), world.asha) })
    await step('the record says View as is read-only, and that exiting it is the way to change the visit', async () => {
      expect(await screen.findByTestId('view-as-read-only', {}, LONG))
        .toHaveTextContent('View as is read-only: you are seeing this as Meena, and nothing here can be changed. Exit View as to change it as yourself.')
      await screen.findByTestId('form-view', {}, LONG)
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    })
    await step('a change to the visit asked for as "Meena" is refused in the same words', async () => {
      await expect(runViewingAs({ tester: world.asha.user!, person: world.meena.user!, name: 'Meena' }, () => assertPermission(world.meena.user!, VISITS.name, 'write')))
        .rejects.toMatchObject({ type: 'PermissionError', message: words })
    })
  })

  scenario('Offered on the page of what a person can see', async ({ admin, createUser }, step) => {
    let world!: World
    const page = () => `/featherbase/account/access/${encodeURIComponent(world.meena.user!)}`
    await step('"Asha", a System Manager who may view as others', async () => { world = await visitsWorld(admin, createUser) })
    let first!: { unmount: () => void }
    await step('"Asha" opens the page of what "Meena" can see', async () => {
      at(page())
      first = await renderSession(page(), world.asha)
    })
    await step('the page offers to view as "Meena"', async () => {
      const offer = await screen.findByRole('button', { name: 'View as Meena' }, LONG)
      // choosing it starts the view at Meena's home, since this page is not hers to open as an administrator's
      await userEvent.click(offer)
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/'), LONG)
      expect(viewedPerson()).toMatchObject({ row_id: world.meena.user })
      expect((await world.asha.get<{ row_id: string }>('/api/whoami')).row_id).toBe(world.meena.user)
    })
    await step('it is not offered to someone who may not view as "Meena"', async () => {
      // a System Manager who is no View As Tester
      first.unmount()
      setViewedPerson(null)
      await renderSession(page(), admin)
      await waitFor(() => expect(screen.getByTestId('access-explanation-heading')).toHaveTextContent('Meena'), LONG)
      await screen.findByTestId('access-tables', {}, LONG)
      expect(screen.queryByRole('button', { name: /View as/ })).not.toBeInTheDocument()
    })
  })

  scenario('Exit returns to where the tester started', async ({ admin, createUser }, step) => {
    let world!: World
    const check = () => `${CHECK}?person=${encodeURIComponent(world.meena.user!)}&table=${encodeURIComponent(VISITS.name)}`
    await step('"Asha" started viewing as "Meena" from the check of "Meena" on "Vendor Visits"', async () => {
      world = await visitsWorld(admin, createUser)
      at(check())
      const first = await renderSession(check(), world.asha)
      await userEvent.click(await screen.findByRole('button', { name: 'View as Meena' }, LONG))
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/'), LONG)
      expect((await world.asha.get<{ row_id: string }>('/api/whoami')).row_id).toBe(world.meena.user)
      first.unmount()
    })
    await step('"Asha" exits', async () => {
      // somewhere else by now: a list, read as Meena, with the bar on it
      at(tableHref(VISITS.name))
      await renderSession(tableHref(VISITS.name), world.asha)
      await userEvent.click(within(await screen.findByTestId('view-as-banner', {}, LONG)).getByRole('button', { name: 'Exit' }))
    })
    await step('"Asha" is back on that check, as themself', async () => {
      await waitFor(() => expect(assign).toHaveBeenLastCalledWith(check()), LONG)
      expect(reload).not.toHaveBeenCalled()
      expect(viewedPerson()).toBeNull()
      expect((await world.asha.get<{ row_id: string }>('/api/whoami')).row_id).toBe(world.asha.user)
    })
  })
})
