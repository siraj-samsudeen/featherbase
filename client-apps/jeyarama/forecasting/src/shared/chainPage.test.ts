import { describe, expect, it } from 'vitest'
import { ownerOf, reachedLines, reviewLines, type SignedIn } from './chainPage'
import type { Chain, ChainPerson } from './chainData'
import type { Line } from './model'

// made-up: two stores, Lakeside (LKS) and Hilltop (HLT); two Store Managers who share the name Omar (E1 at LKS,
// E2 at HLT); two category heads who share the name Ravi (E3, E4); no Chief Executive on the chain itself
const line = (store: string, code: string) => ({ store, storeName: store === 'LKS' ? 'Lakeside' : 'Hilltop', code, rowId: `${store}-${code}` }) as unknown as Line
const people: ChainPerson[] = [
  { id: 'E1', name: 'Omar', role: 'Store Manager', place: 'LKS', places: [{ store: 'LKS', codes: null }] },
  { id: 'E2', name: 'Omar', role: 'Store Manager', place: 'HLT', places: [{ store: 'HLT', codes: null }] },
  { id: 'E3', name: 'Ravi', role: 'Category Head', place: 'North', places: [{ store: 'LKS', codes: ['S1'] }] },
  { id: 'E4', name: 'Ravi', role: 'Category Head', place: 'North', places: [{ store: 'HLT', codes: ['S2'] }] },
]
const chain = { real: true, lines: [line('LKS', 'S1'), line('LKS', 'S2'), line('HLT', 'S2')], sections: [], people, proposals: [], cutOff: '2026-11-27', horizon: '2026-12-01' } as Chain
const me = (employees: string[], chiefs: SignedIn['chiefs'] = [], admin = false): SignedIn => ({ id: 'psn_me', admin, orgChart: true, employees, chiefs, decides: admin, person: { employees, jobs: [] }, names: [], changes: admin })
const person = (o: ReturnType<typeof ownerOf>) => ('person' in o ? o.person : null)

describe('whose manager page opens (#1438)', () => {
  it('opens a Store Manager on their own store, matched by Employee row, never by the name they share', () => {
    expect(person(ownerOf('store-review', chain, me(['E2']), null))).toMatchObject({ id: 'E2', places: [{ store: 'HLT' }] })
  })

  it("ignores ?as= for someone who is not an administrator: they cannot open another manager's page", () => {
    expect(person(ownerOf('store-review', chain, me(['E2']), 'E1'))?.id).toBe('E2')
    expect(person(ownerOf('category-review', chain, me(['E3']), 'E4'))?.id).toBe('E3')
  })

  it('keeps two category heads who share a name apart, each with their own merchandise', () => {
    expect(person(ownerOf('category-review', chain, me(['E4']), null))?.places).toEqual([{ store: 'HLT', codes: ['S2'] }])
  })

  it('lets an administrator view as anyone by their Employee row (?as=), and not by a name', () => {
    expect(person(ownerOf('store-review', chain, me([], [], true), 'E1'))?.id).toBe('E1')
    expect(person(ownerOf('category-review', chain, me([], [], true), 'E4'))?.id).toBe('E4')
  })

  it("tells an administrator when ?as= names no one holding the job, rather than show someone else", () => {
    for (const view of ['store-review', 'category-review', 'rb-review'] as const)
      expect(ownerOf(view, chain, me([], [], true), 'Omar')).toEqual({ missing: expect.objectContaining({ title: 'No one with employee row Omar holds this job' }) })
  })

  it('opens an administrator who holds the job on their own page when the address names no one', () => {
    expect(person(ownerOf('category-review', chain, me(['E4'], [], true), null))?.id).toBe('E4')
    // #1465: one naming no one sees every category head's merchandise, not the biggest head's
    expect(ownerOf('category-review', chain, me([], [], true), null)).toEqual({ person: null })
  })

  it("never shows a real Chief Executive the made-up chain under their own name", () => {
    expect(ownerOf('rb-review', { ...chain, real: false }, me(['E9'], [{ id: 'E9', name: 'Kumar', job: 'Director' }]), null)).toHaveProperty('missing')
  })

  it('says the instance has no org chart, not that the person is unlinked, where there is none to find them on', () => {
    expect(ownerOf('store-review', chain, { id: 'psn_me', admin: false, orgChart: false, employees: [], chiefs: [], decides: false, person: { employees: [], jobs: [] }, names: [], changes: false }, null))
      .toEqual({ missing: expect.objectContaining({ title: 'This instance has no org chart' }) })
  })

  it('opens RB Review for the Chief Executive the org chart names, under their own name, covering every store', () => {
    const o = ownerOf('rb-review', chain, me(['E9'], [{ id: 'E9', name: 'Kumar', job: 'Managing Director' }]), null)
    expect(person(o)).toMatchObject({ id: 'E9', name: 'Kumar', role: 'Chief Executive', places: [{ store: 'LKS', codes: null }, { store: 'HLT', codes: null }] })
  })

  it('says plainly when the org chart has no job for the page, not an empty page or a placeholder name', () => {
    expect(ownerOf('rb-review', chain, me(['E1']), null)).toEqual({ missing: expect.objectContaining({ title: 'No Chief Executive job on the org chart' }) })
    expect(ownerOf('rb-review', chain, me([], [], true), null)).toEqual({ missing: expect.objectContaining({ title: 'No Chief Executive job on the org chart' }) })
    expect(ownerOf('store-review', chain, me(['E3']), null)).toEqual({ missing: expect.objectContaining({ title: 'You have no Store Manager job on the org chart' }) })
    expect(ownerOf('category-review', chain, me(['E1']), null)).toEqual({ missing: expect.objectContaining({ title: 'You have no category head assignment on the org chart' }) })
  })

  it('tells someone whose sign-in has no employee record so, whatever the page', () => {
    expect(ownerOf('store-review', chain, me([]), null)).toEqual({ missing: expect.objectContaining({ title: 'Your sign-in is not linked to an employee' }) })
  })

  it('gives one person with two jobs (or an Employee row in each region) every place they hold', () => {
    expect(person(ownerOf('store-review', chain, me(['E1', 'E2']), null))?.places.map(p => p.store)).toEqual(['LKS', 'HLT'])
  })
})

describe('what a review page starts from (#1465)', () => {
  const rows = (ls: Line[]) => ls.map(l => l.rowId)
  it("gives a Store Manager every store they manage, and only those: the filter bar chooses among them", () => {
    expect(rows(reviewLines(chain, people[0], false))).toEqual(['LKS-S1', 'LKS-S2'])
    const both = ownerOf('store-review', chain, me(['E1', 'E2']), null)
    expect(rows(reviewLines(chain, person(both), false))).toEqual(['LKS-S1', 'LKS-S2', 'HLT-S2'])
  })
  it("gives a category head their merchandise at each store", () => {
    expect(rows(reviewLines(chain, people[2], false))).toEqual(['LKS-S1'])
  })
  it('gives an administrator naming no one every line, and nobody else nothing', () => {
    expect(rows(reviewLines(chain, null, true))).toHaveLength(3)
    expect(reviewLines(chain, null, false)).toEqual([])
  })
})

describe("what Day Review's and Needs Your Attention's bar offers (#1465)", () => {
  const tl: ChainPerson = { id: 'E5', name: 'Asha', role: 'Team Leader', place: 'LKS · Girls', places: [{ store: 'LKS', codes: null }] }
  const withSections = { ...chain, people: [...people, tl], lines: chain.lines.map((l, i) => ({ ...l, section: i === 0 ? 'Girls' : 'Saree' })) } as Chain
  it("gives a Team Leader their own section only, a Store Manager their store, an administrator everything", () => {
    expect(reachedLines(withSections, me(['E5'])).map(l => l.rowId)).toEqual(['LKS-S1'])
    expect(reachedLines(withSections, me(['E1'])).map(l => l.rowId)).toEqual(['LKS-S1', 'LKS-S2'])
    expect(reachedLines(withSections, me([], [], true))).toHaveLength(3)
  })
  it('gives a Chief Executive every store, on a real Run', () => {
    expect(reachedLines(withSections, me(['E9'], [{ id: 'E9', name: 'Kumar', job: 'Director' }]))).toHaveLength(3)
  })
})
