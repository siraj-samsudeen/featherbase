// #1499: whether a person's name, a store or a reason is a link, decided without asking a Table's description, so
// store staff's pages leave no Employee:meta refusal in the Request Log.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canOpenTable, forgetOpens } from './opens'

function serve(tables: string[] | 'down') {
  const asked: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    if (tables === 'down') throw new TypeError('offline')
    return new Response(JSON.stringify({ tables }), { status: 200 })
  }))
  return asked
}
afterEach(() => { vi.unstubAllGlobals(); forgetOpens() })

describe('which records open (#1499)', () => {
  it('store staff, who may not read Employee: names stay plain text, and no Table description is asked', async () => {
    const asked = serve(['forecasting.change_reason', 'Site'])
    expect(await Promise.all(['Employee', 'Site', 'forecasting.change_reason'].map(canOpenTable))).toEqual([false, true, true])
    expect(asked).toEqual(['/api/navigable_tables'])
    expect(asked.some(url => url.includes(':meta') || url.includes('Employee'))).toBe(false)
  })
  it('someone who may read Employee: names are links', async () => {
    serve(['Employee', 'Site'])
    expect(await canOpenTable('Employee')).toBe(true)
  })
  it('one question per page, however many names it shows', async () => {
    const asked = serve(['Site'])
    await Promise.all(Array.from({ length: 30 }, (_, i) => canOpenTable(i % 2 ? 'Employee' : 'Site')))
    expect(asked).toHaveLength(1)
  })
  it('an answer that failed counts as no, and is asked again next time', async () => {
    const asked = serve('down')
    expect(await canOpenTable('Employee')).toBe(false)
    serve(['Employee'])
    expect(await canOpenTable('Employee')).toBe(true)
    expect(asked).toHaveLength(1)
  })
})
