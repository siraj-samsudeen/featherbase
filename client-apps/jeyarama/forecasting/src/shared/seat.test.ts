// Whose buttons the managers' pages draw (#1467) once the filter bar can show several stores or every head's lines
// (#1465). Made-up people: Selvi manages Lakeside (LKS) and Hillview (HLV), Ravi manages Riverside (RVR); Bina heads
// a category, Dev a division.
import { describe, expect, it } from 'vitest'
import { ACTIONS, can } from './can'
import { actorOf, asItsHead, lineAt, sectionActor, storeSeat } from './seat'
import type { ChainPerson } from './chainData'
import type { Line } from './model'

const at = (store: string, headId: string | null = null, headRole?: Line['headRole']) =>
  ({ store, sectionId: `${store}-kids`, headId, ...(headRole ? { headRole } : {}) })
const selvi: ChainPerson = { id: 'E-selvi', name: 'Selvi', role: 'Store Manager', place: 'LKS, HLV', places: [{ store: 'LKS', codes: null }, { store: 'HLV', codes: null }] }
const ravi: ChainPerson = { id: 'E-ravi', name: 'Ravi', role: 'Store Manager', place: 'RVR', places: [{ store: 'RVR', codes: null }] }
const people = [selvi, ravi]
const signedInSelvi = { admin: false, person: { employees: ['E-selvi'], jobs: [{ role: 'Store Manager' as const, store: 'LKS' }, { role: 'Store Manager' as const, store: 'HLV' }] } }
const administrator = { admin: true, person: { employees: [], jobs: [] } }
const approves = (seat: ReturnType<typeof storeSeat>, store: string) => can(seat, 'approve', lineAt(at(store)))

describe('Store Manager Review: Approve on each line by its own store (#1465)', () => {
  it('a Store Manager of two stores, both in view, approves on each store\'s lines and no other', () => {
    for (const me of [signedInSelvi, administrator]) {
      expect(['LKS', 'HLV', 'RVR'].map(store => approves(storeSeat(me, selvi, people, store), store))).toEqual([true, true, false])
    }
    // the Store Manager of one store does not approve the other's
    expect(can(storeSeat(signedInSelvi, selvi, people, 'LKS'), 'approve', lineAt(at('RVR')))).toBe(false)
  })
  it('an administrator naming no one approves each store as its own Store Manager, or as one at a store with none', () => {
    expect(storeSeat(administrator, null, people, 'RVR')).toEqual({ employees: ['E-ravi'], jobs: [{ role: 'Store Manager', store: 'RVR' }] })
    expect(approves(storeSeat(administrator, null, people, 'RVR'), 'RVR')).toBe(true)
    expect(approves(storeSeat(administrator, null, people, 'NEW'), 'NEW')).toBe(true)
    // someone signed in, not an administrator, gets no stand-in
    expect(storeSeat({ admin: false, person: { employees: ['E-x'], jobs: [] } }, null, people, 'NEW')).toEqual({ employees: ['E-x'], jobs: [] })
    expect(storeSeat(null, null, people, 'LKS')).toBeNull()
  })
})

describe('Category Review for an administrator naming no head (#1465)', () => {
  it('sees each line as its own head would: changes and asks, never approves', () => {
    for (const l of [at('LKS', 'E-bina', 'Category Head'), at('LKS', 'E-dev', 'Division Head')]) {
      const s = asItsHead(l)
      expect([can(s.actor, 'change', s.at), can(s.actor, 'ask', s.at), can(s.actor, 'approve', s.at), can(s.actor, 'explain_day', s.at)]).toEqual([true, true, false, false])
    }
    expect(asItsHead(at('LKS', 'E-dev', 'Division Head')).actor).toEqual({ employees: ['E-dev'], jobs: [{ role: 'Division Head' }] })
  })
  it('a line nobody heads today shows as a category head would see it', () => {
    const s = asItsHead(at('LKS'))
    expect(s.at.headRole).toBe('Category Head')
    expect(can(s.actor, 'change', s.at)).toBe(true)
    expect(can(s.actor, 'approve', s.at)).toBe(false)
  })
})

describe('View as only looks (#1497): no page draws a write action', () => {
  const looking = { ...signedInSelvi, lookOnly: true }
  const section = { id: 'LKS-kids', teamLeaderIds: ['E-tl'] }
  it('every seat a page draws its buttons for is nobody, so every action is hidden', () => {
    expect(storeSeat(looking, selvi, people, 'LKS')).toBeNull()
    expect(storeSeat({ ...administrator, lookOnly: true }, null, people, 'RVR')).toBeNull()
    expect(actorOf(looking, selvi)).toBeNull()
    expect(sectionActor(looking, 'LKS', section)).toBeNull()
    for (const action of ACTIONS) expect(can(storeSeat(looking, selvi, people, 'LKS'), action, lineAt(at('LKS')))).toBe(false)
  })
  it('acting, or not viewing at all, the same person\'s buttons show as before', () => {
    for (const me of [signedInSelvi, { ...signedInSelvi, lookOnly: false }]) {
      expect(approves(storeSeat(me, selvi, people, 'LKS'), 'LKS')).toBe(true)
      expect(actorOf(me, selvi)).toEqual(signedInSelvi.person)
      expect(sectionActor(me, 'LKS', section)).toEqual(signedInSelvi.person)
    }
  })
})
