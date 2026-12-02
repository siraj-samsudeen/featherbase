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

/** Whose buttons a manager's page draws: always the signed-in person's own, in their own places (#1496: nobody acts
 *  for a person by name; a tester uses Act as, under which the signed-in person is the one acted as). An
 *  administrator viewing someone's page reads it; their buttons are their own. `viewed` is kept for the callers. */
export const actorOf = (me: Seat, _viewed?: ChainPerson | null): Person | null => (!me || me.lookOnly ? null : me.person)

/** Whose buttons a section's page draws: the signed-in person's own (#1496). */
export const sectionActor = (me: Seat, _store?: string, _section?: { id: string; teamLeaderIds: string[] }): Person | null => actorOf(me)

/** Whose buttons Store Manager Review draws on a line of `store` (#1467): the signed-in person's own, each line judged
 *  by its own store (the filter bar can show several, #1465). */
export const storeSeat = (me: Seat, viewed: ChainPerson | null, _people?: ChainPerson[], _store?: string): Person | null => actorOf(me, viewed)
