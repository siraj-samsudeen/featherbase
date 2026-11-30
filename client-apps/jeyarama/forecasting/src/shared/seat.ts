// Who a page draws its buttons for (#1467): the signed-in person as the rule reads them (shared/can.ts), or, for an
// administrator viewing a page as someone, that person in the job the page is theirs by. The server checks every
// save by the same rule; this only keeps a button from being drawn where it would be refused.
import type { ChainPerson } from './chainData'
import type { Line } from './model'
import type { Job, LineAt, Person } from './can'
import type { SignedIn } from '../signedIn'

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
export const actorOf = (me: Pick<SignedIn, 'admin' | 'person'> | null | undefined, viewed: ChainPerson | null | undefined): Person | null =>
  !me ? null : me.admin ? (viewed ? personOf(viewed) : null) : me.person

/** Whose buttons a section's page draws. The signed-in person's own; for an administrator, who views the page as
 *  the section's Team Leader, a Team Leader of that section. */
export const sectionActor = (me: Pick<SignedIn, 'admin' | 'person'> | null | undefined, store: string, section: { id: string; teamLeaderIds: string[] } | undefined): Person | null =>
  !me ? null : !me.admin ? me.person : section ? { employees: section.teamLeaderIds, jobs: [{ role: 'Team Leader', store, sections: [section.id] }] } : null
