import { describe, expect, it } from 'vitest'
import fixture from '../../fixtures/team-leader-december.json'
import { linesFrom, monthOfRun, type CopiedRows } from './model'
import { GAP_POINTS, NO_BAND, bandsOf, coverOf, gapOf, gapTone, isPriceBand, sells, daysLeft, isShort, notSelling, shortBands, stockAsOf, type Band, type BandRows, type StockBandRow } from './bands'

const lines = linesFrom({ lines: fixture.forecast_line_month, sales: fixture.sales_reference, plans: fixture.annual_plan_line, others: fixture.other_model_day,
  bands: { mix: fixture.price_band_mix, stock: fixture.stock_band, items: fixture.price_band_top_item } } as unknown as CopiedRows, '9001')
const december = monthOfRun('2026-12-01')
const band = (over: Partial<Band>): Band => ({ name: '₹500–600', order: 1, fc: 0, fq: 0, share: 0, stock: 0, q28: 0, v28: 0, shareSales: null, shareStock: null, sold: 0, n50: null, n70: null, items: [], ...over })

describe('By Price Band (#1419, 28-Nov-2026)', () => {
  it("splits each subcategory's forecast by its bands' share of the last 28 days, cheapest band first", () => {
    for (const l of lines) {
      const sold = l.bands!.filter(b => b.share > 0)
      expect(Math.abs(sold.reduce((t, b) => t + b.fc, 0) - l.fc)).toBeLessThanOrEqual(sold.length)
      expect(l.bands!.map(b => b.order)).toEqual([...l.bands!.map(b => b.order)].sort((a, b) => a - b))
    }
  })

  it('splits pieces by the piece share and value by the value share', () => {
    const rows: BandRows = {
      mix: [{ store_code: 'S', subcategory_code: 'X', price_band: 'cheap', price_band_order: 1, sales_value_before_tax: 100, sales_qty: 30, items_sold: 3, value_share: 0.25, qty_share: 0.6, items_to_50_pct: 1, items_to_70_pct: 2 }],
      stock: [], items: [],
    }
    expect(bandsOf(rows, 'S', 'X', 1000, 50)[0]).toMatchObject({ fc: 250, fq: 30 })
  })

  it('lists a band that holds stock but sold nothing, with no forecast, as not selling', () => {
    const offer = lines.flatMap(l => l.bands!).filter(b => b.name === 'Offer')
    expect(offer.length).toBeGreaterThan(0)
    for (const b of offer) { expect(b.fq).toBe(0); expect(notSelling(b)).toBe(true); expect(coverOf(b, 31)).toBeNull() }
  })

  it('reads a row as a price band by its order: the approved bands and Offer (90) are, 97 and up are not', () => {
    expect([isPriceBand('₹301–400', 4), isPriceBand('Offer', 90)]).toEqual([true, true])
    expect([isPriceBand('No price bands approved', 97), isPriceBand('No price', 98), isPriceBand(NO_BAND, 99)]).toEqual([false, false, false])
    // a row with no order is judged by its name
    expect([isPriceBand('₹301–400', null), isPriceBand('No price', null), isPriceBand('No price bands approved', ''), isPriceBand(NO_BAND, undefined)])
      .toEqual([true, false, false, false])
  })

  it('puts Offer after the approved bands and the rows that are not bands last', () => {
    const stock = (price_band: string, price_band_order: number | null) => ({ store_code: 'S', subcategory_code: 'X', price_band, price_band_order, stock_qty: 1, items_in_stock: 1, stock_as_of: '2026-11-27' })
    const bands = bandsOf({ mix: [], stock: [stock(NO_BAND, 99), stock('Offer', 90), stock('₹401–500', 5), stock('No price', null), stock('Up to ₹300', 1)], items: [] }, 'S', 'X', 0, 0)
    expect(bands.map(b => b.name)).toEqual(['Up to ₹300', '₹401–500', 'Offer', NO_BAND, 'No price'])
  })

  it('counts the days from the stock count to the end of the month: 27-Nov to 31-Dec is 34', () => {
    expect(daysLeft('2026-11-27', december)).toBe(34)
    expect(stockAsOf(fixture.stock_band as unknown as StockBandRow[])).toBe('2026-11-27')
  })

  it("calls a band short when its stock lasts fewer days, at the month's forecast pace, than the month has left", () => {
    // 62 pieces forecast for 31 days is 2 a day: 60 in stock lasts 30 days
    expect(coverOf(band({ fq: 62, stock: 60 }), 31)).toBe(30)
    expect(isShort(band({ fq: 62, stock: 60 }), 31, 34)).toBe(true)
    expect(isShort(band({ fq: 62, stock: 70 }), 31, 34)).toBe(false)
  })

  it('lists the short bands biggest shortfall first, never a row that is not a band', () => {
    const l = (name: string, bands: Band[]) => ({ name, bands })
    const short = shortBands([l('A', [band({ name: 'a', fq: 100, stock: 20 }), band({ name: NO_BAND, order: 99, fq: 500, stock: 0 }), band({ name: 'No price', order: 98, fq: 400, stock: 0 })]),
      l('B', [band({ name: 'b', fq: 300, stock: 50 })])], 31, 34)
    expect(short.map(s => `${s.line.name} · ${s.band.name}`)).toEqual(['B · b', 'A · a'])
  })

  it("gives a band's top items in rank order", () => {
    const top = lines[0].bands![1].items
    expect(top).toHaveLength(5)
    expect(top.map(i => i.value)).toEqual([...top.map(i => i.value)].sort((a, b) => b - a))
  })

  it('gives shares of sales and of stock in pieces, over the bands that sell only (Offer is one)', () => {
    const order: Record<string, number> = { cheap: 1, dear: 2, Offer: 90, 'No price bands approved': 97, 'No price': 98, [NO_BAND]: 99 }
    const row = (price_band: string, sales_qty: number) => ({ store_code: 'S', subcategory_code: 'X', price_band, price_band_order: order[price_band], sales_value_before_tax: sales_qty * 10, sales_qty,
      items_sold: 1, value_share: 0, qty_share: 0, items_to_50_pct: 1, items_to_70_pct: 1 })
    const stock = (price_band: string, stock_qty: number) => ({ store_code: 'S', subcategory_code: 'X', price_band, price_band_order: order[price_band], stock_qty, items_in_stock: 1, stock_as_of: '2026-11-27' })
    const bands = bandsOf({ mix: [row('cheap', 30), row('dear', 50), row('Offer', 20), row(NO_BAND, 50), row('No price', 40), row('No price bands approved', 10)],
      stock: [stock('cheap', 10), stock('dear', 70), stock('Offer', 20), stock('No price', 400), stock(NO_BAND, 5)], items: [] }, 'S', 'X', 1000, 100)
    const by = (name: string) => bands.find(b => b.name === name)!
    expect([by('cheap').shareSales, by('cheap').shareStock, by('dear').shareSales, by('dear').shareStock, by('Offer').shareSales, by('Offer').shareStock]).toEqual([30, 10, 50, 70, 20, 20])
    expect([sells(by(NO_BAND)), sells(by('No price')), sells(by('No price bands approved'))]).toEqual([false, false, false])
    expect([by(NO_BAND).shareSales, by('No price').shareStock, by('No price bands approved').shareSales]).toEqual([null, null, null])
  })

  it(`marks a gap of more than ${GAP_POINTS} points: short when stock lags its sales share, over when it leads`, () => {
    // Jean ≤₹500 in the prototype: 14% of sales, 3% of stock
    expect(Math.round(gapOf(band({ shareSales: 13.8, shareStock: 3.4 }))!)).toBe(-10)
    expect(gapTone(-10.4)).toBe('short')
    expect(gapTone(5)).toBeNull()
    expect(gapTone(8)).toBe('over')
    expect(gapOf(band({}))).toBeNull()
  })
})
