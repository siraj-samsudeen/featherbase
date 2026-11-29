// #1468: what the request in hand is, as far as the code deep inside it has
// said: who made it, with which access token, and which Table and row it is
// about. Set once per request by the Request Log's middleware (request-log.ts)
// and filled in by whoever knows (the sign-in, the token check, the save
// path), so no caller threads it. Like agent-context.ts, and kept as small, so
// any module can import it without a cycle.
import { AsyncLocalStorage } from 'node:async_hooks'

export interface RequestNotes {
  /** The request's own id, answered in X-Request-Id. */
  id: string
  person?: string
  person_name?: string | null
  access_token?: string
  ref_table?: string
  ref_row?: string
  operation?: string
}

const request = new AsyncLocalStorage<RequestNotes>()

export function runInRequest<T>(notes: RequestNotes, fn: () => T): T {
  return request.run(notes, fn)
}

/** The request in hand; undefined outside one (a job, the CLI, start-up). */
export function requestNotes(): RequestNotes | undefined {
  return request.getStore()
}

/** Who makes the request: the person or service account really signed in. */
export function noteCaller(caller: { row_id: string; full_name?: string | null }): void {
  const notes = request.getStore()
  if (!notes) return
  notes.person = caller.row_id
  notes.person_name = caller.full_name ?? null
}

/** The access token the request came with, by its label. */
export function noteAccessToken(label: string): void {
  const notes = request.getStore()
  if (notes) notes.access_token = label
}

/** The Table, and the row when known, the request is about. The first Table
 *  named is the request's: a save that a rule makes inside it names another
 *  Table and is not the request's own. A row is added to its own Table only. */
export function noteTarget(table: string, row?: unknown, operation?: string | null): void {
  const notes = request.getStore()
  if (!notes) return
  if (notes.ref_table === undefined) notes.ref_table = table
  else if (notes.ref_table !== table) return
  if (notes.ref_row === undefined && typeof row === 'string' && row) notes.ref_row = row
  if (operation && notes.operation === undefined) notes.operation = operation
}
