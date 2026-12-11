// #1536: how an app's page talks to the platform, written once. Every app used to keep its own copy: the version
// header, the error shape, its declared reads and actions, another app at the version the instance runs, and what
// View as asks of a page. No imports, so a page that only needs this loads nothing else of Shop Floor.
//
//   const orders = appClient('orders', version)            // version: the app's own package.json
//   const open = await orders.read<Order[]>('open_orders')
//   await orders.act('ship', { order })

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
}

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
export function appClient(app: string, version: string): AppClient {
  const headers = { 'X-Featherbase-App-Version': `${app}@${version}` } as const
  async function post<T>(kind: 'app_reads' | 'app_actions', name: string, body: Record<string, unknown>, failed: string): Promise<T> {
    const response = await fetch(`/api/${kind}/${app}/${encodeURIComponent(name)}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    })
    const answer = await response.json().catch(() => ({})) as Refusal & { result?: T }
    reloadIfViewAsEnded(response.status, answer)
    if (!response.ok) throw new ApiError(answer.error?.message ?? failed, response.status)
    return answer.result as T
  }
  return {
    headers,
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
