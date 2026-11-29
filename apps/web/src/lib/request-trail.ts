// #1468: tie a click to the server calls it causes. Every `/api` call the
// page makes carries an id for what the person last did (a click, a key press
// that submits, going back, or opening the page) and the page's path. The
// Request Log keeps both, so one id finds a click's calls and their results.
// Installed by both page entries, as deploy-wait is: the platform's (main.tsx)
// and the shared bar every app page loads (bar/main.tsx), so no app changes.
import { PAGE_HEADER, STARTED_FROM_HEADER } from 'shared'

type Fetch = typeof globalThis.fetch

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** `base`, except that a same-site `/api/...` request says what it started from and which page made it. */
export function trailRequests(base: Fetch, startedFrom: () => string, page: () => string = () => window.location.pathname): Fetch {
  return function fetchWithTrail(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return base(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set(STARTED_FROM_HEADER, startedFrom())
    headers.set(PAGE_HEADER, page())
    return base(input, { ...init, headers })
  }
}

const INSTALLED = Symbol.for('featherbase.request-trail')
const SUBMITTING_KEYS = new Set(['Enter', ' '])

/** Wrap the page's fetch (once). A new id begins with each thing the person does. */
export function installRequestTrail(win: Window & typeof globalThis, doc: Document): void {
  const marked = win as unknown as Record<symbol, boolean>
  if (marked[INSTALLED]) return
  marked[INSTALLED] = true
  let id = newId()
  const begin = () => { id = newId() }
  // Capture phase: the id is new before any handler of the click sends a request.
  doc.addEventListener('pointerdown', begin, true)
  doc.addEventListener('submit', begin, true)
  doc.addEventListener('keydown', (event) => { if (SUBMITTING_KEYS.has(event.key)) begin() }, true)
  win.addEventListener('popstate', begin)
  win.fetch = trailRequests(win.fetch.bind(win), () => id, () => win.location.pathname)
}
