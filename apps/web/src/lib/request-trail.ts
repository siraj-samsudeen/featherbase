// #1468: tie what a person does to the server calls it causes. Every `/api`
// call the page makes says what started it: an id, what the person did (a
// click, a key press, typing, a hover, opening the page, going back, or
// nothing: the page asking by itself), the name of the control they did it
// on, and the page's path. The Request Log keeps them, so one id finds a
// click, its calls and their results. A click on a button, a link or a tab is
// also reported by itself, since many cause no call (a Cancel, a tab whose
// data is already loaded).
//
// Never sent: anything typed into a field. A field is named by its label.
// Installed by both page entries, as deploy-wait is: the platform's (main.tsx)
// and the shared bar every app page loads (bar/main.tsx), so no app changes.
import { PAGE_HEADER, REQUEST_TRAIL_PATH, STARTED_BY_HEADER, STARTED_FROM_HEADER, STARTED_LABEL_HEADER, type StartedBy, type TrailClick } from 'shared'

type Fetch = typeof globalThis.fetch

/** What the calls being made now started from. */
export interface Origin { id: string; by: StartedBy; label: string }

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** `base`, except that a same-site `/api/...` request says what it started from and which page made it.
 *  `settled` is told when such a request ends, so a chain of calls stays with what began it. */
export function trailRequests(base: Fetch, origin: () => Origin, page: () => string = () => window.location.pathname, settled: () => void = () => {}): Fetch {
  return async function fetchWithTrail(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return base(input, init)
    const from = origin()
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set(STARTED_FROM_HEADER, from.id)
    headers.set(STARTED_BY_HEADER, from.by)
    // A header holds Latin-1 only; a name on the page can be in any script.
    if (from.label) headers.set(STARTED_LABEL_HEADER, encodeURIComponent(from.label))
    headers.set(PAGE_HEADER, page())
    try {
      return await base(input, { ...init, headers })
    } finally {
      settled()
    }
  }
}

const LABEL_MAX = 120
const CONTROLS = 'a[href], button, summary, [role="button"], [role="tab"], [role="menuitem"], [role="link"]'
const FIELDS = 'input, textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"]'
const tidy = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX)

/** The button, link or tab an event happened on, through any shadow root (the shared bar draws in one). */
function controlOf(event: Event): Element | null {
  for (const node of event.composedPath()) if (node instanceof Element && node.matches(CONTROLS)) return node
  return null
}

function fieldOf(event: Event): Element | null {
  const target = event.composedPath()[0]
  return target instanceof Element && target.matches(FIELDS) ? target : null
}

/** A control by what it is and its name on the page: `button: Save`, `tab: Activity`, `link: North store`. */
export function controlName(element: Element): string {
  const role = element.getAttribute('role') ?? (element.matches('a[href]') ? 'link' : element.tagName === 'SUMMARY' ? 'section' : 'button')
  return tidy(`${role}: ${tidy(element.getAttribute('aria-label')) || tidy(element.textContent) || tidy(element.getAttribute('title'))}`)
}

/** A field by its label, never by what it holds. */
export function fieldName(element: Element): string {
  const labelled = element.id ? element.ownerDocument.querySelector(`label[for="${CSS.escape(element.id)}"]`)?.textContent : null
  return tidy(`field: ${tidy(element.getAttribute('aria-label')) || tidy(labelled) || tidy(element.closest('label')?.textContent)
    || tidy(element.getAttribute('placeholder')) || tidy(element.getAttribute('name'))}`)
}

export interface TrailOptions {
  /** A call made this long after the last thing the person did, or the last call it caused, is the page's own. */
  quietMs?: number
  /** However its calls chain, nothing a person did is still causing calls after this. */
  chainMs?: number
  /** A hover takes over from a click only once the click is this old. */
  hoverAfterMs?: number
  /** Clicks are sent together this long after the first of a batch. */
  reportAfterMs?: number
  now?: () => number
}

const INSTALLED = Symbol.for('featherbase.request-trail')
const TOKEN_KEY = 'fc_token'

/** Wrap the page's fetch (once), and report its clicks. A new id begins with each thing the person does. */
export function installRequestTrail(win: Window & typeof globalThis, doc: Document, options: TrailOptions = {}): void {
  const marked = win as unknown as Record<symbol, boolean>
  if (marked[INSTALLED]) return
  marked[INSTALLED] = true
  const { quietMs = 2000, chainMs = 30_000, hoverAfterMs = 1000, reportAfterMs = 2000, now = () => Date.now() } = options
  const base = win.fetch.bind(win)

  let origin: Origin = { id: newId(), by: 'page', label: '' }
  let began = now()
  let active = began
  const begin = (by: StartedBy, label = ''): Origin => {
    origin = { id: newId(), by, label }
    began = active = now()
    return origin
  }

  // ---- the clicks themselves, sent in batches -------------------------------
  let waiting: TrailClick[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const send = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!waiting.length) return
    const clicks = waiting.splice(0, 50)
    const token = win.localStorage.getItem(TOKEN_KEY)
    // The page's own report: it must never fail or delay what the person is doing.
    void base(REQUEST_TRAIL_PATH, {
      method: 'POST', keepalive: true, credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ clicks }),
    }).catch(() => {})
    if (waiting.length) timer = setTimeout(send, reportAfterMs)
  }
  const report = (from: Origin) => {
    waiting.push({ id: from.id, by: from.by, label: from.label, page: win.location.pathname, at: now() })
    timer ??= setTimeout(send, reportAfterMs)
  }

  // ---- what the person does ---------------------------------------------------
  // Capture phase: the id is new before any handler of the click sends a request.
  doc.addEventListener('pointerdown', (event) => {
    const control = controlOf(event)
    const from = begin('click', control ? controlName(control) : '')
    if (control) report(from)
  }, true)
  // A button or link worked from the keyboard clicks without a pointer (detail 0).
  doc.addEventListener('click', (event) => {
    const control = event.detail === 0 ? controlOf(event) : null
    if (control) report(begin('key', controlName(control)))
  }, true)
  // Enter in a field submits; on a button or link it arrives as the click above.
  doc.addEventListener('keydown', (event) => {
    const field = event.key === 'Enter' ? fieldOf(event) : null
    if (field) begin('key', fieldName(field))
  }, true)
  // Typing in one field is one thing done, however many letters and calls it takes.
  doc.addEventListener('input', (event) => {
    const field = fieldOf(event)
    if (!field) return
    const label = fieldName(field)
    if (origin.by === 'typing' && origin.label === label && now() - active < quietMs) active = now()
    else begin('typing', label)
  }, true)
  // Resting on a link or a button can fetch a preview. A click still at work keeps its calls.
  doc.addEventListener('pointerover', (event) => {
    const control = controlOf(event)
    if (!control) return
    const label = controlName(control)
    if (origin.by === 'hover' && origin.label === label) return
    if (origin.by === 'hover' || origin.by === 'background' || origin.by === 'page' || now() - began > hoverAfterMs) begin('hover', label)
  }, true)
  win.addEventListener('popstate', () => { begin('back') })
  // A closing or hidden page sends what it still holds.
  win.addEventListener('pagehide', send)

  // ---- the calls ----------------------------------------------------------------
  const current = (): Origin => {
    const at = now()
    // Nobody did anything lately and no call of theirs just ended, or their chain has run its time:
    // the page is asking by itself.
    if (at - active > quietMs || (origin.by !== 'background' && at - began > chainMs)) begin('background')
    return origin
  }
  win.fetch = trailRequests(base, current, () => win.location.pathname, () => { active = now() })
}
