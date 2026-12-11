// #1539 (from Forecasting's #1497): while a tester views as someone, the server refuses every change. An app's page
// still draws what that person may do; Shop Floor's LookOnly stops the first touch of a control that would change
// something, says the page is for viewing only, and offers Act as to a tester who may act. Every person is made up.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { LookOnly, RecordLink, Writes, actAs, forgetViewing, loadViewing, viewingOf } from '@featherbase/shop-floor'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetViewing() })

describe('what /api/view_as says', () => {
  test('viewing as someone only looks; acting as them does not', () => {
    expect(viewingOf({ may: true, mode: 'view', viewing: { person: 'P1' } })).toMatchObject({ lookOnly: true, mayAct: false })
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1', acting: true } })).toMatchObject({ lookOnly: false, mayAct: true })
  })
  test('a tester who holds an Act as role but views is offered Act as, and the person viewed is named', () => {
    expect(viewingOf({ may: true, mode: 'act', viewing: { person: 'P1', name: 'Selvi' } })).toEqual({ lookOnly: true, mayAct: true, person: 'P1', name: 'Selvi' })
  })
  test('not viewing at all, or someone who may not view as anyone: never look-only', () => {
    expect(viewingOf({ may: true, mode: 'act', viewing: null }).lookOnly).toBe(false)
    expect(viewingOf({ may: false }).lookOnly).toBe(false)
    expect(viewingOf(null).lookOnly).toBe(false)
  })
  test('is asked once, and a failed answer counts as not viewing (the server still refuses)', async () => {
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

describe('acting as the person viewed', () => {
  const reload = vi.fn()
  beforeEach(() => { reload.mockReset(); vi.stubGlobal('location', { reload }) })
  test('Act as switches the same View as to acting, and the page reloads', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetch)
    await actAs('P1')
    expect(fetch.mock.calls[0]).toEqual(['/api/view_as/start', expect.objectContaining({ method: 'POST', body: JSON.stringify({ person: 'P1', switch: true }) })])
    expect(reload).toHaveBeenCalled()
  })
  test('a refusal is said, and the page stays', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Not allowed' } }), { status: 403 })))
    await expect(actAs('P1')).rejects.toThrow('Not allowed')
    expect(reload).not.toHaveBeenCalled()
  })
  test('a refusal that says nothing readable still gets words', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Bad Gateway', { status: 502 })))
    await expect(actAs('P1')).rejects.toThrow('Could not act as them. Try again.')
    expect(reload).not.toHaveBeenCalled()
  })
})

/** A made-up page: one part that changes something, a record's link inside it, and a button that changes nothing. */
function Page({ onSave = () => {}, onRefresh = () => {} }: { onSave?: () => void; onRefresh?: () => void }) {
  return (
    <main>
      <button type="button" onClick={onRefresh}>Refresh</button>
      <Writes>
        <button type="button" onClick={onSave}><span>Save</span></button>
        <textarea aria-label="Comment" />
        <RecordLink table="Employee" rowId="E1" name="Selvi" />
        <p>Plain words</p>
      </Writes>
    </main>
  )
}
const VIEWING = { lookOnly: true, mayAct: false, person: 'P1', name: 'Selvi' }

describe('the guard on a page', () => {
  test('not viewing: nothing is drawn and every control works', () => {
    const onSave = vi.fn()
    render(<><LookOnly viewing={{ lookOnly: false, mayAct: false }} /><Page onSave={onSave} /></>)
    expect(screen.queryByTestId('look-only-line')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Save'))
    expect(onSave).toHaveBeenCalled()
  })

  test('viewing: a line says so, and a control in a write part explains instead of working', () => {
    const onSave = vi.fn()
    render(<><LookOnly viewing={VIEWING} /><Page onSave={onSave} /></>)
    expect(screen.getByTestId('look-only-line')).toHaveTextContent('Viewing only.')
    fireEvent.click(screen.getByText('Save')) // the words inside the button
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent("You're viewing as Selvi, for viewing only")
    expect(screen.getByRole('dialog')).toHaveTextContent('Exit View as on the bar')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('viewing: a field in a write part takes no typing', () => {
    render(<><LookOnly viewing={VIEWING} /><Page /></>)
    const field = screen.getByLabelText('Comment')
    expect(fireEvent.keyDown(field, { key: 'a' })).toBe(false) // stopped
    expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(true) // moving on is not typing
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('viewing: a field in a write part cannot be pressed, tabbed into or pasted into', async () => {
    render(<><LookOnly viewing={VIEWING} /><Page /></>)
    const field = screen.getByLabelText('Comment')
    expect(fireEvent.mouseDown(field)).toBe(false) // the press never lands, so the field takes no focus
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    const blur = vi.spyOn(field, 'blur')
    field.focus() // focus that arrives another way, as Tab brings it
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await waitFor(() => expect(blur).toHaveBeenCalled()) // moved off once it has landed
    expect(field).not.toHaveFocus()
    expect(fireEvent(field, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: 'pasted' }))).toBe(false)
  })

  test('the window closes on Escape and on a press outside it', () => {
    render(<><LookOnly viewing={VIEWING} /><Page /></>)
    fireEvent.click(screen.getByText('Save'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Save'))
    fireEvent.mouseDown(screen.getByRole('dialog')) // a press inside the window keeps it
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByTestId('look-only-window'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test("viewing: a record's link, plain words and controls outside a write part are left alone", () => {
    const onRefresh = vi.fn()
    render(<><LookOnly viewing={VIEWING} /><Page onRefresh={onRefresh} /></>)
    fireEvent.click(screen.getByText('Refresh'))
    expect(onRefresh).toHaveBeenCalled()
    expect(fireEvent.click(screen.getByRole('link', { name: 'Selvi' }))).toBe(true)
    fireEvent.click(screen.getByText('Plain words'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('a tester who may act is offered Act as the same person', async () => {
    const act = vi.fn(async () => {})
    render(<><LookOnly viewing={{ ...VIEWING, mayAct: true }} act={act} /><Page /></>)
    fireEvent.click(screen.getByTestId('look-only-act-as'))
    fireEvent.click(screen.getByRole('button', { name: 'Act as Selvi' }))
    await waitFor(() => expect(act).toHaveBeenCalledWith('P1'))
  })

  test('a refused Act as is said in the window, which stays open', async () => {
    const act = vi.fn(async () => { throw new Error('Not allowed') })
    render(<><LookOnly viewing={{ ...VIEWING, mayAct: true }} act={act} /><Page /></>)
    fireEvent.click(screen.getByTestId('look-only-act-as'))
    fireEvent.click(screen.getByRole('button', { name: 'Act as Selvi' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('with nothing passed, the page asks /api/view_as itself', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ may: true, mode: 'view', viewing: { person: 'P1', name: 'Selvi' } }))))
    render(<><LookOnly /><Page /></>)
    expect(await screen.findByTestId('look-only-line')).toBeInTheDocument()
  })
})
