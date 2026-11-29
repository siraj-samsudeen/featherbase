// #1468: the Request Log. One row for every server call a person, an access
// token or a job causes: who, what, the result, the message they saw. It is
// written here and nowhere else, after the call has ended and outside the
// call's own transaction, so a route added tomorrow is covered without
// knowing this file exists, and a refused save, whose transaction rolled
// back, still leaves its row.
//
// Never written: a request body, a query string, a header, a cookie, a token.
// The message is the one the caller was already answered with.
import { randomBytes } from 'node:crypto'
import type { Context, Next } from 'hono'
import * as z from 'zod'
import { PAGE_HEADER, REQUEST_TRAIL_PATH, STARTED_BY, STARTED_BY_HEADER, STARTED_FROM_HEADER, STARTED_LABEL_HEADER, type StartedBy } from 'shared'
import { AppError } from './errors'
import { sql } from './db'
import { PLATFORM_SCHEMA } from './platform-schema'
import { agentMark } from './agent-context'
import { requestNotes, runInRequest, type RequestNotes } from './request-context'
import type { ViewingAs } from './view-as-context'

/** The server's own id for a call, answered with it. */
export const REQUEST_ID_HEADER = 'X-Request-Id'

type Kind = 'read' | 'save' | 'delete' | 'action' | 'app_read' | 'app_action' | 'sign_in' | 'mcp' | 'job' | 'click'
type Outcome = 'ok' | 'refused' | 'error'

/** Reads and job runs that succeeded are kept this long; every other row, the longer time. */
export const READ_RETENTION_DAYS = 30
export const RETENTION_DAYS = 400
const PASSING_KINDS: Kind[] = ['read', 'app_read', 'mcp', 'job', 'click']

const MESSAGE_MAX = 2000
const STARTED_FROM = /^[A-Za-z0-9_-]{1,64}$/
// The health probe names no one and is asked every few seconds; the page's
// batch of what a person looked at is itself a record (User Event), and its
// batch of clicks becomes rows here by itself.
const NOT_RECORDED = new Set(['/api/ping', '/api/events', REQUEST_TRAIL_PATH])
const LABEL_MAX = 200
const SIGN_IN = /^\/api\/(?:login(?:\/delegated)?|signup|logout|oauth\/.+|handoff\/.+|password_invite\/accept|reset_password|accounts(?:\/.+)?)$/
const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

function recorded(path: string): boolean {
  if (NOT_RECORDED.has(path)) return false
  return path.startsWith('/api/') || path === '/mcp' || path.startsWith('/private/files/') || path.startsWith('/deliver/')
}

function decoded(segment: string | undefined): string | undefined {
  if (!segment) return undefined
  try { return decodeURIComponent(segment) }
  catch { return segment }
}

/** What a call is, from its method and path alone. The handler's own notes
 *  (request-context.ts) say the Table and row better, and win where given. */
export function describeCall(method: string, path: string): { kind: Kind; ref_table?: string; ref_row?: string; operation?: string } {
  if (path === '/mcp') return { kind: 'mcp' }
  if (SIGN_IN.test(path)) return { kind: 'sign_in' }
  const [area, first, second] = path.split('/').slice(2)
  if ((area === 'app_reads' || area === 'app_actions') && first && second)
    return { kind: area === 'app_reads' ? 'app_read' : 'app_action', operation: `${decoded(first)}.${decoded(second)}` }
  if (area === 'save_row') return { kind: 'save' }
  if (area === 'table' && first) {
    const kind: Kind = READS.has(method) ? 'read' : method === 'DELETE' ? 'delete' : method === 'POST' && second ? 'action' : 'save'
    return { kind, ref_table: decoded(first), ref_row: decoded(second) }
  }
  return { kind: READS.has(method) ? 'read' : 'action' }
}

// Asked once: the table arrives with migration 0187 and is never dropped. A
// database mid-upgrade may not have it yet, and a call must not fail for that.
let tableThere = false
async function ready(): Promise<boolean> {
  if (tableThere) return true
  const [row] = await sql`
    select 1 from information_schema.tables where table_schema = ${PLATFORM_SCHEMA} and table_name = 'request_log'`
  tableThere = Boolean(row)
  return tableThere
}

interface LogRow {
  row_id: string
  started_at: Date
  person?: string | null
  person_name?: string | null
  viewing_as?: string | null
  viewing_as_name?: string | null
  key_label?: string | null
  kind: Kind
  outcome: Outcome
  ref_table?: string | null
  ref_row?: string | null
  operation?: string | null
  message?: string | null
  error_type?: string | null
  http_status?: number | null
  duration_ms: number
  method?: string | null
  path?: string | null
  started_from?: string | null
  started_by?: StartedBy | null
  started_label?: string | null
  page?: string | null
}

const cut = (value: string | null | undefined, max: number) => (value ? value.slice(0, max) : null)

/** Write one row. A row that cannot be written is reported and dropped: the
 *  record of a call never fails the call. */
async function write(row: LogRow): Promise<void> {
  try {
    if (!(await ready())) return
    const actor = row.person ?? 'Administrator'
    await sql`insert into request_log ${sql({
      row_id: row.row_id,
      created_by: actor,
      updated_by: actor,
      created_at: row.started_at,
      updated_at: row.started_at,
      started_at: row.started_at,
      person: cut(row.person, 140),
      person_name: cut(row.person_name, 140),
      viewing_as: cut(row.viewing_as, 140),
      viewing_as_name: cut(row.viewing_as_name, 140),
      key_label: cut(row.key_label, 140),
      kind: row.kind,
      outcome: row.outcome,
      ref_table: cut(row.ref_table, 140),
      ref_row: cut(row.ref_row, 140),
      operation: cut(row.operation, 280),
      message: cut(row.message, MESSAGE_MAX),
      error_type: cut(row.error_type, 140),
      http_status: row.http_status ?? null,
      duration_ms: Math.round(row.duration_ms),
      method: row.method ?? null,
      path: cut(row.path, 1000),
      started_from: row.started_from ?? null,
      started_by: row.started_by ?? null,
      started_label: cut(row.started_label, LABEL_MAX),
      page: cut(row.page, 500),
    })}`
  } catch (error) {
    console.error('[request-log] a row was not written', error)
  }
}

const newId = () => randomBytes(8).toString('hex')
const startedBy = (value: string | undefined): StartedBy | null => (STARTED_BY as readonly string[]).includes(value ?? '') ? (value as StartedBy) : null
const pagePath = (value: string | undefined) => value?.split(/[?#]/)[0]

/** What the caller was told, read from the answer itself: the error envelope every refusal carries. */
async function toldOf(res: Response): Promise<{ type?: string; message?: string }> {
  if (!res.headers.get('content-type')?.includes('application/json')) return {}
  const body = (await res.clone().json().catch(() => null)) as { error?: { type?: unknown; message?: unknown } } | null
  const error = body?.error
  return { type: typeof error?.type === 'string' ? error.type : undefined, message: typeof error?.message === 'string' ? error.message : undefined }
}

/** The middleware, ahead of every other: it sees the call's final answer, whoever made it. */
export async function requestLog(c: Context, next: Next): Promise<void> {
  const path = c.req.path
  if (!recorded(path) || c.req.method === 'OPTIONS') return next()
  // A call an MCP tool makes runs inside the /mcp call that asked for it.
  const outer = requestNotes()
  const notes: RequestNotes = { id: newId() }
  const startedAt = new Date()
  const started = performance.now()
  let threw: unknown
  try {
    await runInRequest(notes, next)
  } catch (error) {
    threw = error
  }
  const status = threw ? 500 : c.res.status
  const told = threw || status < 400 ? {} : await toldOf(c.res)
  const call = describeCall(c.req.method, path)
  const viewing = c.get('viewingAs') as ViewingAs | undefined
  const startedFrom = c.req.header(STARTED_FROM_HEADER)
  await write({
    row_id: notes.id,
    started_at: startedAt,
    person: notes.person,
    person_name: notes.person_name,
    viewing_as: viewing?.person,
    viewing_as_name: viewing?.name,
    key_label: notes.key_label ?? agentMark()?.token_label,
    // A collection action (an import, a bulk change) is posted to the Table's own address.
    kind: call.kind === 'save' && notes.operation ? 'action' : call.kind,
    outcome: status >= 500 ? 'error' : status >= 400 ? 'refused' : 'ok',
    ref_table: notes.ref_table ?? call.ref_table,
    ref_row: notes.ref_row ?? (notes.ref_table === undefined ? call.ref_row : undefined),
    operation: notes.operation ?? call.operation,
    message: threw ? 'Internal server error' : told.message,
    error_type: threw ? 'InternalError' : told.type,
    http_status: status,
    duration_ms: performance.now() - started,
    method: c.req.method,
    path,
    started_from: outer?.id ?? (startedFrom && STARTED_FROM.test(startedFrom) ? startedFrom : null),
    started_by: startedBy(c.req.header(STARTED_BY_HEADER)),
    started_label: decoded(c.req.header(STARTED_LABEL_HEADER)),
    page: pagePath(c.req.header(PAGE_HEADER)),
  })
  if (threw) throw threw
  c.res.headers.set(REQUEST_ID_HEADER, notes.id)
}

const clicksSchema = z.object({
  clicks: z.array(z.object({
    id: z.string().regex(STARTED_FROM),
    by: z.enum(STARTED_BY),
    label: z.string().max(LABEL_MAX),
    page: z.string().max(500),
    at: z.number(),
  })).min(1).max(50),
})
// A batch can arrive a little late (a closing tab); a time wilder than this is taken as now.
const CLICK_MAX_AGE_MS = 10 * 60_000

/** The clicks a page reports: a button, a link or a tab the person used, whether or not it caused a call.
 *  The browser's word, kept as kind `click`; who made them is the session's, never the page's, to say. */
export async function recordPageClicks(caller: { row_id: string; full_name?: string | null }, body: unknown): Promise<number> {
  const parsed = clicksSchema.safeParse(body)
  if (!parsed.success) throw new AppError('ValidationError', 'Expected { clicks: [{ id, by, label, page, at }] } (max 50)')
  const now = Date.now()
  for (const click of parsed.data.clicks)
    await write({
      row_id: newId(),
      started_at: new Date(click.at > now || click.at < now - CLICK_MAX_AGE_MS ? now : click.at),
      person: caller.row_id,
      person_name: caller.full_name,
      kind: 'click',
      outcome: 'ok',
      duration_ms: 0,
      started_from: click.id,
      started_by: click.by,
      started_label: click.label,
      page: pagePath(click.page),
    })
  return parsed.data.clicks.length
}

/** A job's attempt, beside its Job Execution row: jobs change data too, and nobody clicked. */
export async function recordJobRun(run: { job: string; method: string; outcome: 'success' | 'error' | 'refused'; startedAt: Date; durationMs: number; error?: string; result?: string }): Promise<void> {
  await write({
    row_id: newId(),
    started_at: run.startedAt,
    kind: 'job',
    outcome: run.outcome === 'success' ? 'ok' : run.outcome,
    operation: run.method,
    message: run.outcome === 'error' ? run.error : run.outcome === 'refused' ? run.result : null,
    duration_ms: run.durationMs,
    started_from: run.job,
  })
}

/** Remove the rows past their time; answers how many went. */
export async function purgeRequestLog(): Promise<number> {
  const gone = await sql`
    delete from request_log
    where started_at < now() - make_interval(days => ${RETENTION_DAYS})
       or (started_at < now() - make_interval(days => ${READ_RETENTION_DAYS}) and outcome = 'ok' and kind in ${sql(PASSING_KINDS)})`
  return gone.count
}
