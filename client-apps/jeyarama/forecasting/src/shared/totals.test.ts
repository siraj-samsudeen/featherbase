// #1509: a change to a total, spread down to its subcategories. Pure: the spread, the batch id that names the total,
// and the way the change goes.
import { describe, expect, it } from 'vitest'
import { batchIdOf, parseBatch, spread, wayOfSpread, type SpreadLine } from './totals'

const L = (id: string, fc: number, now = fc, kept = false): SpreadLine => ({ id, fc, now, kept })
const sum = (m: Map<string, number>) => [...m.values()].reduce((t, v) => t + v, 0)

describe('spread', () => {
  it('shares the new total in proportion to Feather Forecast, adding up exactly, the remainder on the largest line', () => {
    const lines = [L('a', 100_001), L('b', 200_003), L('c', 300_007)]
    const r = spread(lines, 570_000)
    expect(r.problem).toBeUndefined()
    expect(sum(r.after)).toBe(570_000)
    // each smaller line is its exact share, rounded to rupees; the rounding left goes on the largest
    expect(r.after.get('a')).toBe(Math.round(100_001 * 570_000 / 600_011))
    expect(r.after.get('b')).toBe(Math.round(200_003 * 570_000 / 600_011))
    const plain = Math.round(300_007 * 570_000 / 600_011)
    expect(r.after.get('c')! - plain).toBe(570_000 - Math.round(100_001 * 570_000 / 600_011) - Math.round(200_003 * 570_000 / 600_011) - plain)
  })

  it('adds up exactly for awkward totals and many lines', () => {
    const lines = Array.from({ length: 37 }, (_, i) => L(`l${i}`, 1000 + i * 337))
    for (const total of [1, 12_345, 99_999, 1_234_567]) expect(sum(spread(lines, total).after)).toBe(total)
  })

  it('leaves a kept line at its Final, unless it is included', () => {
    const lines = [L('a', 100_000, 120_000, true), L('b', 100_000), L('c', 100_000)]
    const r = spread(lines, 300_000)
    expect(r.after.get('a')).toBe(120_000)
    expect(r.after.get('b')! + r.after.get('c')!).toBe(180_000)
    expect(sum(r.after)).toBe(300_000)
    // included: every line shares the total by its Feather Forecast
    const all = spread(lines.map(l => ({ ...l, kept: false })), 300_000)
    expect([...all.after.values()]).toEqual([100_000, 100_000, 100_000])
  })

  it('refuses a total the kept lines alone exceed, every line kept, or lines with no Feather Forecast', () => {
    expect(spread([L('a', 100, 500, true), L('b', 100)], 400).problem).toMatch(/kept lines alone/i)
    expect(spread([L('a', 100, 500, true)], 400).problem).toMatch(/every line is kept/i)
    expect(spread([L('a', 0), L('b', 0)], 400).problem).toMatch(/no Feather Forecast/i)
    expect(spread([L('a', 100)], -1).problem).toMatch(/below nothing/i)
  })
})

describe('the way a total change goes', () => {
  it('is the way the lines being changed go from their Feather Forecast', () => {
    const lines = [L('a', 100_000), L('b', 100_000)]
    expect(wayOfSpread(lines, spread(lines, 190_000).after)).toBe('fewer')
    expect(wayOfSpread(lines, spread(lines, 210_000).after)).toBe('more')
    expect(wayOfSpread(lines, spread(lines, 200_000).after)).toBeNull()
    // a kept line raised by someone: the new total is above Feather Forecast's, yet the lines changed go down
    const kept = [L('a', 100_000, 150_000, true), L('b', 100_000)]
    expect(wayOfSpread(kept, spread(kept, 240_000).after)).toBe('fewer')
  })
})

describe('the batch id names the total it changed', () => {
  it('round-trips a path of levels and labels, odd characters included', () => {
    const path: [string, string][] = [['Store', 'LKS'], ['Floor', 'Ground floor'], ['Section', 'Girls / Kids › Tops=1']]
    const id = batchIdOf(path, 'k3f9q2')
    expect(id.startsWith('T~k3f9q2~')).toBe(true)
    expect(id.length).toBeLessThanOrEqual(140)
    expect(parseBatch(id)).toEqual({ path, level: 'Section' })
  })
  it('is null for an id that is not a total batch (a day range, blank, a made-up level)', () => {
    expect(parseBatch('row1:2026-12-01:2026-12-03')).toBeNull()
    expect(parseBatch(null)).toBeNull()
    expect(parseBatch('T~abc~Planet=Earth')).toBeNull()
    expect(parseBatch('T~abc~')).toBeNull()
  })
  it('refuses a path too long for the column', () => {
    expect(() => batchIdOf([['Category', 'x'.repeat(200)]], 'k3f9q2')).toThrow(/too long/i)
  })
})
