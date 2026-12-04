// #1500: one list of reasons, forecasting.reason, for a forecast change and for explaining a day.
import { describe, expect, it } from 'vitest'
import { labelOf, proposedReasonRow, resolve, offeredFor, readyToPromote, reasonsFrom, suggestionsFor, usesFrom, type ReasonRow } from './reasons'

const row = (row_id: string, label: string, direction: string | null, more: Partial<ReasonRow> = {}): ReasonRow =>
  ({ row_id, label, direction, used_in: 'both', status: 'official', sort_order: null, ...more })

const LIST = reasonsFrom([
  row('new_stock_arriving', 'New stock arriving', 'more', { sort_order: 1 }),
  row('stock_out_or_short', 'Stock out or short', 'fewer', { sort_order: 2 }),
  row('festival_or_event', 'Festival or event', 'both', { sort_order: 5 }),
  row('sales_data_incomplete', 'Sales data incomplete', 'fewer', { sort_order: 10, used_in: 'explaining_a_day' }),
  row('old_reason', 'Old reason', 'both', { sort_order: 11, retired_at: '2026-12-02T10:00:00Z' }),
  row('water_logging', 'Water logging near store', null, { status: 'proposed' }),
  row('water_supply_cut', 'Water supply cut', null, { status: 'proposed' }),
  row('water_merged', 'Water logged road', null, { status: 'proposed', merged_into: 'water_logging' }),
])
const codes = (rs: { code: string }[]) => rs.map(r => r.code)

describe('the reasons offered as tiles', () => {
  it('for a number up: official reasons for more sales or both, used in a change', () => {
    expect(codes(offeredFor(LIST, 'more'))).toEqual(['new_stock_arriving', 'festival_or_event'])
  })
  it('for a number down: official reasons for fewer sales or both; never one used only in explaining a day', () => {
    expect(codes(offeredFor(LIST, 'fewer'))).toEqual(['stock_out_or_short', 'festival_or_event'])
  })
  it('explaining a day below the forecast adds the reasons used only there', () => {
    expect(codes(offeredFor(LIST, 'fewer', { explaining: true }))).toEqual(['stock_out_or_short', 'festival_or_event', 'sales_data_incomplete'])
  })
  it('offers an official reason whose direction and used-in are not filled in yet both ways, in changes and days', () => {
    const carried = reasonsFrom([row('stock_out_or_short', 'Stock out or short', null, { used_in: null })])
    expect(codes(offeredFor(carried, 'more'))).toEqual(['stock_out_or_short'])
    expect(codes(offeredFor(carried, 'fewer', { explaining: true }))).toEqual(['stock_out_or_short'])
  })
  it('never offers a retired or a proposed reason as a tile', () => {
    const offered = [...offeredFor(LIST, 'more', { explaining: true }), ...offeredFor(LIST, 'fewer', { explaining: true })]
    expect(codes(offered)).not.toContain('old_reason')
    expect(offered.every(r => r.status === 'official')).toBe(true)
  })
  it('follows a merge to the reason kept, and stops on a loop', () => {
    expect(resolve(LIST, 'water_merged')).toBe('water_logging')
    expect(resolve(reasonsFrom([row('a', 'A', null, { merged_into: 'b' }), row('b', 'B', null, { merged_into: 'a' })]), 'a')).toBe('a')
  })
  it('names a retired reason by its label still, and an unknown one by its code', () => {
    expect(labelOf(LIST, 'old_reason')).toBe('Old reason')
    expect(labelOf(LIST, 'gone')).toBe('gone')
  })
})

describe('the comment suggests what others wrote', () => {
  it('from 3 letters on: open proposed reasons containing them, most used first', () => {
    expect(suggestionsFor(LIST, 'wa')).toEqual([])
    const uses = new Map([['water_supply_cut', 3], ['water_logging', 14]])
    expect(codes(suggestionsFor(LIST, 'Water', uses))).toEqual(['water_logging', 'water_supply_cut'])
  })
  it('never suggests an official, a retired or a merged reason', () => {
    expect(codes(suggestionsFor(LIST, 'stock'))).toEqual([])
    expect(codes(suggestionsFor(LIST, 'logged'))).toEqual([])
  })
})

describe('what a person writes, with no reason ticked', () => {
  it("is a proposed reason, its status sent with it (the platform checks required columns before the app's rule)", () => {
    expect(proposedReasonRow('  Parking   closed for metro work ')).toEqual({ label: 'Parking closed for metro work', status: 'proposed' })
  })
})

describe('how often a reason was given', () => {
  it('counts the link rows, the people who saved them, and the first day', () => {
    const uses = usesFrom([
      { reason_code: 'w', created_by: 'a', created_at: '2026-11-20T05:00:00Z' },
      { reason_code: 'w', created_by: 'b', created_at: '2026-11-18T05:00:00Z' },
      { reason_code: 'w', created_by: 'a', created_at: '2026-11-21T05:00:00Z' },
    ])
    expect(uses.get('w')).toEqual({ code: 'w', uses: 3, people: 2, firstUse: '2026-11-18T05:00:00Z' })
  })
  it("a merged reason's uses count as the reason kept, and it reads as that reason (#1500: Merge points, never rewrites)", () => {
    const uses = usesFrom([{ reason_code: 'water_merged', created_by: 'c', created_at: '2026-11-19T05:00:00Z' }, { reason_code: 'water_logging', created_by: 'a', created_at: '2026-11-20T05:00:00Z' }], LIST)
    expect(uses.get('water_logging')).toMatchObject({ uses: 2, people: 2 })
    expect(uses.has('water_merged')).toBe(false)
    expect(labelOf(LIST, 'water_merged')).toBe('Water logging near store')
  })
  it('a proposed reason is ready to promote at 10 uses by 3 or more people', () => {
    expect(readyToPromote({ code: 'w', uses: 10, people: 3, firstUse: null })).toBe(true)
    expect(readyToPromote({ code: 'w', uses: 14, people: 2, firstUse: null })).toBe(false)
    expect(readyToPromote({ code: 'w', uses: 9, people: 6, firstUse: null })).toBe(false)
    expect(readyToPromote(undefined)).toBe(false)
  })
})
