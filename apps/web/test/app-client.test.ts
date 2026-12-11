// #1536: one client for an app's page to talk to the platform, in Shop Floor, instead of one written per app.
// The platform is played by a stand-in `fetch`; the app is a made-up one, "orders".
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, VIEWING_AS_ATTRIBUTE, VIEWING_ONLY, appClient, myPlaces, runningApp, startViewAs, viewAsOffer } from '@featherbase/shop-floor/app-client'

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

  it("a refusal that is not JSON (a gateway's own page) still gets the call's plain words", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 })))
    expect(await orders.read('open_orders').catch(e => e)).toMatchObject({ message: 'Request failed', status: 502 })
    expect(await orders.act('ship', {}).catch(e => e)).toMatchObject({ message: 'That did not go through. Try again.', status: 502 })
    expect(await startViewAs('psn_x', 'Asha Rao').catch(e => e)).toMatchObject({ message: 'Could not view as them. Try again.', status: 502 })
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

// #1554: a custom screen also reads and writes Table rows directly. One paging loop, in the client.
describe("a Table's rows, from an app's page", () => {
  type Call = { path: string; query: Record<string, string>; method: string; headers: Record<string, string>; body?: unknown }
  const calls: Call[] = []
  const serve = (answer: (call: Call) => Answer) => {
    calls.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const [path, search = ''] = String(url).split('?')
      const call: Call = { path, query: Object.fromEntries(new URLSearchParams(search)), method: init?.method ?? 'GET',
        headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(call)
      const a = answer(call)
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status })
    }))
  }
  const lines = orders.table('orders.order line')
  const page = (total: number) => (call: Call): Answer => {
    const start = Number(call.query.limit_start)
    return { status: 200, body: { total, data: Array.from({ length: Math.min(500, total - start) }, (_, i) => ({ row_id: `L${start + i}` })) } }
  }

  it('reads every matching row: the first page, then the rest by the total it names, in row order', async () => {
    serve(page(1200))
    const rows = await lines.rows<{ row_id: string }>(['qty'], { filters: [['order', '=', 'O-1']] })
    expect(rows.map(r => r.row_id)).toEqual(Array.from({ length: 1200 }, (_, i) => `L${i}`))
    expect(calls.map(c => c.query.limit_start)).toEqual(['0', '500', '1000'])
    expect(calls[0]).toMatchObject({ path: '/api/table/orders.order%20line', method: 'GET', headers: { 'X-Featherbase-App-Version': 'orders@1.2.0' },
      query: { fields: JSON.stringify(['row_id', 'qty']), filters: JSON.stringify([['order', '=', 'O-1']]), limit_page_length: '500', order_by: 'row_id asc' } })
    expect(calls[0].query.with_retired).toBeUndefined()
  })

  it('a short Table is one request; its order and its retired rows are the caller\'s to ask for', async () => {
    serve(page(3))
    expect(await lines.rows(['qty'], { orderBy: 'updated_at desc', withRetired: true })).toHaveLength(3)
    expect(calls).toHaveLength(1)
    expect(calls[0].query).toMatchObject({ order_by: 'updated_at desc', with_retired: 'true' })
    expect(calls[0].query.filters).toBeUndefined()
  })

  it("reads in the Table's own order when the page asks for none, and asks for row_id once (#1561)", async () => {
    serve(page(3))
    await lines.rows(['row_id', 'qty'], { orderBy: null })
    expect(calls[0].query.order_by).toBeUndefined()
    expect(calls[0].query.fields).toBe(JSON.stringify(['row_id', 'qty']))
  })

  it('calls a platform route it has no name for, with the same header, refusals and words (#1572)', async () => {
    serve(call => (call.method === 'PATCH' ? { status: 200, body: { row_id: 'O-1', note: 'late' } } : { status: 403, body: { error: { message: 'Not yours to change' } } }))
    expect(await orders.request('/api/table/orders.order/O-1', { method: 'PATCH', body: { note: 'late' } })).toEqual({ row_id: 'O-1', note: 'late' })
    expect(calls[0]).toMatchObject({ path: '/api/table/orders.order/O-1', method: 'PATCH', body: { note: 'late' }, headers: { 'X-Featherbase-App-Version': 'orders@1.2.0' } })
    expect(await orders.request('/api/user_settings/orders.seen', { method: 'PUT', body: {} }).catch(e => e)).toMatchObject({ message: 'Not yours to change', status: 403 })
    expect(calls[1].method).toBe('PUT')
    await orders.request('/api/user_settings/orders.seen').catch(() => undefined)
    expect(calls[2]).toMatchObject({ method: 'GET', body: undefined })
  })

  it('uploads a private file onto a row of the Table (#1572)', async () => {
    let form: FormData | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      form = init?.body as FormData
      return new Response(JSON.stringify({ file_url: '/private/files/b.png' }), { status: 200 })
    }))
    expect(await lines.uploadPrivate(new File(['x'], 'b.png'), 'L7')).toBe('/private/files/b.png')
    expect([form!.get('ref_table'), form!.get('ref_name')]).toEqual(['orders.order line', 'L7'])
  })

  it('lists the people who may be named on the Table (#1561)', async () => {
    serve(() => ({ status: 200, body: { data: [{ row_id: 'P1', full_name: 'Asha Made-Up' }] } }))
    expect(await lines.members<{ row_id: string; full_name: string }>()).toEqual([{ row_id: 'P1', full_name: 'Asha Made-Up' }])
    expect(calls[0]).toMatchObject({ path: '/api/table_members/orders.order%20line', method: 'GET' })
  })

  it("uploads a private file for the Table, and answers where it is kept; a refusal carries the platform's words (#1561)", async () => {
    const forms: FormData[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      forms.push(init?.body as FormData)
      expect(url).toBe('/api/upload_file')
      expect(init?.headers).toEqual({ 'X-Featherbase-App-Version': 'orders@1.2.0' })
      return forms.length === 1 ? new Response(JSON.stringify({ file_url: '/private/files/a.png' }), { status: 200 })
        : new Response(JSON.stringify({ error: { message: 'That file is too large' } }), { status: 413 })
    }))
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    expect(await lines.uploadPrivate(file)).toBe('/private/files/a.png')
    expect([forms[0].get('is_private'), forms[0].get('ref_table'), (forms[0].get('file') as File).name]).toEqual(['1', 'orders.order line', 'a.png'])
    expect(await lines.uploadPrivate(file).catch(e => e)).toMatchObject({ message: 'That file is too large', status: 413 })
    // a refusal that is not JSON (a gateway's own page) still gets words
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Request Entity Too Large</html>', { status: 413 })))
    expect(await lines.uploadPrivate(file).catch(e => e)).toMatchObject({ message: 'Could not upload the file', status: 413 })
  })

  it('reads many pages a few at a time, never all at once', async () => {
    let open = 0, most = 0
    calls.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      open++; most = Math.max(most, open)
      await new Promise(r => setTimeout(r, 1))
      open--
      const start = Number(new URLSearchParams(String(url).split('?')[1]).get('limit_start'))
      return new Response(JSON.stringify({ total: 10_000, data: Array.from({ length: 500 }, (_, i) => ({ row_id: `L${start + i}` })) }))
    }))
    expect(await lines.rows(['qty'])).toHaveLength(10_000)
    expect(most).toBe(8)
  })

  it('reads one row, whichever way the platform wraps it', async () => {
    serve(() => ({ status: 200, body: { data: { row_id: 'L1', qty: 2 } } }))
    expect(await lines.row('L 1')).toEqual({ row_id: 'L1', qty: 2 })
    expect(calls[0].path).toBe('/api/table/orders.order%20line/L%201')
    serve(() => ({ status: 200, body: { row_id: 'L1', qty: 2 } }))
    expect(await lines.row('L1')).toEqual({ row_id: 'L1', qty: 2 })
  })

  it('saves a row and retires one, saying why', async () => {
    serve(() => ({ status: 200, body: { row_id: 'L1' } }))
    expect(await lines.save({ qty: 3 })).toEqual({ row_id: 'L1' })
    await lines.retire('L 1', 'Entered twice')
    expect(calls.map(c => [c.method, c.path, c.body])).toEqual([
      ['POST', '/api/save_row', { table: 'orders.order line', row: { qty: 3 } }],
      ['POST', '/api/table/orders.order%20line/L%201:retire', { reason: 'Entered twice' }]])
    expect(calls[0].headers).toMatchObject({ 'Content-Type': 'application/json', 'X-Featherbase-App-Version': 'orders@1.2.0' })
  })

  it('asks who is named on rows 500 rows at a time, as one answer', async () => {
    serve(call => ({ status: 200, body: Object.fromEntries((call.body as { rows: string[] }).rows.map(id => [id, { created_by: { name: 'Asha Rao' } }])) }))
    const ids = Array.from({ length: 620 }, (_, i) => `L${i}`)
    const people = await lines.people<{ name: string }>(ids, ['created_by'])
    expect(Object.keys(people)).toHaveLength(620)
    expect(people.L619.created_by.name).toBe('Asha Rao')
    expect(calls.map(c => [c.path, (c.body as { rows: string[]; table: string; columns: string[] }).rows.length])).toEqual([['/api/row_people', 500], ['/api/row_people', 120]])
    expect(calls[0].body).toMatchObject({ table: 'orders.order line', columns: ['created_by'] })
  })

  it('counts the rows holding each value of a column, in one call', async () => {
    serve(() => ({ status: 200, body: { data: [{ label: 'open', value: 4 }] } }))
    expect(await lines.countBy('status', [['order', '=', 'O-1']])).toEqual([{ label: 'open', value: 4 }])
    expect(calls[0]).toMatchObject({ path: '/api/dashboard/chart', method: 'POST', body: { table: 'orders.order line', group_by: 'status', filters: [['order', '=', 'O-1']] } })
  })

  it("a refusal is an ApiError with the platform's words; View as ending reloads the page", async () => {
    serve(() => ({ status: 403, body: { error: { message: 'You may not read Order Line.' } } }))
    expect(await lines.rows(['qty']).catch(e => e)).toMatchObject({ message: 'You may not read Order Line.', status: 403 })
    expect(await lines.rows(['qty']).catch(e => e)).toBeInstanceOf(ApiError)
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    serve(() => ({ status: 409, body: { error: { message: 'View as has ended. Reload the page.' } } }))
    await lines.save({}).catch(() => {})
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a refusal that is not JSON (a gateway\'s own page) is still an ApiError, with plain words', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502 })))
    expect(await lines.rows(['qty']).catch(e => e)).toMatchObject({ message: 'Request failed', status: 502 })
    expect(await lines.rows(['qty']).catch(e => e)).toBeInstanceOf(ApiError)
  })
})

// #1559: an app whose Tables are read within a person's places asks the platform whether they have any.
describe('how many places the person has', () => {
  it("is the platform's answer", async () => {
    stub({ '/api/my_places': { status: 200, body: { places: 3 } } })
    expect(await myPlaces()).toBe(3)
    stub({ '/api/my_places': { status: 200, body: { places: 0 } } })
    expect(await myPlaces()).toBe(0)
  })
  it('a failed answer is thrown, never read as none: a lapsed sign-in still signs in again', async () => {
    stub({ '/api/my_places': { status: 401 } })
    expect(await myPlaces().catch(e => e)).toMatchObject({ status: 401 })
  })
})

describe("the sign-in this browser tab stored (#1561)", () => {
  const kept = appClient('orders', '1.2.0', { storedSignIn: true })
  it('an app that asks for it sends that sign-in ahead of the cookie, on every kind of call; without one, the cookie alone', async () => {
    stub({ '/api/whoami': { status: 200, body: { row_id: 'P1' } }, '/api/app_reads/orders/open': { status: 200, body: { result: 1 } },
      '/api/table/orders.order/O-1': { status: 200, body: { row_id: 'O-1' } }, '/api/upload_file': { status: 200, body: { file_url: '/f' } } })
    await kept.signedIn()
    window.localStorage.setItem('fc_token', 'tab-sign-in')
    expect(await kept.signedIn<{ row_id: string }>()).toEqual({ row_id: 'P1' })
    await kept.read('open')
    await kept.table('orders.order').row('O-1')
    await kept.table('orders.order').uploadPrivate(new File(['x'], 'a.png'))
    const sentWith = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.headers as Record<string, string>).Authorization)
    expect(sentWith).toEqual([undefined, ...Array(4).fill('Bearer tab-sign-in')])
  })

  it('an app that does not ask for it goes by the cookie alone, as Dash and Forecasting do', async () => {
    window.localStorage.setItem('fc_token', 'tab-sign-in')
    stub({ '/api/whoami': { status: 200, body: { row_id: 'P1' } }, '/api/app_reads/orders/open': { status: 200, body: { result: 1 } } })
    await orders.signedIn()
    await orders.read('open')
    expect(sent().map(call => call.headers.Authorization)).toEqual([undefined, undefined])
  })

  it('a lapsed sign-in is thrown with its status', async () => {
    stub({ '/api/whoami': { status: 401 } })
    expect(await orders.signedIn().catch(e => e)).toMatchObject({ status: 401 })
  })
})
