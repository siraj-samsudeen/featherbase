import { describe, expect, it } from 'vitest'
import { reachAfter, reachBar } from './reachBar'
import type { Line } from './model'

// made-up: Lakeside and Hillview in Kerala, Marina in Tamil Nadu
const line = (store: string, region: string, section: string) => ({ rowId: `${store}-${section}`, store, storeName: store, region, section }) as unknown as Line
const LINES = [line('LKS', 'Kerala', 'Sarees'), line('LKS', 'Kerala', 'Kitchen'), line('HLV', 'Kerala', 'Sarees'), line('MRN', 'Tamil Nadu', 'Boys')]
const drawn = (r: ReturnType<typeof reachBar>) => Object.fromEntries(r.dropdowns.map(d => [d.key, d.value]))

describe("Day Review and Needs Your Attention's filter bar (#1465)", () => {
  it('shows a region and its stores, and a section only once a store is chosen', () => {
    expect(drawn(reachBar(LINES, { kind: 'region', region: 'Kerala' }))).toEqual({ region: 'Kerala', store: null })
    expect(drawn(reachBar(LINES, { kind: 'store', store: 'LKS' }))).toEqual({ region: 'Kerala', store: 'LKS', section: null })
    expect(drawn(reachBar(LINES, { kind: 'section', store: 'LKS', section: 'Kitchen' }))).toEqual({ region: 'Kerala', store: 'LKS', section: 'Kitchen' })
  })
  it('has no "every region": these pages read one region at a time', () => {
    expect(reachBar(LINES, null).dropdowns.find(d => d.key === 'region')).toMatchObject({ value: 'Kerala', all: '' })
  })
  it('draws nothing for a Team Leader of one section, and only the section for a Store Manager of one store', () => {
    expect(reachBar(LINES.slice(0, 1), { kind: 'section', store: 'LKS', section: 'Sarees' }).dropdowns).toEqual([])
    expect(reachBar(LINES.slice(0, 2), { kind: 'store', store: 'LKS' }).dropdowns.map(d => d.key)).toEqual(['section'])
  })
  it('opens the reach each choice names', () => {
    expect(reachAfter(LINES, { kind: 'store', store: 'LKS' }, 'section', 'Kitchen')).toEqual({ kind: 'section', store: 'LKS', section: 'Kitchen' })
    expect(reachAfter(LINES, { kind: 'section', store: 'LKS', section: 'Kitchen' }, 'section', null)).toEqual({ kind: 'store', store: 'LKS' })
    expect(reachAfter(LINES, { kind: 'store', store: 'LKS' }, 'store', null)).toEqual({ kind: 'region', region: 'Kerala' })
    expect(reachAfter(LINES, { kind: 'region', region: 'Kerala' }, 'store', 'HLV')).toEqual({ kind: 'store', store: 'HLV' })
    expect(reachAfter(LINES, { kind: 'store', store: 'LKS' }, 'region', 'Tamil Nadu')).toEqual({ kind: 'region', region: 'Tamil Nadu' })
  })
})
