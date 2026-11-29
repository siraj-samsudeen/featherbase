// #1468: every `/api` call the page makes says what it started from. A scripted fetch stands in for the server.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { PAGE_HEADER, STARTED_FROM_HEADER } from 'shared'
import { installRequestTrail, trailRequests } from '../src/lib/request-trail'

const OK = () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })

/** A fetch that records the headers each call arrived with. */
function recording() {
  const calls: { url: string; headers: Headers }[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request && !init ? input : new Request(new URL(input instanceof Request ? input.url : String(input), window.location.href), init)
    calls.push({ url: request.url, headers: request.headers })
    return OK()
  }) as unknown as typeof globalThis.fetch
  return { fetch, calls }
}

const original = window.fetch
afterEach(() => {
  window.fetch = original
  delete (window as unknown as Record<symbol, boolean>)[Symbol.for('featherbase.request-trail')]
})

describe('trailRequests', () => {
  test('an /api call carries the id and the page, beside its own headers', async () => {
    const { fetch, calls } = recording()
    const trailed = trailRequests(fetch, () => 'click-1', () => '/forecasting/plan')
    await trailed('/api/save_row', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer made-up' }, body: '{}' })
    expect(calls[0].headers.get(STARTED_FROM_HEADER)).toBe('click-1')
    expect(calls[0].headers.get(PAGE_HEADER)).toBe('/forecasting/plan')
    expect(calls[0].headers.get('authorization')).toBe('Bearer made-up')
    expect(calls[0].headers.get('content-type')).toBe('application/json')
  })

  test('a call given as a Request keeps its headers and gains the two', async () => {
    const { fetch, calls } = recording()
    await trailRequests(fetch, () => 'click-2')(new Request(new URL('/api/whoami', window.location.href), { headers: { 'X-Featherbase-App-Version': 'tasker@1.0.0' } }))
    expect(calls[0].headers.get('X-Featherbase-App-Version')).toBe('tasker@1.0.0')
    expect(calls[0].headers.get(STARTED_FROM_HEADER)).toBe('click-2')
    expect(calls[0].headers.get(PAGE_HEADER)).toBe(window.location.pathname)
  })

  test('a call to another site, or to anything but /api, is passed on untouched', async () => {
    const { fetch, calls } = recording()
    const trailed = trailRequests(fetch, () => 'click-3')
    await trailed('https://elsewhere.example/api/thing')
    await trailed('/featherbase/bar.js')
    expect(calls.map((call) => call.headers.get(STARTED_FROM_HEADER))).toEqual([null, null])
  })
})

describe('installRequestTrail', () => {
  const startedFrom = (calls: { headers: Headers }[]) => calls.map((call) => call.headers.get(STARTED_FROM_HEADER))

  test('calls after one click share an id, and the next click begins another', async () => {
    const { fetch, calls } = recording()
    window.fetch = fetch
    installRequestTrail(window, document)
    await window.fetch('/api/whoami')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await window.fetch('/api/app_reads/forecasting/plan', { method: 'POST' })
    await window.fetch('/api/save_row', { method: 'POST' })
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await window.fetch('/api/whoami')
    const [opening, read, save, next] = startedFrom(calls)
    expect(opening).toMatch(/^[0-9a-f]{16}$/)
    expect(read).toBe(save)
    expect(new Set([opening, read, next]).size).toBe(3)
  })

  test('Enter, a submitted form and going back each begin an id; typing does not', async () => {
    const { fetch, calls } = recording()
    window.fetch = fetch
    installRequestTrail(window, document)
    const ask = () => window.fetch('/api/whoami')
    await ask()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    await ask()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await ask()
    document.body.dispatchEvent(new Event('submit', { bubbles: true }))
    await ask()
    window.dispatchEvent(new PopStateEvent('popstate'))
    await ask()
    const ids = startedFrom(calls)
    expect(ids[1]).toBe(ids[0])
    expect(new Set(ids).size).toBe(4)
  })

  test('installing twice wraps fetch once', async () => {
    const { fetch, calls } = recording()
    window.fetch = fetch
    installRequestTrail(window, document)
    const wrapped = window.fetch
    installRequestTrail(window, document)
    expect(window.fetch).toBe(wrapped)
    await window.fetch('/api/whoami')
    expect(calls).toHaveLength(1)
  })
})
