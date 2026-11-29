// #1468: every `/api` call the page makes says what started it, and a click on a button, a link or a tab is
// reported by itself. A scripted fetch stands in for the server, and a clock the test moves stands in for time.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PAGE_HEADER, REQUEST_TRAIL_PATH, STARTED_BY_HEADER, STARTED_FROM_HEADER, STARTED_LABEL_HEADER } from 'shared'
import { controlName, fieldName, installRequestTrail, trailRequests } from '../src/lib/request-trail'

const OK = () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })

type Call = { path: string; headers: Headers; body: string | null }
/** A fetch that records each call's headers and body. Calls to `failing` reject. */
function recording(failing = '') {
  const calls: Call[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request && !init ? input : new Request(new URL(input instanceof Request ? input.url : String(input), window.location.href), init)
    const path = new URL(request.url).pathname
    calls.push({ path, headers: request.headers, body: request.body ? await request.text() : null })
    if (failing && path === failing) throw new TypeError('Failed to fetch')
    return OK()
  }) as unknown as typeof globalThis.fetch
  return { fetch, calls, api: () => calls.filter((call) => call.path !== REQUEST_TRAIL_PATH), reports: () => calls.filter((call) => call.path === REQUEST_TRAIL_PATH) }
}

const original = window.fetch
let clock = 1_000_000
const now = () => clock
const pass = (ms: number) => { clock += ms }
beforeEach(() => { vi.useFakeTimers(); clock = 1_000_000; document.body.innerHTML = ''; localStorage.clear() })
afterEach(() => {
  vi.useRealTimers()
  window.fetch = original
  delete (window as unknown as Record<symbol, boolean>)[Symbol.for('featherbase.request-trail')]
})

const told = (call: Call) => [call.headers.get(STARTED_BY_HEADER), decodeURIComponent(call.headers.get(STARTED_LABEL_HEADER) ?? '')]
const idOf = (call: Call) => call.headers.get(STARTED_FROM_HEADER)
function page(html: string) {
  document.body.innerHTML = html
  const recorder = recording()
  window.fetch = recorder.fetch
  installRequestTrail(window, document, { now })
  return recorder
}
const on = (selector: string) => document.querySelector(selector)!
const press = (selector: string) => on(selector).dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
const hover = (selector: string) => on(selector).dispatchEvent(new Event('pointerover', { bubbles: true, composed: true }))

describe('trailRequests', () => {
  const origin = () => ({ id: 'click-1', by: 'click' as const, label: 'button: சேமி' })

  test('an /api call says what started it and which page made it, beside its own headers', async () => {
    const { fetch, calls } = recording()
    const settled = vi.fn()
    await trailRequests(fetch, origin, () => '/forecasting/plan', settled)('/api/save_row', { method: 'POST', headers: { authorization: 'Bearer made-up' }, body: '{}' })
    expect(idOf(calls[0])).toBe('click-1')
    // A name in any script travels in a header.
    expect(told(calls[0])).toEqual(['click', 'button: சேமி'])
    expect(calls[0].headers.get(PAGE_HEADER)).toBe('/forecasting/plan')
    expect(calls[0].headers.get('authorization')).toBe('Bearer made-up')
    expect(settled).toHaveBeenCalledTimes(1)
  })

  test('a call given as a Request keeps its headers; one with no control named sends no label', async () => {
    const { fetch, calls } = recording()
    await trailRequests(fetch, () => ({ id: 'open-1', by: 'page', label: '' }))(new Request(new URL('/api/whoami', window.location.href), { headers: { 'X-Featherbase-App-Version': 'tasker@1.0.0' } }))
    expect(calls[0].headers.get('X-Featherbase-App-Version')).toBe('tasker@1.0.0')
    expect(calls[0].headers.get(STARTED_BY_HEADER)).toBe('page')
    expect(calls[0].headers.has(STARTED_LABEL_HEADER)).toBe(false)
    expect(calls[0].headers.get(PAGE_HEADER)).toBe(window.location.pathname)
  })

  test('a call to another site, or to anything but /api, is passed on untouched', async () => {
    const { fetch, calls } = recording()
    const trailed = trailRequests(fetch, origin)
    await trailed('https://elsewhere.example/api/thing')
    await trailed('/featherbase/bar.js')
    expect(calls.map(idOf)).toEqual([null, null])
  })

  test('a call that fails is still told to have ended', async () => {
    const { fetch } = recording('/api/down')
    const settled = vi.fn()
    await expect(trailRequests(fetch, origin, undefined, settled)('/api/down')).rejects.toThrow('Failed to fetch')
    expect(settled).toHaveBeenCalledTimes(1)
  })
})

describe('what a control is called', () => {
  test('a button, a link, a tab and a section, by what they are and their name on the page', () => {
    document.body.innerHTML = `
      <button id="save">  Save
        changes </button><button id="close" aria-label="Close"><svg></svg></button><button id="icon" title="Refresh"></button>
      <a id="store" href="/admin/table/store/row/N1">North store</a><div id="tab" role="tab">Activity</div><details><summary id="more">More</summary></details>`
    expect(['#save', '#close', '#icon', '#store', '#tab', '#more'].map((s) => controlName(on(s)))).toEqual([
      'button: Save changes', 'button: Close', 'button: Refresh', 'link: North store', 'tab: Activity', 'section: More'])
  })

  test('a field by its label, never by what it holds', () => {
    document.body.innerHTML = `
      <input id="a" aria-label="Search stores" value="secret typed text"><label for="b">Quantity</label><input id="b" value="900">
      <label>Remarks <textarea id="c">private remark</textarea></label><input id="d" placeholder="Filter Table..." value="x"><input id="e" name="section" value="x">`
    const names = ['#a', '#b', '#c', '#d', '#e'].map((s) => fieldName(on(s)))
    expect(names).toEqual(['field: Search stores', 'field: Quantity', 'field: Remarks private remark', 'field: Filter Table...', 'field: section'])
    expect(names.join()).not.toMatch(/secret typed text|900/)
  })
})

describe('installRequestTrail', () => {
  test('calls after one click share its id and name its button; the next click begins another', async () => {
    const { api } = page('<button id="save">Save</button><a id="store" href="/x">North store</a>')
    await window.fetch('/api/whoami')
    press('#save')
    await window.fetch('/api/app_reads/forecasting/plan', { method: 'POST' })
    await window.fetch('/api/save_row', { method: 'POST' })
    press('#store')
    await window.fetch('/api/whoami')
    const [opening, read, save, next] = api()
    expect(told(opening)).toEqual(['page', ''])
    expect(idOf(opening)).toMatch(/^[0-9a-f]{16}$/)
    expect(told(read)).toEqual(['click', 'button: Save'])
    expect(idOf(save)).toBe(idOf(read))
    expect(told(next)).toEqual(['click', 'link: North store'])
    expect(new Set([opening, read, next].map(idOf)).size).toBe(3)
  })

  test('a click on a button, a link or a tab is reported by itself, in one batch; a click on nothing is not', async () => {
    localStorage.setItem('fc_token', 'made-up-session')
    const { api, reports } = page('<button id="cancel">Cancel</button><div id="tab" role="tab">Map</div><p id="text">Words</p>')
    press('#cancel')
    pass(300)
    press('#tab')
    press('#text')
    expect(reports()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(2000)
    expect(api()).toHaveLength(0)
    expect(reports()).toHaveLength(1)
    expect(reports()[0].headers.get('authorization')).toBe('Bearer made-up-session')
    // The report is not itself a traced call.
    expect(idOf(reports()[0])).toBeNull()
    const { clicks } = JSON.parse(reports()[0].body!) as { clicks: Record<string, unknown>[] }
    expect(clicks).toEqual([
      { id: expect.stringMatching(/^[0-9a-f]{16}$/), by: 'click', label: 'button: Cancel', page: window.location.pathname, at: 1_000_000 },
      { id: expect.stringMatching(/^[0-9a-f]{16}$/), by: 'click', label: 'tab: Map', page: window.location.pathname, at: 1_000_300 },
    ])
  })

  test('more clicks than one batch holds go in the next; a page being left sends what it holds; a failed report is dropped', async () => {
    document.body.innerHTML = '<button id="b">Next</button>'
    const recorder = recording(REQUEST_TRAIL_PATH)
    window.fetch = recorder.fetch
    installRequestTrail(window, document, { now })
    for (let i = 0; i < 51; i++) press('#b')
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    expect(recorder.reports().map((r) => (JSON.parse(r.body!) as { clicks: unknown[] }).clicks.length)).toEqual([50, 1])
    // No session on this browser: the report carries no token of its own.
    expect(recorder.reports()[0].headers.has('authorization')).toBe(false)
    press('#b')
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(recorder.reports()).toHaveLength(3)
  })

  test('a button worked from the keyboard, and Enter in a field, are key presses', async () => {
    const { api, reports } = page('<button id="save">Save</button><input id="q" aria-label="Search stores" value="north">')
    on('#save').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    await window.fetch('/api/save_row', { method: 'POST' })
    on('#q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await window.fetch('/api/search')
    // A pointer's own click, and Enter outside a field, begin nothing more.
    on('#save').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    on('#q').dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    await window.fetch('/api/search')
    expect(api().map(told)).toEqual([['key', 'button: Save'], ['key', 'field: Search stores'], ['key', 'field: Search stores']])
    expect(idOf(api()[2])).toBe(idOf(api()[1]))
    await vi.advanceTimersByTimeAsync(2000)
    expect((JSON.parse(reports()[0].body!) as { clicks: { by: string; label: string }[] }).clicks.map((c) => [c.by, c.label])).toEqual([['key', 'button: Save']])
  })

  test('typing in one field is one thing done, named by the field and never by what was typed', async () => {
    const { api } = page('<input id="q" aria-label="Search stores"><input id="f" aria-label="Filter Table"><p id="text">Words</p>')
    const type = (selector: string) => on(selector).dispatchEvent(new Event('input', { bubbles: true }))
    type('#q'); await window.fetch('/api/search?q=n')
    pass(400)
    type('#q'); await window.fetch('/api/search?q=no')
    type('#f'); await window.fetch('/api/table/Store')
    pass(2500)
    type('#f'); await window.fetch('/api/table/Store')
    type('#text')
    const [first, second, other, later] = api()
    expect(api().map(told)).toEqual([['typing', 'field: Search stores'], ['typing', 'field: Search stores'], ['typing', 'field: Filter Table'], ['typing', 'field: Filter Table']])
    expect(idOf(second)).toBe(idOf(first))
    expect(new Set([first, other, later].map(idOf)).size).toBe(3)
  })

  test('a preview fetched while resting on a link is the hover\'s, not the last click\'s; a click still at work keeps its calls', async () => {
    const { api } = page('<button id="save">Save</button><a id="store" href="/x">North store</a><a id="person" href="/y">Asha Example</a><p id="text">Words</p>')
    hover('#store')
    await window.fetch('/api/table/Store/N1')
    hover('#store')
    hover('#text')
    await window.fetch('/api/table/Store/N1:links')
    press('#save')
    pass(200)
    hover('#person')
    await window.fetch('/api/save_row', { method: 'POST' })
    pass(1200)
    hover('#person')
    await window.fetch('/api/table/Person/psn_made_up')
    hover('#store')
    await window.fetch('/api/table/Store/N1')
    expect(api().map(told)).toEqual([
      ['hover', 'link: North store'], ['hover', 'link: North store'], ['click', 'button: Save'], ['hover', 'link: Asha Example'], ['hover', 'link: North store']])
    expect(idOf(api()[1])).toBe(idOf(api()[0]))
  })

  test('a call nobody caused is the page\'s own, and going back begins an id', async () => {
    const { api } = page('<button id="save">Save</button>')
    press('#save')
    await window.fetch('/api/save_row', { method: 'POST' })
    pass(1500)
    // Still the click's: its last call ended a moment ago.
    await window.fetch('/api/table/Store')
    pass(2500)
    await window.fetch('/api/unread_count')
    pass(1000)
    await window.fetch('/api/unread_count')
    pass(5000)
    await window.fetch('/api/unread_count')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await window.fetch('/api/whoami')
    const [save, chained, poll, soon, later, back] = api()
    expect(api().map((call) => told(call)[0])).toEqual(['click', 'click', 'background', 'background', 'background', 'back'])
    expect(idOf(chained)).toBe(idOf(save))
    expect(idOf(soon)).toBe(idOf(poll))
    expect(new Set([save, poll, later, back].map(idOf)).size).toBe(4)
  })

  test('however its calls chain, a click stops causing them after half a minute', async () => {
    const { api } = page('<button id="save">Save</button>')
    press('#save')
    for (let i = 0; i < 32; i++) { await window.fetch('/api/table/Store'); pass(1000) }
    expect(told(api()[29])[0]).toBe('click')
    expect(told(api()[31])[0]).toBe('background')
  })

  test('installed as the page entries install it, it keeps its own time', async () => {
    vi.useRealTimers()
    const recorder = recording()
    window.fetch = recorder.fetch
    installRequestTrail(window, document)
    await window.fetch('/api/whoami')
    expect(told(recorder.api()[0])).toEqual(['page', ''])
  })

  test('controls inside a shadow root are named too, and installing twice wraps fetch once', async () => {
    const { api } = page('<div id="host"></div>')
    const root = on('#host').attachShadow({ mode: 'open' })
    root.innerHTML = '<button id="menu">Open Admin</button>'
    const wrapped = window.fetch
    installRequestTrail(window, document, { now })
    expect(window.fetch).toBe(wrapped)
    root.querySelector('#menu')!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }))
    await window.fetch('/api/open_admin', { method: 'POST' })
    expect(api().map(told)).toEqual([['click', 'button: Open Admin']])
  })
})
