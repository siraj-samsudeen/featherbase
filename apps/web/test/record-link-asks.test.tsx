// #1542 (from Forecasting's #1499): whether the viewer may open a record is the platform's to answer. A RecordLink
// drawn with canOpen="ask" asks the platform's list of the Tables the person may read, once per page, and is plain
// text until the answer says yes. No Table's description is asked, so someone who may not read a Table leaves no
// refusal in the Request Log. Every person and store is made up.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { RecordLink, canOpenTable, forgetOpens } from '@featherbase/shop-floor'

function serve(tables: string[] | 'down') {
  const asked: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    if (tables === 'down') throw new TypeError('offline')
    return new Response(JSON.stringify({ tables }), { status: 200 })
  }))
  return asked
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetOpens() })

describe('which Tables the viewer may open', () => {
  test('store staff, who may not read Employee: no, and no Table description is asked', async () => {
    const asked = serve(['tasker.task', 'Site'])
    expect(await Promise.all(['Employee', 'Site', 'tasker.task'].map(canOpenTable))).toEqual([false, true, true])
    expect(asked).toEqual(['/api/navigable_tables'])
  })
  test('one question per page, however many records it shows', async () => {
    const asked = serve(['Site'])
    await Promise.all(Array.from({ length: 30 }, (_, i) => canOpenTable(i % 2 ? 'Employee' : 'Site')))
    expect(asked).toHaveLength(1)
  })
  test('an answer that failed counts as no, and is asked again next time', async () => {
    const asked = serve('down')
    expect(await canOpenTable('Employee')).toBe(false)
    serve(['Employee'])
    expect(await canOpenTable('Employee')).toBe(true)
    expect(asked).toHaveLength(1)
  })
})

describe('a RecordLink that asks', () => {
  test('is a link once the platform says the viewer may open its Table; plain text until then', async () => {
    serve(['Site'])
    render(<RecordLink table="Site" rowId="LKS" name="Lakeside" canOpen="ask" />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Lakeside' })).toHaveAttribute('data-record-link', 'link')
  })
  test('stays plain text, the same words, where the viewer may not open it', async () => {
    const asked = serve(['Site'])
    render(<><RecordLink table="Employee" rowId="E1" name="Selvi" canOpen="ask" /><RecordLink table="Site" rowId="LKS" name="Lakeside" canOpen="ask" /></>)
    await screen.findByRole('link', { name: 'Lakeside' })
    expect(screen.getByText('Selvi').closest('[data-record-link]')).toHaveAttribute('data-record-link', 'text')
    expect(asked).toHaveLength(1)
  })
  test('asks nothing unless told to: the caller who knows the answer says it', () => {
    const asked = serve([])
    render(<><RecordLink table="Site" rowId="LKS" name="Lakeside" /><RecordLink table="Employee" rowId="E1" name="Selvi" canOpen={false} /></>)
    expect(screen.getByRole('link', { name: 'Lakeside' })).toBeInTheDocument()
    expect(asked).toHaveLength(0)
  })
})
