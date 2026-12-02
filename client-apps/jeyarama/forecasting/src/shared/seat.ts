// Who a page draws its buttons for (#1467): the signed-in person as the rule reads them (shared/can.ts), or, for an
// administrator viewing a page as someone, that person in the job the page is theirs by. The server checks every
// save by the same rule; this only keeps a button from being drawn where it would be refused. While View as only looks
// (#1497, `lookOnly`), every save would be refused, so a page draws its buttons for nobody.
import type { ChainPerson } from './chainData'
import type { Line } from './model'
import type { Job, LineAt, Person } from './can'
import type { SignedIn } from '../signedIn'

/** The signed-in person as a page's buttons read them. */
type Seat = Pick<SignedIn, 'admin' | 'person' | 'lookOnly'> | null | undefined

/** Where a line sits today, as the rule reads it. */
export const lineAt = (l: Pick<Line, 'store' | 'sectionId' | 'headId' | 'headRole'>): LineAt =>
  ({ store: l.store, section: l.sectionId ?? null, head: l.headId ?? null, ...(l.headRole ? { headRole: l.headRole } : {}) })

/** Someone on the chain as the rule reads them: a Store Manager of each store they cover, a head, a Chief Executive. */
export function personOf(p: ChainPerson): Person {
  const jobs: Job[] = p.role === 'Store Manager' ? p.places.map(x => ({ role: 'Store Manager', store: x.store }))
    : p.role === 'Chief Executive' ? [{ role: 'Chief Executive' }] : p.role === 'Category Head' ? [{ role: 'Category Head' }] : []
  return { employees: [p.id], jobs }
}

/** Whose buttons a manager's page draws: the signed-in person's own, or for an administrator the page's person's. */
export const actorOf = (me: Seat, viewed: ChainPerson | null | undefined): Person | null =>
  !me || me.lookOnly ? null : me.admin ? (viewed ? personOf(viewed) : null) : me.person

/** Whose buttons a section's page draws. The signed-in person's own; for an administrator, who views the page as
 *  the section's Team Leader, a Team Leader of that section. */
export const sectionActor = (me: Seat, store: string, section: { id: string; teamLeaderIds: string[] } | undefined): Person | null =>
  !me || me.lookOnly ? null : !me.admin ? me.person : section ? { employees: section.teamLeaderIds, jobs: [{ role: 'Team Leader', store, sections: [section.id] }] } : null

/** Category Review for an administrator who names no head (#1465): each line as its own head would see it, or, on a
 *  line nobody heads today, as a category head would (as Store Manager Review shows a store with no Store Manager). */
export function asItsHead(l: Pick<Line, 'store' | 'sectionId' | 'headId' | 'headRole'>): { actor: Person; at: LineAt } {
  const at = lineAt(l), head = at.head ?? 'no head on the chart', role = at.headRole ?? 'Category Head'
  return { actor: { employees: [head], jobs: [{ role }] }, at: { ...at, head, headRole: role } }
}

/** Whose buttons Store Manager Review draws on a line of `store` (#1467), decided for each line's own store, since the
 *  filter bar can show several (#1465). The signed-in person's own; for an administrator, the person viewed as, else
 *  (naming no one) the store's Store Manager on the chart, else a Store Manager of it (a store with none). */
export function storeSeat(me: Seat, viewed: ChainPerson | null, people: ChainPerson[], store: string): Person | null {
  if (viewed || !me?.admin || me.lookOnly) return actorOf(me, viewed)
  const manager = people.find(p => p.role === 'Store Manager' && p.places.some(x => x.store === store))
  return manager ? personOf(manager) : { employees: [], jobs: [{ role: 'Store Manager', store }] }
}
