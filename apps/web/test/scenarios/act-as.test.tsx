// act-as's fenced scenarios that a person reads on screen (#1469), in the real Admin against the
// real server. The rest of the capability's scenarios run on the server
// (apps/server/test/scenarios/act-as.test.ts).
import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe } from 'vitest'
import { scenarioFor } from 'server/test/scenario'
import { actAsWorld, removeActAsApps, start } from 'server/test/act-as-app'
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
})
