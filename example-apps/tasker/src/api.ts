// Tasker's calls into the platform: Shop Floor's app client (#1536, #1572), named for Tasker. The version header and
// the refusals are the client's; this file keeps the pages' own names for what they call.
import { appClient } from '@featherbase/shop-floor/app-client'
import { version } from '../package.json'

export { ApiError } from '@featherbase/shop-floor/app-client'

const tasker = appClient('tasker', version, { storedSignIn: true })

/** The signed-in person as whoami answered at boot (main.tsx), their own name included. */
export function getSessionUser(): { row_id: string; full_name?: string | null } | null {
  return JSON.parse(localStorage.getItem('fc_user') ?? 'null')
}

export const api = {
  get: <T>(path: string) => tasker.request<T>(path),
  post: <T>(path: string, body: unknown) => tasker.request<T>(path, { method: 'POST', body }),
  patch: <T>(path: string, body: unknown) => tasker.request<T>(path, { method: 'PATCH', body }),
  put: <T>(path: string, body: unknown) => tasker.request<T>(path, { method: 'PUT', body }),
}
export function listResource<T>(table: string, params: {
  fields?: string[]; filters?: unknown[]; order_by?: string; limit_page_length?: number; limit_start?: number
} = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params))
    query.set(key, Array.isArray(value) ? JSON.stringify(value) : String(value))
  return api.get<{ data: T[]; total: number }>(`/api/table/${encodeURIComponent(table)}?${query}`)
}

/** Uploads a private file onto the task or issue it belongs to and returns its address.
 * Whoever may change that row may attach it; whoever can open the row can open it. */
export const uploadRowFile = (file: File, table: 'tasker.task' | 'tasker.issue', row: string): Promise<string> =>
  tasker.table(table).uploadPrivate(file, row)

/** Load each page through the same permission-filtered list interface. */
export async function listAllResources<T>(table: string, params: Parameters<typeof listResource>[1] = {}) {
  const rows: T[] = []
  let total = 0
  do {
    const page = await listResource<T>(table, { ...params, limit_start: rows.length })
    rows.push(...page.data)
    total = page.total
    if (!page.data.length) break
  } while (rows.length < total)
  return { data: rows, total }
}
