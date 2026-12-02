// Whose buttons the managers' pages draw (#1467) once the filter bar can show several stores or every head's lines
// (#1465). Made-up people: Selvi manages Lakeside (LKS) and Hillview (HLV), Ravi manages Riverside (RVR); Bina heads
// a category, Dev a division.
import { describe, expect, it } from 'vitest'
import { ACTIONS, can } from './can'
import { actorOf, lineAt, sectionActor, storeSeat } from './seat'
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
    expect(['LKS', 'HLV', 'RVR'].map(store => approves(storeSeat(signedInSelvi, selvi, people, store), store))).toEqual([true, true, false])
    // the Store Manager of one store does not approve the other's
    expect(can(storeSeat(signedInSelvi, selvi, people, 'LKS'), 'approve', lineAt(at('RVR')))).toBe(false)
  })
  it('someone signed in, or nobody, gets no stand-in', () => {
    expect(storeSeat({ admin: false, person: { employees: ['E-x'], jobs: [] } }, null, people, 'NEW')).toEqual({ employees: ['E-x'], jobs: [] })
    expect(storeSeat(null, null, people, 'LKS')).toBeNull()
  })
})

// #1496 (owner, 02-Dec-2026): nobody acts for a person by name; to act as someone, a tester uses Act as. An
// administrator's buttons are their own: on a page viewed as someone, or naming no one, none show where they hold
// no place, so no button is drawn that the server refuses.
describe('An administrator\'s buttons are their own (#1496)', () => {
  const section = { id: 'LKS-kids', teamLeaderIds: ['E-tl'] }
  it('viewing a Store Manager\'s page, or naming no one, an administrator with no place approves nowhere', () => {
    for (const viewed of [selvi, null]) for (const store of ['LKS', 'RVR', 'NEW']) expect(approves(storeSeat(administrator, viewed, people, store), store)).toBe(false)
    expect(actorOf(administrator, selvi)).toEqual(administrator.person)
    expect(sectionActor(administrator, 'LKS', section)).toEqual(administrator.person)
    for (const action of ACTIONS) expect(can(actorOf(administrator, selvi), action, lineAt(at('LKS', 'E-bina', 'Category Head')))).toBe(false)
  })
  it('an administrator who holds a place acts in it, as anyone does', () => {
    const managingLks = { admin: true, person: { employees: ['E-admin'], jobs: [{ role: 'Store Manager' as const, store: 'LKS' }] } }
    expect(['LKS', 'RVR'].map(store => approves(storeSeat(managingLks, ravi, people, store), store))).toEqual([true, false])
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
