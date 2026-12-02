// #1222: whether the request in hand runs as someone a tester is viewing as.
// Set once per request by the auth middleware (index.ts), for a read only, so
// what runs deep inside it (permissions, the Access Log) can tell
// without every caller threading it. Like session-context.ts, and kept as
// small, so any module can import it without a cycle.
import { AsyncLocalStorage } from 'node:async_hooks'

export interface ViewingAs {
  /** The person really signed in: who is answerable for the request. */
  tester: string
  /** The person whose view the request runs with. */
  person: string
  /** The viewed person's name. */
  name: string
  /** #1469: the tester acts as the person: a listed change runs as them, marked. Absent while only viewing. */
  acting?: boolean
  /** #1469: the Act as session every change of it is recorded under. */
  session?: string
}

/** #1469: the answer to a change that is not open to acting. */
export const NOT_WHILE_ACTING = 'This cannot be done while acting as someone. Exit Act as to do it as yourself.'

const viewing = new AsyncLocalStorage<ViewingAs>()

export function runViewingAs<T>(as: ViewingAs, fn: () => Promise<T>): Promise<T> {
  return viewing.run(as, fn)
}

/** #1498: run `fn` as the signed-in person themself, outside any View as or Act as: Act as Undo is the tester's own act, never recorded as one made while acting. */
export function asOneself<T>(fn: () => Promise<T>): Promise<T> {
  return viewing.exit(fn)
}

/** The View as the request runs under, or null for an ordinary request. */
export function viewingAs(): ViewingAs | null {
  return viewing.getStore() ?? null
}

/** #1469: the Act as the request runs under, or null when nobody is acting. */
export function actingAs(): (ViewingAs & { session: string }) | null {
  const as = viewing.getStore()
  return as?.acting && as.session ? (as as ViewingAs & { session: string }) : null
}

/** #1469: what a row's history carries for a change made while acting. */
export interface ActingMark {
  tester: string
  person: string
  session: string
}

/** #1469: the mark of the request in hand, for the history entry written with the change; the server's, never a caller's. */
export function actingMark(): ActingMark | undefined {
  const as = actingAs()
  return as ? { tester: as.tester, person: as.person, session: as.session } : undefined
}
