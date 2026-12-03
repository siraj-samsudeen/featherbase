import { describe, expect, it } from 'vitest'
import { formFrom, type Answer } from './review'

const saved = (a: Partial<Answer>): Answer => ({ status: 'change_proposed', value: 820000, reasons: ['new_stock'], note: 'test #1495', ...a })

describe('reopening a saved change fills the form (#1495)', () => {
  it('a ₹ month change made before the kinds existed opens as Month ₹ in lakh', () => {
    expect(formFrom(saved({}))).toEqual({ mode: 'month_value', value: '8.20', from: '', to: '', dayBy: 'percent', reasons: ['new_stock'], note: 'test #1495' })
  })

  it('a month set in ₹ opens as Month ₹ in lakh', () => {
    expect(formFrom(saved({ change: { scope: 'month', method: 'set_value', value: 8174000 } }))).toMatchObject({ mode: 'month_value', value: '81.74' })
  })

  it('a month moved by ± % opens as Month ± % with its percent', () => {
    expect(formFrom(saved({ change: { scope: 'month', method: 'percent', percent: -10 } }))).toMatchObject({ mode: 'month_percent', value: '-10' })
  })

  it('some days moved by ± % open with their first and last day', () => {
    expect(formFrom(saved({ change: { scope: 'day', method: 'percent', percent: 20, days: ['2026-12-24', '2026-12-25', '2026-12-26'], batch: 'x' } })))
      .toMatchObject({ mode: 'days', from: '2026-12-24', to: '2026-12-26', dayBy: 'percent', value: '20' })
  })

  it('one day set in ₹ opens with that day as both ends and its rupees', () => {
    expect(formFrom(saved({ change: { scope: 'day', method: 'set_value', value: 45000, days: ['2026-12-05'] } })))
      .toMatchObject({ mode: 'days', from: '2026-12-05', to: '2026-12-05', dayBy: 'set_value', value: '45000' })
  })

  it('keeps the reasons and the explanation', () => {
    expect(formFrom(saved({ reasons: ['price', 'festival'], note: 'Pongal stock' }))).toMatchObject({ reasons: ['price', 'festival'], note: 'Pongal stock' })
  })

  // a change sent with a ticked reason and no comment comes back from the server with no explanation (null); Change
  // on it blanked the whole page (TypeError on note.trim), found on 03-Dec-2026 while checking #1511
  it('a change sent with no comment opens with an empty comment', () => {
    expect(formFrom(saved({ note: null as unknown as string })).note).toBe('')
  })
})
