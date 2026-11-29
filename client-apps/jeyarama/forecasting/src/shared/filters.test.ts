import { describe, expect, it } from 'vitest'
import { chosenIn, chosenWords, filterBar, withChoice, withChosen } from './filters'
import type { Line } from './model'

// made-up: Lakeside (LKS) and Marina (MRN), in two regions, two sections each, two divisions
const line = (store: string, section: string, division: string, category: string, name: string) => ({
  rowId: `${store}-${name}`, store, storeName: store === 'LKS' ? 'Lakeside' : store === 'HLV' ? 'Hillview' : 'Marina',
  region: store === 'MRN' ? 'Tamil Nadu' : 'Kerala', section, division, subdivision: division === 'Fashion' ? 'Girls' : 'Kitchen', category, name,
}) as unknown as Line
const LINES = [
  line('LKS', 'Girls Bottoms', 'Fashion', 'Girls Bottom', 'Girls Jean'),
  line('LKS', 'Girls Bottoms', 'Fashion', 'Girls Bottom', 'Girls Short'),
  line('LKS', 'Kitchen', 'Home', 'Cookware', 'Tawa'),
  line('MRN', 'Girls Bottoms', 'Fashion', 'Girls Bottom', 'Girls Jean'),
  line('MRN', 'Not placed in a section', 'Home', 'Cookware', 'Pressure Cooker'),
]
const keys = (r: ReturnType<typeof filterBar>) => r.dropdowns.map(d => d.key)

describe('the review filter bar (#1465)', () => {
  it('offers every value the rows have to someone who reaches the whole company', () => {
    const r = filterBar(LINES, {})
    expect(keys(r)).toEqual(['region', 'store', 'section', 'division', 'subdivision', 'category', 'subcategory'])
    expect(r.dropdowns.find(d => d.key === 'store')!.options.map(o => o.label)).toEqual(['LKS Lakeside', 'MRN Marina'])
    expect(r.lines).toHaveLength(5)
  })

  it('draws no dropdown for a level with one value: a Team Leader of one section sees none', () => {
    const mine = LINES.filter(l => l.store === 'LKS' && l.section === 'Girls Bottoms')
    expect(keys(filterBar(mine, {}, ['region', 'store', 'section']))).toEqual([])
  })

  it('narrows each level by the ones above it', () => {
    const r = filterBar(LINES, { store: 'MRN' })
    expect(keys(r)).toEqual(['region', 'store', 'section', 'division', 'subdivision', 'category', 'subcategory'])
    expect(r.dropdowns.find(d => d.key === 'section')!.options.map(o => o.value)).toEqual(['Girls Bottoms', 'Not placed in a section'])
    expect(r.lines.map(l => l.rowId)).toEqual(['MRN-Girls Jean', 'MRN-Pressure Cooker'])
  })

  it('keeps a line with no section reachable under its own choice, never drops it', () => {
    expect(filterBar(LINES, { section: 'Not placed in a section' }).lines.map(l => l.rowId)).toEqual(['MRN-Pressure Cooker'])
  })

  it('shows a manager of several stores all of them until they choose one', () => {
    const r = filterBar(LINES.filter(l => l.region === 'Kerala').concat(line('HLV', 'Kitchen', 'Home', 'Cookware', 'Tawa')), {}, ['region', 'store', 'section'])
    expect(keys(r)).toEqual(['store', 'section'])
    expect(new Set(r.lines.map(l => l.store))).toEqual(new Set(['LKS', 'HLV']))
  })

  it("shows a store's region above it, without holding the region as a choice", () => {
    const r = filterBar(LINES, { store: 'MRN' })
    expect(r.dropdowns.find(d => d.key === 'region')!.value).toBe('Tamil Nadu')
    expect(r.chosen).toEqual({ store: 'MRN' })
    expect(r.dropdowns.find(d => d.key === 'category')!.value).toBeNull()
  })

  it('lets go of a value the rows no longer have, or one the level above has left out', () => {
    expect(filterBar(LINES, { store: 'XYZ' }).chosen).toEqual({})
    const r = filterBar(LINES, { region: 'Tamil Nadu', store: 'LKS' })
    expect(r.chosen).toEqual({ region: 'Tamil Nadu' })
    expect(r.lines.every(l => l.store === 'MRN')).toBe(true)
  })

  it('takes no value for a level it does not draw', () => {
    // one region left: the region is implied, not kept as a choice
    expect(filterBar(LINES.filter(l => l.store === 'LKS'), { region: 'Kerala' }).chosen).toEqual({})
  })

  it('reads the choices from the address and writes them back there, with the page\'s own words kept', () => {
    expect(chosenIn('?view=store-review&store=LKS&category=Girls+Bottom&tab=board')).toEqual({ store: 'LKS', category: 'Girls Bottom' })
    // a new store lets go of the section chosen within the old one, not of the page's own words
    expect(withChoice('view=store-review&store=LKS&section=Kitchen&tab=board', 'store', 'MRN')).toBe('view=store-review&store=MRN&tab=board')
    expect(withChoice('view=store-review&store=LKS', 'store', null)).toBe('view=store-review')
    expect(withChosen('view=x&store=XYZ&section=Kitchen', { section: 'Kitchen' })).toBe('view=x&section=Kitchen')
  })

  it('says in a few words what is chosen', () => {
    expect(chosenWords(filterBar(LINES, { store: 'LKS', category: 'Cookware' }))).toBe('LKS Lakeside · Cookware')
    expect(chosenWords(filterBar(LINES, {}))).toBe('')
  })
})
