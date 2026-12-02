// #1497: whether a Forecasting page only looks, from the same /api/view_as the bar reads, and how the signed-in person
// is marked for it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetViewing, loadViewing, viewingOf } from './viewing'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); forgetViewing() })

describe('what /api/view_as says (#1497)', () => {
  it('viewing as someone only looks; acting as them does not', () => {
    expect(viewingOf({ may: true, mode: 'view', viewing: { person: 'P1' } })).toEqual({ lookOnly: true, mayAct: false })
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1', acting: true } })).toEqual({ lookOnly: false, mayAct: true })
  })
  it('a tester who holds an Act as role but views is offered Act as', () => {
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1' } })).toEqual({ lookOnly: true, mayAct: true })
  })
  it('not viewing at all, or someone who may not view as anyone: unchanged', () => {
    expect(viewingOf({ may: true, mode: 'act', viewing: null }).lookOnly).toBe(false)
    expect(viewingOf({ may: false }).lookOnly).toBe(false)
    expect(viewingOf(null).lookOnly).toBe(false)
  })
  it('is asked once, and a failed answer counts as not viewing (the server still refuses)', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ may: true, mode: 'view', viewing: { person: 'P1' } })))
    vi.stubGlobal('fetch', fetch)
    await Promise.all([loadViewing(), loadViewing()])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]).toEqual(['/api/view_as', { credentials: 'same-origin' }])
    forgetViewing()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect(await loadViewing()).toEqual({ lookOnly: false, mayAct: false })
  })
})

describe('the signed-in person, as the pages read them (#1497)', () => {
  const serve = (viewAs: unknown) => vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
    url === '/api/view_as' ? viewAs : { result: { admin: false, person: { employees: ['E1'], jobs: [] } } }))))
  it('while View as only looks, they are marked look-only', async () => {
    serve({ may: true, mode: 'view', viewing: { person: 'P1' } })
    const { loadMe } = await import('./useMe')
    expect((await loadMe())?.lookOnly).toBe(true)
  })
  it('acting, they are not', async () => {
    serve({ may: true, mode: 'act', viewing: { person: 'P1', acting: true } })
    const { loadMe } = await import('./useMe')
    expect((await loadMe())?.lookOnly).toBeUndefined()
  })
})
