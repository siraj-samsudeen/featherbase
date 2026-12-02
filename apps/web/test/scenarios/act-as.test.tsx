// act-as's fenced scenarios that a person reads on screen (#1469), in the real Admin against the
// real server. The rest of the capability's scenarios run on the server
// (apps/server/test/scenarios/act-as.test.ts).
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe } from 'vitest'
import { scenarioFor } from 'server/test/scenario'
import { WORK, actAsWorld, exit, pinned, removeActAsApps, start } from 'server/test/act-as-app'
import type { RowPeople } from 'shared'
import { RowPersonLabel } from '@featherbase/shop-floor'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { ActingMarksContext, type ActingMarks } from '../../src/components/ActAs'
import { ListCell } from '../../src/components/ListRows'
import { DEFAULT_SETTINGS } from '../../src/lib/settings'
import { test, expect, renderApp } from '../pg-test'
import { setViewedPerson } from '../../src/lib/viewing-as'

const scenario = scenarioFor(test, 'act-as')
const WAIT = { timeout: 15_000 }
afterEach(async () => { setViewedPerson(null); await removeActAsApps() })

describe('act-as', () => {
  scenario('A person who may act is offered acting', async ({ admin, createUser }, step) => {
    const { priya } = await actAsWorld(admin, createUser)
    await step('Priya may act as others')
    await step('Priya opens the bar', async () => { await renderApp('/featherbase/admin', priya) })
    await step('she is offered to act as someone, not to view as them', async () => {
      const button = await screen.findByTestId('view-as-button', {}, WAIT)
      expect(button).toHaveTextContent(/^Act as$/)
      expect(button).toHaveAttribute('title', 'Act as someone (Ctrl+Shift+K)')
      expect(screen.queryByRole('button', { name: /View as/ })).toBeNull()
    })
  })

  scenario('The bar says whose changes these are', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await step('Priya is acting as Meena', async () => {
      await start(priya, meena.user)
      setViewedPerson({ row_id: meena.user!, full_name: 'Meena Leader' })
    })
    await step('Priya opens any page', async () => { await renderApp('/featherbase/admin', priya) })
    await step('the bar says she is acting as Meena, that what she changes is saved as Meena\'s, and that she is Priya', async () => {
      const banner = await screen.findByTestId('view-as-banner', {}, WAIT)
      await waitFor(() => expect(banner).toHaveTextContent('Acting as Meena Leader'), WAIT)
      expect(within(banner).getByTestId('acting-terms')).toHaveTextContent('What you change is saved as theirs · you are Priya Tester')
      expect(within(banner).getByTestId('view-as-switch')).toHaveTextContent('Switch person')
      expect(within(banner).getByTestId('view-as-exit')).toHaveTextContent('Exit')
    })
  })

  scenario('The mark reads the same on every screen', async ({ admin, createUser }, step) => {
    const { priya, meena } = await actAsWorld(admin, createUser)
    await step('Priya, acting as Meena, created a row', async () => {
      await start(priya, meena.user)
      await priya.post('/api/save_row', { table: WORK, row: { row_id: 'made', title: 'Made while acting' } })
      await exit(priya)
    })
    await step('the row\'s creator is shown', async () => {
      // The Admin's list cell, from its marks; an app's screen, from POST /api/row_people with the shared label.
      const marks = await pinned(admin).post<ActingMarks>('/api/acting_marks', { table: WORK, rows: ['made'] })
      const people = await pinned(admin).post<RowPeople>('/api/row_people', { table: WORK, rows: ['made'], columns: ['created_by'] })
      const { setSession } = await import('../../src/lib/api')
      setSession(admin.token!, { row_id: admin.user!, email: null, full_name: 'Administrator' })
      const col = { column_name: 'created_by', label: 'Created By', column_type: 'Reference', reference_table: 'Person' } as Parameters<typeof ListCell>[0]['col']
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ActingMarksContext.Provider value={marks}>
            <div data-testid="admin-cell"><ListCell row={{ row_id: 'made', created_by: meena.user }} col={col} table={WORK} settings={DEFAULT_SETTINGS} first={false} /></div>
          </ActingMarksContext.Provider>
          <div data-testid="app-label"><RowPersonLabel person={people.made!.created_by!} /></div>
        </QueryClientProvider>,
      )
    })
    await step('it reads "Meena Leader · by Priya Tester (acting)"', async () => {
      await waitFor(() => expect(screen.getByTestId('admin-cell')).toHaveTextContent('Meena Leader · by Priya Tester (acting)'), WAIT)
      expect(screen.getByTestId('app-label')).toHaveTextContent(/^Meena Leader.* · by Priya Tester \(acting\)$/)
      for (const where of ['admin-cell', 'app-label'])
        expect(within(screen.getByTestId(where)).getByTestId('acting-by')).toHaveAttribute('title', 'Priya Tester made this change while acting as Meena Leader. It counts as theirs.')
    })
  })
})
