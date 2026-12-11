// #1536: one client for an app's page to talk to the platform, in Shop Floor, instead of one written per app.
// The platform is played by a stand-in `fetch`; the app is a made-up one, "orders".
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, VIEWING_AS_ATTRIBUTE, VIEWING_ONLY, appClient, runningApp, startViewAs, viewAsOffer } from '@featherbase/shop-floor/app-client'

type Answer = { status: number; body?: unknown }
const sent = () => vi.mocked(fetch).mock.calls.map(([path, init]) => ({
  path: String(path), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined }))
const stub = (answers: Record<string, Answer>) =>
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const answer = answers[path] ?? { status: 404 }
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status })
  }))
const orders = appClient('orders', '1.2.0')

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute(VIEWING_AS_ATTRIBUTE)
  window.localStorage.clear()
})

describe("an app's own reads and actions", () => {
  it('a read names the app and the version the page was built at, and answers the result', async () => {
    stub({ '/api/app_reads/orders/open%20orders': { status: 200, body: { result: { count: 3 } } } })
    expect(await orders.read('open orders', { store: 'S1' })).toEqual({ count: 3 })
    expect(sent()).toEqual([{ path: '/api/app_reads/orders/open%20orders', headers: { 'Content-Type': 'application/json', 'X-Featherbase-App-Version': 'orders@1.2.0' }, body: { payload: { store: 'S1' } } }])
    expect(orders.headers).toEqual({ 'X-Featherbase-App-Version': 'orders@1.2.0' })
  })

  it("a refusal is thrown with the platform's own words and its status", async () => {
    stub({ '/api/app_reads/orders/open_orders': { status: 403, body: { error: { message: 'Orders is not open to you.' } } } })
    const refusal = await orders.read('open_orders').catch(e => e)
    expect(refusal).toBeInstanceOf(ApiError)
    expect(refusal).toMatchObject({ message: 'Orders is not open to you.', status: 403 })
    stub({})
    expect(await orders.read('open_orders').catch(e => e)).toMatchObject({ message: 'Request failed', status: 404 })
    expect(await orders.act('ship', {}).catch(e => e)).toMatchObject({ message: 'That did not go through. Try again.', status: 404 })
  })

  it('an action carries a fresh key each time, or the key the page keeps for a retry', async () => {
    stub({ '/api/app_actions/orders/ship': { status: 200, body: { result: 'shipped' } } })
    expect(await orders.act('ship', { order: 'O-1' })).toBe('shipped')
    await orders.act('ship', { order: 'O-1' })
    await orders.act('ship', { order: 'O-1' }, { key: 'kept' })
    const keys = sent().map(call => call.body.idempotencyKey)
    expect(keys[0]).not.toBe(keys[1])
    expect(keys[2]).toBe('kept')
    expect(sent()[0]).toMatchObject({ headers: { 'X-Featherbase-App-Version': 'orders@1.2.0' }, body: { payload: { order: 'O-1' } } })
  })

  it('while a tester views as someone, an action is refused before anything is sent', async () => {
    stub({})
    document.documentElement.setAttribute(VIEWING_AS_ATTRIBUTE, '')
    expect(await orders.act('ship', {}).catch(e => e)).toMatchObject({ message: VIEWING_ONLY, status: 403 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('when the platform says View as has ended, the page reloads', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    stub({ '/api/app_reads/orders/open_orders': { status: 409, body: { error: { message: 'View as has ended. Reload the page.' } } },
      '/api/app_actions/orders/ship': { status: 409, body: { error: { message: 'Orders was upgraded. Reload the page.' } } } })
    await orders.act('ship', {}).catch(() => {})
    expect(reload).not.toHaveBeenCalled()
    await orders.read('open_orders').catch(() => {})
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('another app on the same instance', () => {
  it('is called at the version the instance runs', async () => {
    stub({ '/api/runtime_app_versions': { status: 200, body: ['orders@1.2.0', 'helpdesk@0.4.1'] },
      '/api/app_actions/helpdesk/create': { status: 200, body: { result: { ticket: 'T-1' } } } })
    const helpdesk = await runningApp('helpdesk')
    expect(await helpdesk!.act('create', { title: 'Late order' })).toEqual({ ticket: 'T-1' })
    expect(sent()[1].headers['X-Featherbase-App-Version']).toBe('helpdesk@0.4.1')
  })

  it("is null when it isn't running here, or the platform can't say", async () => {
    stub({ '/api/runtime_app_versions': { status: 200, body: ['orders@1.2.0', 'helpdesk-archive@2.0.0'] } })
    expect(await runningApp('helpdesk')).toBeNull()
    stub({ '/api/runtime_app_versions': { status: 200, body: { not: 'a list' } } })
    expect(await runningApp('helpdesk')).toBeNull()
    stub({})
    expect(await runningApp('helpdesk')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await runningApp('helpdesk')).toBeNull()
  })
})

// What an app's page asks the platform when it has nothing to show the person.
describe('accessFacts', () => {
  const manager = { status: 200, body: { capabilities: { manage: true } } }

  it('someone who does not manage the instance is never asked about instance health', async () => {
    stub({ '/api/whoami': { status: 200, body: { capabilities: { manage: false } } } })
    expect(await orders.accessFacts()).toEqual({ manages: false })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('a manager is told what instance health says this app lacks', async () => {
    stub({ '/api/whoami': manager, '/api/instance-health': { status: 200, body: { checks: [
      { key: 'app-setup:helpdesk', missing: ['secret OTHER'] },
      { key: 'app-setup:orders', missing: ['secret X'], fix: 'Set it.' }] } } })
    expect(await orders.accessFacts()).toEqual({ manages: true, missing: ['secret X'], fix: 'Set it.' })
  })

  it('unreadable answers leave a reader, or a manager with nothing known to be missing', async () => {
    stub({})
    expect(await orders.accessFacts()).toEqual({ manages: false })
    stub({ '/api/whoami': manager, '/api/instance-health': { status: 403 } })
    expect(await orders.accessFacts()).toEqual({ manages: true, missing: undefined, fix: null })
  })
})

// #1469: one button. What a person is offered for someone else follows what the platform says they may do.
describe('View as, from an app', () => {
  it('offers Act as to someone who may act, View as to someone who may only view, and nothing to anyone else', async () => {
    stub({ '/api/view_as': { status: 200, body: { may: true, mode: 'act', viewing: null } } })
    expect(await viewAsOffer()).toBe('Act as')
    stub({ '/api/view_as': { status: 200, body: { may: true, mode: 'view', viewing: { person: 'psn_x' } } } })
    expect(await viewAsOffer()).toBe('View as')
    stub({ '/api/view_as': { status: 200, body: { may: false } } })
    expect(await viewAsOffer()).toBeNull()
    stub({})
    expect(await viewAsOffer()).toBeNull()
  })

  it("offers nothing from inside an acting session: the bar's Switch person is the way on", async () => {
    stub({ '/api/view_as': { status: 200, body: { may: true, mode: 'act', viewing: { person: 'psn_x', acting: true } } } })
    expect(await viewAsOffer()).toBeNull()
  })

  it("starting it tells the platform's pages whom they are about, and lands on the app's home", async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { pathname: '/orders/', assign })
    stub({ '/api/view_as/start': { status: 200 } })
    await startViewAs('psn_x', 'Asha Rao')
    expect(sent()[0]).toMatchObject({ path: '/api/view_as/start', body: { person: 'psn_x' } })
    expect(JSON.parse(window.localStorage.getItem('featherbase.viewing-as')!)).toEqual({ row_id: 'psn_x', full_name: 'Asha Rao' })
    expect(window.localStorage.getItem('featherbase.view-as.changed')).not.toBeNull()
    expect(assign).toHaveBeenCalledWith('/orders/')
  })

  it("a refusal to start is thrown with the platform's words, and the page stays", async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { pathname: '/orders/', assign })
    stub({ '/api/view_as/start': { status: 403, body: { error: { message: 'You may not view as them.' } } } })
    expect(await startViewAs('psn_x', 'Asha Rao').catch(e => e)).toMatchObject({ message: 'You may not view as them.', status: 403 })
    stub({})
    expect(await startViewAs('psn_x', 'Asha Rao').catch(e => e)).toMatchObject({ message: 'Could not view as them. Try again.' })
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('an answer that is not JSON', () => {
  const html = () => vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad gateway</html>', { status: 502 })))

  it('is a refusal in plain words, for a read, an action and starting View as', async () => {
    html()
    await expect(orders.read('open')).rejects.toMatchObject({ message: 'Request failed', status: 502 })
    await expect(orders.act('ship', {})).rejects.toMatchObject({ message: 'That did not go through. Try again.', status: 502 })
    await expect(startViewAs('psn_made_up', 'Made Up')).rejects.toMatchObject({ message: 'Could not view as them. Try again.', status: 502 })
  })
})
