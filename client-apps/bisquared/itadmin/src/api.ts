import { version } from '../package.json'

export class ApiError extends Error {
  constructor(message: string, readonly status?: number, readonly fields?: Record<string, string>) { super(message) }
}

function headers(json: boolean): Record<string, string> {
  const token = localStorage.getItem('fc_token')
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    'X-Featherbase-App-Version': `itadmin@${version}`,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const isForm = body instanceof FormData
  const response = await fetch(path, {
    method, credentials: 'same-origin', headers: headers(!isForm),
    ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) }),
  })
  const result = response.status === 204 ? {} : await response.json()
  if (!response.ok) throw new ApiError(result.error?.message ?? 'Request failed', response.status, result.error?.fields)
  return result as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown) => request<T>(path, 'POST', body),
  delete: <T>(path: string) => request<T>(path, 'DELETE'),
}

/** A column as the platform describes it: every screen here is drawn from these, never hand-written per Table. */
export type Column = {
  column_name: string
  label: string | null
  column_type: string
  reference_table: string | null
  choices: string | null
  reqd: boolean
  default_value: string | null
  read_only: boolean
  hidden: boolean
  in_list_view: boolean
}

export type TableMeta = {
  name: string
  label: string | null
  title_column: string | null
  columns: Column[]
  readable_columns: string[]
  creatable_columns: string[]
}

export type Row = Record<string, unknown> & { row_id: string }

const enc = encodeURIComponent

export const getMeta = (table: string) => api.get<TableMeta>(`/api/table/${enc(table)}:meta`)

export async function listRows(table: string, fields: string[]): Promise<Row[]> {
  const rows: Row[] = []
  for (;;) {
    const query = new URLSearchParams({ fields: JSON.stringify(['row_id', ...fields]), limit_page_length: '500', limit_start: String(rows.length) })
    const page = await api.get<{ data: Row[]; total: number }>(`/api/table/${enc(table)}?${query}`)
    rows.push(...page.data)
    if (!page.data.length || rows.length >= page.total) return rows
  }
}

export const getRow = (table: string, rowId: string) => api.get<Row>(`/api/table/${enc(table)}/${enc(rowId)}`)
export const saveRow = (table: string, row: Record<string, unknown>) => api.post<Row>('/api/save_row', { table, row })
/** Uploads a file onto a saved row, kept private: only people who may read the row can open it. Answers its address. */
export async function uploadFile(table: string, rowId: string, file: File): Promise<string> {
  const form = new FormData()
  form.append('file', file)
  form.append('is_private', '1')
  form.append('ref_table', table)
  form.append('ref_name', rowId)
  return (await request<{ file_url: string }>('/api/upload_file', 'POST', form)).file_url
}
/** An app's row is deleted only as last loaded: a change since then refuses it. */
export const deleteRow = (table: string, row: Row) =>
  api.delete(`/api/table/${enc(table)}/${enc(row.row_id)}?updated_at=${enc(String(row.updated_at))}`)

/** Columns a person fills in: not layout breaks, not hidden. */
export const fieldColumns = (meta: TableMeta) =>
  meta.columns.filter(c => !c.hidden && c.column_type !== 'Section Break' && c.column_type !== 'Column Break')
