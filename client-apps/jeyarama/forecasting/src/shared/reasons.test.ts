// The change reasons come from the database's list, forecasting.change_reason: the same list Save is checked against.
import { describe, expect, it } from 'vitest'
import { labelOf, offeredFor, reasonsFrom, type ReasonRow } from './reasons'

const row = (row_id: string, label: string, applies_to: ReasonRow['applies_to'], sort_order: number | null, retired_at: string | null = null): ReasonRow =>
  ({ row_id, label, applies_to, sort_order, retired_at })

describe('the change reasons', () => {
  it("are the Table's rows in their order; each is known by its row id, the value a change's reason links to", () => {
    const reasons = reasonsFrom([row('other', 'Other (explain)', 'both', 11), row('stock_short', 'Stock out or short', 'both', 1), row('store_hours', 'Store shut or short hours', 'day', 8)])
    expect(reasons).toEqual([
      { code: 'stock_short', label: 'Stock out or short' },
      { code: 'store_hours', label: 'Store shut or short hours', only: 'day' },
      { code: 'other', label: 'Other (explain)' },
    ])
  })

  it('offers a month-only reason for a month change and a day-only one for a day change; "both" for either', () => {
    const reasons = reasonsFrom([row('a', 'A', 'both', 1), row('m', 'M', 'month', 2), row('d', 'D', 'day', 3)])
    expect(offeredFor(reasons, 'month').map(r => r.code)).toEqual(['a', 'm'])
    expect(offeredFor(reasons, 'day').map(r => r.code)).toEqual(['a', 'd'])
  })

  it('puts a reason with no order last', () => {
    expect(reasonsFrom([row('late', 'Late', 'both', null), row('first', 'First', 'both', 1)]).map(r => r.code)).toEqual(['first', 'late'])
  })

  // #1484: an administrator retires a reason nobody should give any more; the changes that gave it still name it.
  it('never offers a retired reason, and still names the changes that gave it by its label', () => {
    const reasons = reasonsFrom([row('stock_arriving', 'Package arriving', 'both', 1, '2026-12-02T10:00:00Z'), row('price_changed', 'Price changed', 'both', 2)])
    expect(offeredFor(reasons, 'month').map(r => r.code)).toEqual(['price_changed'])
    expect(offeredFor(reasons, 'day').map(r => r.code)).toEqual(['price_changed'])
    expect(labelOf(reasons, 'stock_arriving')).toBe('Package arriving')
  })

  it("names a reason by its label, or by its code when the list doesn't have it", () => {
    const reasons = reasonsFrom([row('stock_short', 'Stock out or short', 'both', 1)])
    expect(labelOf(reasons, 'stock_short')).toBe('Stock out or short')
    expect(labelOf(reasons, 'gone')).toBe('gone')
  })
})
