// #1497: whether a Forecasting page only looks, from the same /api/view_as the bar reads, and how the signed-in person
// is marked for it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { actAs, forgetViewing, isWriteControl, isWriteField, loadViewing, viewingOf } from './viewing'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); forgetViewing() })

describe('what /api/view_as says (#1497)', () => {
  it('viewing as someone only looks; acting as them does not', () => {
    expect(viewingOf({ may: true, mode: 'view', viewing: { person: 'P1' } })).toMatchObject({ lookOnly: true, mayAct: false })
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1', acting: true } })).toMatchObject({ lookOnly: false, mayAct: true })
  })
  it('a tester who holds an Act as role but views is offered Act as', () => {
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1' } })).toMatchObject({ lookOnly: true, mayAct: true })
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

describe('who is viewed, and acting as them (#1497)', () => {
  it('names the person viewed, so the window can offer to act as them', () => {
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1', name: 'Selvi' } })).toEqual({ lookOnly: true, mayAct: true, person: 'P1', name: 'Selvi' })
  })
  it('Act as switches the same View as to acting, and the page reloads', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    const reload = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('window', { location: { reload }, localStorage: { setItem: vi.fn() } })
    await actAs('P1')
    expect(fetch.mock.calls[0]).toEqual(['/api/view_as/start', expect.objectContaining({ method: 'POST', body: JSON.stringify({ person: 'P1', switch: true }) })])
    expect(reload).toHaveBeenCalled()
  })
  it('a refusal is said, and the page stays', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Not allowed' } }), { status: 403 })))
    const reload = vi.fn()
    vi.stubGlobal('window', { location: { reload }, localStorage: { setItem: vi.fn() } })
    await expect(actAs('P1')).rejects.toThrow('Not allowed')
    expect(reload).not.toHaveBeenCalled()
  })
})

/** A made-up page part: an element with its own tag, attributes and parent, enough for closest() and contains(). */
function el(tag: string, attrs: Record<string, string> = {}, parent: El | null = null): El {
  const self: El = {
    parent, tag, attrs,
    matches: (selector: string) => selector.split(',').map(x => x.trim()).some(one => {
      const m = /^([a-z]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/.exec(one)
      if (!m) return false
      const [, t, a, v] = m
      return (!t || t === self.tag) && (!a || (a in self.attrs && (v === undefined || self.attrs[a] === v)))
    }),
    closest: (selector: string) => { for (let n: El | null = self; n; n = n.parent) if (n.matches(selector)) return n; return null },
    contains: (other: El) => { for (let n: El | null = other; n; n = n.parent) if (n === self) return true; return false },
  }
  return self
}
interface El { parent: El | null; tag: string; attrs: Record<string, string>; matches(s: string): boolean; closest(s: string): El | null; contains(o: El): boolean }
const asElement = (e: El) => e as unknown as Element

describe('what counts as starting a change while viewing (#1497)', () => {
  const page = el('main')
  const part = el('div', { 'data-fc-write': '' }, page)
  it('a button or a field in a write part does; a click on its label inside the button too', () => {
    const button = el('button', {}, part)
    expect(isWriteControl(asElement(button))).toBe(true)
    expect(isWriteControl(asElement(el('span', {}, button)))).toBe(true)
    expect(isWriteField(asElement(el('textarea', {}, part)))).toBe(true)
  })
  it('a link marked as a write part does (Assign section)', () => {
    expect(isWriteControl(asElement(el('a', { href: '/x', 'data-fc-write': '' }, page)))).toBe(true)
  })
  it('a record\'s link, plain words, and anything outside a write part do not', () => {
    expect(isWriteControl(asElement(el('a', { href: '/x', 'data-record-link': 'link' }, part)))).toBe(false)
    expect(isWriteControl(asElement(el('p', {}, part)))).toBe(false)
    expect(isWriteControl(asElement(el('button', {}, page)))).toBe(false)
    expect(isWriteField(asElement(el('input', {}, page)))).toBe(false)
  })
  it('a button is not a field: focusing it asks nothing, only clicking it', () => {
    expect(isWriteField(asElement(el('button', {}, part)))).toBe(false)
  })
})
