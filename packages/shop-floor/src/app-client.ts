// #1536: how an app's page talks to the platform, written once. Every app used to keep its own copy: the version
// header, the error shape, its declared reads and actions, another app at the version the instance runs, and what
// View as asks of a page. No imports, so a page that only needs this loads nothing else of Shop Floor.
//
//   const orders = appClient('orders', version)            // version: the app's own package.json
//   const open = await orders.read<Order[]>('open_orders')
//   await orders.act('ship', { order })
//   const lines = await orders.table('orders.order_line').rows<Line>(['qty'], { filters: [['order', '=', order]] })

export class ApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message) }
}

/** The platform's bar marks the page while a tester views as someone (#1222). */
export const VIEWING_AS_ATTRIBUTE = 'data-featherbase-viewing-as'
export const viewingAs = () => typeof document !== 'undefined' && document.documentElement.hasAttribute(VIEWING_AS_ATTRIBUTE)
export const VIEWING_ONLY = 'You are viewing as someone else: this is for looking only. Exit View as to make changes.'

export interface AppClient {
  /** Every call for one of the app's own Tables names the version the page was built at, or the platform answers
   *  409 once the app has been upgraded. For the page's own fetches of platform routes. */
  readonly headers: { readonly 'X-Featherbase-App-Version': string }
  /** One of the app's declared reads, as the signed-in person (the session cookie rides along on the same origin). */
  read<T>(name: string, payload?: Record<string, unknown>): Promise<T>
  /** One of the app's declared actions. A fresh key per call: a retry after a lost answer is the person pressing the
   *  button again, and the rules refuse a repeat. A page that retries by itself keeps its `key` and sends it again. */
  act<T>(name: string, payload: Record<string, unknown>, options?: { key?: string }): Promise<T>
  /** What the platform says about this person and this app, for a "no access" message: whether they manage the
   *  instance and, if so, what instance health says the app lacks. Anything unreadable leaves a reader, or a manager
   *  with nothing known to be missing. */
  accessFacts(): Promise<{ manages: boolean; missing?: string[]; fix?: string | null }>
  /** A platform route this client has no name for (a row's PATCH, a person's saved settings): the same header,
   *  refusals and View as reload. Prefer `table(name)` where it has the call (#1572). */
  request<T>(path: string, options?: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT'; body?: unknown }): Promise<T>
  /** Who is signed in, as the platform says (row_id, roles, theme and so on): an app's first read (#1561). A lapsed
   *  sign-in is thrown with its status, which AppStart turns into signing in again. */
  signedIn<T = { row_id: string; roles: string[] }>(): Promise<T>
  /** One Table's rows, for a screen that reads and writes them itself (#1554). */
  table(name: string): AppTable
}

export type RowFilter = [column: string, operator: string, value: unknown]
/** POST /api/row_people's answer: row id → person column → who (drawn with RowPersonLabel). */
export type RowPeople<Person = unknown> = Record<string, Record<string, Person>>

export interface AppTable {
  /** Every row that matches, among those the person may read: the first page, then the rest by the total it names,
   *  eight pages at a time. `row_id` is always read; in row order unless `orderBy` says otherwise, and in the Table's
   *  own order when it is null; retired rows are left out unless `withRetired`. */
  rows<T>(fields: string[], options?: { filters?: RowFilter[]; orderBy?: string | null; withRetired?: boolean }): Promise<T[]>
  /** One row, with its sub-table rows. */
  row<T>(rowId: string): Promise<T>
  /** Creates the row, or saves it when it carries a row_id; the platform runs the Table's whole trigger chain. */
  save(row: Record<string, unknown>): Promise<Record<string, unknown>>
  /** Retires a row (#859): it stays, named wherever it was used, and is no longer offered. Says why. */
  retire(rowId: string, reason: string): Promise<Record<string, unknown>>
  /** Who is named on rows (#1498): for each row, each of `columns` (created_by, or a Link to Person) as the platform
   *  labels them. Rows or columns the viewer may not read are left out. */
  people<Person = unknown>(rows: string[], columns: string[]): Promise<RowPeople<Person>>
  /** The people who may be named on this Table's rows (its members), for a person picker (#1561). */
  members<Person = unknown>(): Promise<Person[]>
  /** Uploads a private file for this Table, onto `row` when it is named (whoever can open the row can open the
   *  file) or before its row exists; answers where the file is kept (#1561, #1572). */
  uploadPrivate(file: File, row?: string): Promise<string>
  /** How many rows hold each value of `field`, among the rows the person may read: one call, however many rows. */
  countBy(field: string, filters?: RowFilter[]): Promise<{ label: string; value: number }[]>
}

const PAGE = 500

type Refusal = { error?: { message?: string } }

/** #1222: the platform says a View as just ended; reload, so the page never shows two people at once. */
function reloadIfViewAsEnded(status: number, body: Refusal) {
  if (status === 409 && body.error?.message?.startsWith('View as has ended') && typeof location !== 'undefined') location.reload()
}

async function platformGet<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin' })
  if (!response.ok) throw new ApiError('Request failed', response.status)
  return await response.json() as T
}

/** The client for one app, at one version: `app@version` is what the platform checks each call against. */
export function appClient(app: string, version: string, { storedSignIn = false }: { storedSignIn?: boolean } = {}): AppClient {
  const headers = { 'X-Featherbase-App-Version': `${app}@${version}` } as const
  /** What every call carries. `storedSignIn` (#1561): the sign-in this browser tab stored (the Admin's own, `fc_token`)
   *  goes ahead of the cookie, as Tasker, Tickets and Equipment have always sent it, so the page stays one account's
   *  when the browser holds several. Dash and Forecasting go by the cookie alone. */
  const sent = (): Record<string, string> => {
    const token = storedSignIn && typeof localStorage !== 'undefined' ? localStorage.getItem('fc_token') : null
    return token ? { ...headers, Authorization: `Bearer ${token}` } : headers
  }
  async function post<T>(kind: 'app_reads' | 'app_actions', name: string, body: Record<string, unknown>, failed: string): Promise<T> {
    const response = await fetch(`/api/${kind}/${app}/${encodeURIComponent(name)}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...sent() }, body: JSON.stringify(body),
    })
    const answer = await response.json().catch(() => ({})) as Refusal & { result?: T }
    reloadIfViewAsEnded(response.status, answer)
    if (!response.ok) throw new ApiError(answer.error?.message ?? failed, response.status)
    return answer.result as T
  }
  /** A platform route called for one of the app's Tables: the same header, refusals and View as reload. */
  async function platform<T>(path: string, body?: unknown, method: string = body === undefined ? 'GET' : 'POST'): Promise<T> {
    const response = await fetch(path, { method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...sent() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const answer = await response.json().catch(() => ({})) as Refusal
    reloadIfViewAsEnded(response.status, answer)
    if (!response.ok) throw new ApiError(answer.error?.message ?? 'Request failed', response.status)
    return answer as T
  }
  function table(name: string): AppTable {
    const at = `/api/table/${encodeURIComponent(name)}`
    return {
      async rows<T>(fields: string[], { filters, orderBy = 'row_id asc', withRetired = false }: { filters?: RowFilter[]; orderBy?: string | null; withRetired?: boolean } = {}) {
        const page = (start: number) => platform<{ data: T[]; total?: number }>(`${at}?${new URLSearchParams({
          fields: JSON.stringify([...new Set(['row_id', ...fields])]), ...(filters ? { filters: JSON.stringify(filters) } : {}), limit_page_length: String(PAGE),
          limit_start: String(start), ...(orderBy ? { order_by: orderBy } : {}), ...(withRetired ? { with_retired: 'true' } : {}) })}`)
        const first = await page(0)
        const rows = [...first.data]
        const starts: number[] = []
        for (let s = rows.length; first.data.length && s < (first.total ?? 0); s += PAGE) starts.push(s)
        for (let i = 0; i < starts.length; i += 8) for (const p of await Promise.all(starts.slice(i, i + 8).map(page))) rows.push(...p.data)
        return rows
      },
      async row<T>(rowId: string) {
        const answer = await platform<{ data?: T } & T>(`${at}/${encodeURIComponent(rowId)}`)
        return (answer.data ?? answer) as T
      },
      save: row => platform('/api/save_row', { table: name, row }),
      retire: (rowId, reason) => platform(`${at}/${encodeURIComponent(rowId)}:retire`, { reason }),
      async people<Person>(rows: string[], columns: string[]) {
        const out: RowPeople<Person> = {}
        for (let i = 0; i < rows.length; i += PAGE) Object.assign(out, await platform<RowPeople<Person>>('/api/row_people', { table: name, rows: rows.slice(i, i + PAGE), columns }))
        return out
      },
      members: async <Person>() => (await platform<{ data: Person[] }>(`/api/table_members/${encodeURIComponent(name)}`)).data,
      async uploadPrivate(file, row) {
        const form = new FormData()
        form.set('file', file)
        form.set('is_private', '1')
        form.set('ref_table', name)
        if (row) form.set('ref_name', row)
        // no Content-Type: the browser writes the form's own, with its boundary
        const response = await fetch('/api/upload_file', { method: 'POST', credentials: 'same-origin', headers: sent(), body: form })
        const answer = await response.json().catch(() => ({})) as Refusal & { file_url?: string }
        if (!response.ok) throw new ApiError(answer.error?.message ?? 'Could not upload the file', response.status)
        return String(answer.file_url)
      },
      countBy: async (field, filters = []) => (await platform<{ data: { label: string; value: number }[] }>('/api/dashboard/chart', { table: name, group_by: field, filters })).data,
    }
  }
  return {
    headers,
    table,
    request: (path, { method, body } = {}) => platform(path, body, method),
    signedIn: () => platform('/api/whoami'),
    read: (name, payload = {}) => post('app_reads', name, { payload }, 'Request failed'),
    async act(name, payload, { key = crypto.randomUUID() } = {}) {
      // #1222: while a tester views as someone, the page is for looking only.
      if (viewingAs()) throw new ApiError(VIEWING_ONLY, 403)
      return post('app_actions', name, { idempotencyKey: key, payload }, 'That did not go through. Try again.')
    },
    async accessFacts() {
      const me = await platformGet<{ capabilities?: { manage?: boolean } }>('/api/whoami').catch(() => undefined)
      if (!me?.capabilities?.manage) return { manages: false }
      const health = await platformGet<{ checks: { key: string; missing?: string[]; fix?: string | null }[] }>('/api/instance-health').catch(() => undefined)
      const check = health?.checks.find(c => c.key === `app-setup:${app}`)
      return { manages: true, missing: check?.missing, fix: check?.fix ?? null }
    },
  }
}

/** #1559: how many places the instance's org chart gives the signed-in person (under View as, the person viewed).
 *  An app whose Tables are read within a person's places asks this first: someone with none reads those Tables as
 *  empty, and the page says "you have no access", never "nothing is loaded yet". A failed answer is thrown. */
export const myPlaces = async (): Promise<number> => (await platformGet<{ places: number }>('/api/my_places')).places

/** #1240: another app on this instance, at the version the instance runs now (a browser must name the version of
 *  the app it calls). Null when that app isn't running here. */
export async function runningApp(app: string): Promise<AppClient | null> {
  const versions = await platformGet<unknown>('/api/runtime_app_versions').catch(() => [])
  const identity = Array.isArray(versions) ? versions.find((v): v is string => typeof v === 'string' && v.startsWith(`${app}@`)) : undefined
  return identity ? appClient(app, identity.slice(app.length + 1)) : null
}

/**
 * #1222, #1469: what the signed-in person is offered for another person: "Act as" when they may act as others,
 * "View as" when they may only view, null when neither (the platform answers for them, never for whom they view).
 * While they are acting, the bar's Switch person is the one way on.
 */
export async function viewAsOffer(): Promise<'Act as' | 'View as' | null> {
  const state = await platformGet<{ may?: boolean; mode?: string; viewing?: { acting?: boolean } | null }>('/api/view_as').catch(() => ({ may: false, mode: undefined, viewing: null }))
  if (state.may !== true || state.viewing?.acting) return null
  return state.mode === 'act' ? 'Act as' : 'View as'
}

/** #1222: view as `person` (#1469: or act as them, when the tester may); the page (and other tabs on this sign-in)
 *  reload to show what they see. */
export async function startViewAs(person: string, name: string): Promise<void> {
  const response = await fetch('/api/view_as/start', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person }) })
  const body = await response.json().catch(() => ({})) as Refusal
  if (!response.ok) throw new ApiError(body.error?.message ?? 'Could not view as them. Try again.', response.status)
  try {
    window.localStorage.setItem('featherbase.view-as.changed', String(Date.now()))
    // Whom the platform's pages are about now (apps/web lib/viewing-as.ts): every "me" is this person.
    window.localStorage.setItem('featherbase.viewing-as', JSON.stringify({ row_id: person, full_name: name }))
  } catch { /* private window: this tab only */ }
  // Land on the app's home: the page they started from may not be one this person can open.
  location.assign(location.pathname)
}
