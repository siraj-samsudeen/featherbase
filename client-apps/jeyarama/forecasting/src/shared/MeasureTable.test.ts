import { describe, expect, it } from 'vitest'
import { finalOfItem, parentsOf } from './MeasureTable'
import { combine, contribution, contributions, type Line } from './model'
import { typedNumber } from './review'

describe('Share: contribution among siblings (Siraj, 28-Nov)', () => {
  it("groups a section's rows and a group's members as siblings, and a tree by depth", () => {
    const flat = parentsOf([{ key: 'Capri' }, { key: 'G1', look: ['band', 'head'] }, { key: 'Jean', look: ['member'] }, { key: 'Pant', look: ['member'] }, { key: 'Skirt' }])
    expect([...flat]).toEqual([['Capri', ''], ['G1', ''], ['Jean', 'G1'], ['Pant', 'G1'], ['Skirt', '']])
    const tree = parentsOf([{ key: 'D', depth: 0 }, { key: 'C1', depth: 1 }, { key: 'S1', depth: 2 }, { key: 'C2', depth: 1 }, { key: 'E', depth: 0 }])
    expect(tree.get('S1')).toBe('C1'); expect(tree.get('C2')).toBe('D'); expect(tree.get('E')).toBe('')
  })
  it('shows a whole %, "<1%" for a sliver, and — with nothing to divide by', () => {
    expect([contribution(25, 100), contribution(0.5, 100), contribution(0, 100), contribution(5, 0)]).toEqual(['25%', '<1%', '0%', '—'])
  })

  it('rounds siblings together so they show exactly 100%, where rounding each would show 101; a sliver shows <1% and takes no points', () => {
    const values = [10.6, 10.6, 10.6, 68.2]
    expect(values.map(v => Math.round(v)).reduce((t, x) => t + x, 0)).toBe(101)
    expect(contributions(values)).toEqual(['11%', '11%', '10%', '68%'])
    const withSliver = contributions([49.7, 49.7, 0.6])
    expect(withSliver).toEqual(['50%', '50%', '<1%'])
    expect(contributions([0, 0])).toEqual(['—', '—'])
    expect(contributions([5, 0, 95])).toEqual(['5%', '0%', '95%'])
  })
})

describe('Final and Change (#1500 D14–D17)', () => {
  // two lines changed, one up and one down, and one left alone
  const line = (name: string, fc: number) => ({ name, fc }) as unknown as Line
  const kurti = line('Women Kurti', 8_174_000), saree = line('Fancy Saree', 3_270_000), leggings = line('Leggings', 1_240_000)
  const agreed: Record<string, number> = { 'Women Kurti': 8_991_000, 'Fancy Saree': 3_120_000 }
  const finalOf = (l: Line) => agreed[l.name] ?? l.fc
  it("a line's Final is its agreed number, or Feather Forecast when unchanged", () => {
    expect(finalOfItem(kurti, finalOf)).toBe(8_991_000)
    expect(finalOfItem(leggings, finalOf)).toBe(1_240_000)
  })
  it("a total's Final adds up its lines' Finals, so its Change nets the changes under it", () => {
    const floor = combine([kurti, saree, leggings].map(l => ({ ...l, n91: 1, y91: 1, bases: [] }) as unknown as Line), -1, 'Ground Floor')
    const final = finalOfItem(floor, finalOf)
    expect(final).toBe(8_991_000 + 3_120_000 + 1_240_000)
    expect(final - floor.fc).toBe(817_000 - 150_000)
  })
})

describe('the number box (#1500 C9)', () => {
  it('takes an amount, or a change in % typed with a sign or a % sign; a bare 10% is +10%', () => {
    expect(typedNumber('89.91')).toEqual({ kind: 'amount', value: 89.91 })
    expect(typedNumber('₹ 89.91 L')).toEqual({ kind: 'amount', value: 89.91 })
    expect(typedNumber('10%')).toEqual({ kind: 'percent', percent: 10 })
    expect(typedNumber('+10')).toEqual({ kind: 'percent', percent: 10 })
    expect(typedNumber('−5%')).toEqual({ kind: 'percent', percent: -5 })
    expect(typedNumber('-5')).toEqual({ kind: 'percent', percent: -5 })
  })
  it('is nothing for no number', () => {
    for (const t of ['', '  ', 'abc', '%', '+', '1.2.3']) expect(typedNumber(t)).toBeNull()
  })
})
