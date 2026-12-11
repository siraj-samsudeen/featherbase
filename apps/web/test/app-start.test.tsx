// How an app's page opens, written once (Forecasting's #1419 and #1454, now Shop Floor's AppStart): its first reads,
// then its screen, or one of four things said plainly. The app here is a made-up one, "orders".
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { AppStart } from '@featherbase/shop-floor'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const refusal = (status: number, message = 'refused') => Object.assign(new Error(message), { status })
const Orders = () => <h1>Open orders</h1>
const words = {
  opening: 'Opening your orders…',
  noAccess: { title: "You don't have access to orders", body: 'Ask your manager to add you to a store.' },
  noData: { title: 'No orders yet', body: 'Orders appear here once the first one is placed.' },
}
const start = (ready: () => Promise<'open' | 'no-data' | 'no-access'>, extra: Partial<Parameters<typeof AppStart>[0]> = {}) =>
  render(<AppStart ready={ready} app={async () => Orders} {...words} {...extra} />)

describe("an app's page opens", () => {
  test("on its own screen once its first reads say there is something to show; it says it is opening until then", async () => {
    const app = vi.fn(async () => Orders)
    start(async () => 'open', { app })
    expect(screen.getByText('Opening your orders…')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Open orders' })).toBeInTheDocument()
    expect(app).toHaveBeenCalledTimes(1)
  })

  test("with the app's own words when nothing is loaded yet, and its screen is never fetched", async () => {
    const app = vi.fn(async () => Orders)
    start(async () => 'no-data', { app })
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument()
    expect(screen.getByText('Orders appear here once the first one is placed.')).toBeInTheDocument()
    expect(app).not.toHaveBeenCalled()
  })

  test('saying the person has no access when the read is refused, never "nothing yet"', async () => {
    start(async () => { throw refusal(403) })
    expect(await screen.findByTestId('problem-no-access')).toHaveTextContent("You don't have access to orders")
    expect(screen.getByTestId('problem-no-access')).toHaveTextContent('Ask your manager to add you to a store.')
    expect(screen.queryByText('No orders yet')).not.toBeInTheDocument()
  })

  test("saying the same when the app's first reads find it is not open to this person, and its screen is never fetched", async () => {
    const app = vi.fn(async () => Orders)
    start(async () => 'no-access', { app })
    expect(await screen.findByTestId('problem-no-access')).toHaveTextContent("You don't have access to orders")
    expect(app).not.toHaveBeenCalled()
    cleanup()
    // any other refused read is not taken for no access
    start(async () => { throw refusal(417, 'That column cannot be filtered') })
    expect(await screen.findByTestId('problem-failed')).toBeInTheDocument()
  })

  test('by signing in again when the sign-in has lapsed, coming back to the same address', async () => {
    const location = { pathname: '/orders/', search: '?view=late', hash: '#o-1', href: '' }
    vi.stubGlobal('location', location)
    start(async () => { throw refusal(401) })
    await vi.waitFor(() => expect(location.href).toBe(`/featherbase/login?next=${encodeURIComponent('/orders/?view=late#o-1')}`))
    expect(screen.queryByTestId('problem-failed')).not.toBeInTheDocument()
  })

  test('asking to try again for anything else (a broken connection, a server error): Try again reloads', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    start(async () => { throw new TypeError('Failed to fetch') })
    expect(await screen.findByTestId('problem-failed')).toHaveTextContent("This page couldn't load")
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  test("asking to try again too when the app's screen itself fails to load", async () => {
    start(async () => 'open', { app: async () => { throw new TypeError('Failed to fetch dynamically imported module') } })
    expect(await screen.findByTestId('problem-failed')).toBeInTheDocument()
  })
})
