import type { RowPersonLabel } from '@featherbase/shop-floor'
import { version } from '../package.json'
import { NO_PLACES } from './scoped'

/** A person named on a row, as POST /api/row_people answers (#1496): name, label, whether the viewer may open them,
 *  and the tester when a tester acting as them put them there. Drawn with RowPersonLabel. */
export type RowPerson = Parameters<typeof RowPersonLabel>[0]['person']
/** POST /api/row_people's answer: row id → person column → who. */
export type RowPeople = Record<string, Record<string, RowPerson>>

export class ApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message) }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Featherbase-App-Version': `forecasting@${version}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(result.error?.message ?? 'Request failed', response.status)
  return result as T
}

/** One of the app's read operations (server.ts reads), as the signed-in person. */
export async function readOp<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  return (await request<{ result: T }>(`/api/app_reads/forecasting/${encodeURIComponent(name)}`, 'POST', { payload })).result
}

/** How many rows of a Table hold each value of `field`, among the rows the person may read: one call, however many rows. */
export async function countBy(table: string, field: string, filters: Filter[]): Promise<{ label: string; value: number }[]> {
  return (await request<{ data: { label: string; value: number }[] }>('/api/dashboard/chart', 'POST', { table, group_by: field, filters })).data
}

/** Every row of a Table, page by page. */
export async function listAll<T>(table: string, fields: string[]): Promise<T[]> {
  const page = (start: number) => request<{ data: T[]; total: number }>(`/api/table/${encodeURIComponent(table)}?${new URLSearchParams({
    fields: JSON.stringify(['row_id', 'updated_at', ...fields]), limit_page_length: '500', limit_start: String(start), order_by: 'row_id asc' })}`)
  const first = await page(0)
  const rows: T[] = [...first.data]
  // A large Table (a Run's 13,000 lines) is read six pages at a time, in row order so pages neither skip nor repeat.
  const starts: number[] = []
  for (let s = rows.length; first.data.length && s < first.total; s += 500) starts.push(s)
  for (let i = 0; i < starts.length; i += 6) for (const p of await Promise.all(starts.slice(i, i + 6).map(page))) rows.push(...p.data)
  return rows
}

/** Who is named on rows of a Table (#1498): for each row, each of `columns` (created_by, or a Link to Person) as the
 *  platform labels them, with the Act as mark. One call per Table per page load; the platform answers 500 rows at a
 *  time, so a longer list goes in parts. Rows or columns the viewer may not read are left out. */
export async function rowPeople(table: string, rows: string[], columns: string[]): Promise<RowPeople> {
  const out: RowPeople = {}
  for (let i = 0; i < rows.length; i += 500) Object.assign(out, await request<RowPeople>('/api/row_people', 'POST', { table, rows: rows.slice(i, i + 500), columns }))
  return out
}

export const saveRow = (table: string, row: Record<string, unknown>) => request<Record<string, unknown>>('/api/save_row', 'POST', { table, row })
/** Retires a row (#859): it stays, named wherever it was used, and is no longer offered. Says why. */
export const retireRow = (table: string, rowId: string, reason: string) =>
  request<Record<string, unknown>>(`/api/table/${encodeURIComponent(table)}/${encodeURIComponent(rowId)}:retire`, 'POST', { reason })

type Filter = [string, string, unknown]
/** The rows of a Table that match the filters, page by page (the Team Leader screen reads one section, never a whole Run).
 *  Retired rows are left out unless `withRetired`. */
export async function listWhere<T>(table: string, fields: string[], filters: Filter[], orderBy = 'row_id asc', { withRetired = false } = {}): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const page = await request<{ data: T[] }>(`/api/table/${encodeURIComponent(table)}?${new URLSearchParams({
      fields: JSON.stringify(['row_id', 'updated_at', ...fields]), filters: JSON.stringify(filters), limit_page_length: '500', limit_start: String(rows.length), order_by: orderBy,
      ...(withRetired ? { with_retired: 'true' } : {}) })}`)
    rows.push(...page.data)
    if (page.data.length < 500) return rows
  }
}
/** The rows of a Table that match the filters, eight pages at a time (the managers' pages read many stores' lines:
 *  a region is some 18,000 subcategories and five sales windows each). The first page says how many there are. */
export async function listWhereAll<T>(table: string, fields: string[], filters: Filter[]): Promise<T[]> {
  const page = (start: number) => request<{ data: T[]; total: number }>(`/api/table/${encodeURIComponent(table)}?${new URLSearchParams({
    fields: JSON.stringify(['row_id', ...fields]), filters: JSON.stringify(filters), limit_page_length: '500', limit_start: String(start), order_by: 'row_id asc' })}`)
  const first = await page(0)
  const rows: T[] = [...first.data]
  const starts: number[] = []
  for (let s = rows.length; first.data.length && s < first.total; s += 500) starts.push(s)
  for (let i = 0; i < starts.length; i += 8) for (const p of await Promise.all(starts.slice(i, i + 8).map(page))) rows.push(...p.data)
  return rows
}
// ---- #1454: the reads scoped by the org chart (server.ts `copy` and `review`, scoped.ts) ------------------------

/** Whether a read was refused because the person may not read Forecasting's data at all. */
export const refusedAccess = (e: unknown) => (e as { status?: number } | null)?.status === 403 || (e instanceof Error && e.message.includes(NO_PLACES))

/** A read-only copy's rows that the person may see, matching `filters`: the platform keeps them to the person's
 *  places on the org chart (#1454), on this ordinary Table read. */
export const listCopy = <T>(table: string, fields: string[], filters: Filter[]): Promise<T[]> => listWhereAll<T>(table, fields, filters)
/** A review Table's rows (answers, changes, questions, day explanations) the person may see: within their places,
 *  and the rows they wrote (#1454). `_subTables` is kept for the callers; a Sub-table's rows are read by the parent. */
export const listReview = <T>(table: string, fields: string[], filters: Filter[], orderBy = 'row_id asc', _subTables: string[] = []): Promise<T[]> =>
  listWhere<T>(table, fields, filters, orderBy)

/** One row, with its sub-table rows. */
export async function getRow<T>(table: string, rowId: string): Promise<T> {
  const r = await request<{ data?: T } & T>(`/api/table/${encodeURIComponent(table)}/${encodeURIComponent(rowId)}`)
  return (r.data ?? r) as T
}
