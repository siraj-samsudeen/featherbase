// What the report page shows, decided from what its two reads answered. Kept apart from the
// React code so it can be tested.
export type Answer<T> = { ok: true; value: T } | { ok: false; status?: number }
type Embed = { frame?: string; not_set_up?: boolean; unreachable?: boolean; too_large?: boolean; refused?: string; ready_signal?: boolean }

/** Where the Dive is served from (featherbase.json's `frameOrigins`), and the message it posts once it has drawn (B7). */
export const DIVE_ORIGIN = 'https://embed-motherduck.com'
export const DIVE_READY_MESSAGE = 'dash:dive-ready'
/** #1141: the name Dives published before #966's rename still post. */
export const LEGACY_DIVE_READY_MESSAGE = 'feather-dash:dive-ready'
const READY_MESSAGES: readonly unknown[] = [DIVE_READY_MESSAGE, LEGACY_DIVE_READY_MESSAGE]
type ReportState = { state: string }

export type View =
  | { kind: 'opening' }
  | { kind: 'dive'; src: string }
  | { kind: 'empty'; why: 'whole_stores_only' }
  /** #1423: refused for a reason the reader is told: nothing set up for them yet, or the report itself not set up. */
  | { kind: 'refused'; why: 'no_reach' | 'report_not_set_up' }
  | { kind: 'no_access' }
  | { kind: 'signed_out' }
  | { kind: 'failed' }
  /** #1391: a read got no answer at all (it failed on the way, or ran out of time): the connection, not the report. */
  | { kind: 'offline' }
  /** #1269: MotherDuck refused the reader's reach as too large to open the Dive with. */
  | { kind: 'too_large' }

const refusedBy = (answer: Answer<unknown> | undefined, status: number) => answer?.ok === false && answer.status === status
/** No answer at all: the request failed before any server answered, or ran out of time. */
const unanswered = (answer: Answer<unknown> | undefined) => answer?.ok === false && answer.status === undefined

/**
 * The Dive is the report. The `report` read says whether it can open for the reader; when the
 * Dive can't load, the page says the report couldn't open (#1366: there is no quick view).
 */
export function pageView({ embed, report, frameFailed = false, timedOut = false, diveReady = false }: {
  embed: Answer<Embed> | undefined
  report: Answer<ReportState> | undefined
  /** The Dive's frame errored: the report couldn't open, for good. */
  frameFailed?: boolean
  /** DIVE_READY_TIMEOUT_MS has passed without the Dive being up (#1143). */
  timedOut?: boolean
  /** The Dive is up; past the deadline, it takes over from "couldn't open". */
  diveReady?: boolean
}): View {
  if (refusedBy(embed, 401) || refusedBy(report, 401)) return { kind: 'signed_out' }
  if (refusedBy(embed, 403) || refusedBy(report, 403)) return { kind: 'no_access' }
  // #1423: a refusal, from the report read or the session's, says why; never "couldn't open".
  const reportState = report?.ok ? report.value.state : undefined
  const refused = (embed?.ok ? embed.value.refused : undefined)
  for (const state of [reportState, refused]) {
    if (state === 'no_access' || state === 'not_your_store') return { kind: 'no_access' }
    if (state === 'no_reach' || state === 'report_not_set_up') return { kind: 'refused', why: state }
    if (state === 'whole_stores_only') return { kind: 'empty', why: state }
  }
  if (embed?.ok && embed.value.frame && !frameFailed && (!timedOut || diveReady)) return { kind: 'dive', src: embed.value.frame }
  // Past the deadline the session request counts as failed, answered or not.
  if ((!embed && !frameFailed && !timedOut) || !report) return { kind: 'opening' }
  // #1269: where the page would say only "couldn't open", it says why when MotherDuck refused the reach as too large.
  if (embed?.ok && embed.value.too_large) return { kind: 'too_large' }
  // #1391: a read that got no answer, or a session request still unanswered at the deadline, is the
  // connection; an answer that refuses, or MotherDuck's error, is the report.
  return unanswered(report) || unanswered(embed) || (timedOut && !embed) ? { kind: 'offline' } : { kind: 'failed' }
}

/** What the platform tells a person about their own rights and this app's setup. */
export type AccessFacts = {
  /** whoami's `capabilities.manage`: this person can manage the instance. */
  manages: boolean
  /** What this app lacks, from instance health; undefined when that couldn't be read. */
  missing?: string[]
  /** How to fix it, when instance health says. */
  fix?: string | null
  /** The page is served from this machine. */
  local: boolean
}
export type NoAccessHelp =
  | { kind: 'reader' }
  /** A manager: the app lacks these. `command` is the next step on a developer's machine. */
  | { kind: 'not_set_up'; missing: string[]; fix: string | null; command: string | null }
  /** A manager, on a set-up app: it opens only for people who cover a store. */
  | { kind: 'manager_no_store'; command: string | null }

/** The command that makes the report work on a developer's machine. */
export const MADE_UP_DATA_COMMAND = 'pnpm dev jeyarama/dash --made-up-data'

/**
 * Why the report refused, for the person reading it. A store reader keeps "ask your Store
 * Manager". Someone who can manage the instance is told the true reason and what to do: they
 * are refused too (the report opens only for its roles), but no Store Manager can help them.
 */
export function noAccessHelp({ manages, missing, fix = null, local }: AccessFacts): NoAccessHelp {
  if (!manages) return { kind: 'reader' }
  const command = local ? MADE_UP_DATA_COMMAND : null
  if (missing?.length) return { kind: 'not_set_up', missing, fix, command }
  return { kind: 'manager_no_store', command }
}

/** How long the page waits for the bar to choose a store before opening without one (a reader the bar offers none). */
export const BAR_STORE_WAIT_MS = 2_000

/**
 * Opens the report once per load: with the store in the address, at once; otherwise with the
 * store the bar writes in (its first option), or with none after BAR_STORE_WAIT_MS when the bar
 * offers nothing. Every later choice opens again. `listen` answers an unsubscribe.
 */
/** How long the check of a store named in the address may take before the page offers Try again. */
export const STORE_CHECK_TIMEOUT_MS = 10_000

/**
 * The one guard for the page's async steps (Codex rounds 7, 10, 14, 15): every step that can
 * change what is shown captures a generation when it starts, and acts only while it is still
 * current. A new attempt (`bump`: a store change, Try again) or `dispose` (unmount, a superseded
 * instance) makes every older callback, answer and timer a no-op; timers are cleared on both,
 * and none is created after disposal.
 */
export function generations() {
  let current = 0
  let disposed = false
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const alive = (token: number) => !disposed && token === current
  const clearAll = () => { for (const t of timers) clearTimeout(t); timers.clear() }
  return {
    bump(): number { clearAll(); return ++current },
    alive,
    /** A timer for `token`'s attempt: fires only while it is current. */
    after(token: number, ms: number, fire: () => void) {
      if (disposed) return undefined
      const timer = setTimeout(() => { timers.delete(timer); if (alive(token)) fire() }, ms)
      timers.add(timer)
      return timer
    },
    /** Is any timer of the current attempt still to fire (a deadline running)? */
    running: () => timers.size > 0,
    cancel(timer: ReturnType<typeof setTimeout> | undefined) { if (timer !== undefined) { clearTimeout(timer); timers.delete(timer) } },
    /** An answer for `token`'s attempt: acted on only while it is current, success or failure. */
    settle<T>(token: number, promise: Promise<T>, ok: (value: T) => void, failed?: (error: unknown) => void) {
      promise.then(value => { if (alive(token)) ok(value) }, error => { if (alive(token)) failed?.(error) })
    },
    dispose() { disposed = true; current++; clearAll() },
  }
}

export function firstStore(inAddress: string | undefined, listen: (onStore: (store: string) => void) => () => void,
  open: (store?: string) => void, waitMs = BAR_STORE_WAIT_MS, isMine?: (store: string) => Promise<boolean>,
  onCheckTimeout: () => void = () => {}, checkTimeoutMs = STORE_CHECK_TIMEOUT_MS) {
  const guard = generations()
  const token = guard.bump()
  let opened = false
  let waiting: ReturnType<typeof setTimeout> | undefined
  let checking: ReturnType<typeof setTimeout> | undefined
  const openOnce = (store?: string) => {
    if (!guard.alive(token)) return
    guard.cancel(waiting)
    guard.cancel(checking)
    opened = true
    open(store)
  }
  const stop = listen(store => openOnce(store))
  const wait = () => { waiting = guard.after(token, waitMs, () => { if (!opened) openOnce(undefined) }) }
  if (!inAddress) wait()
  else if (!isMine) openOnce(inAddress)
  else {
    // A store in the address is checked before anything is read, however long that takes: the
    // page never opens another store's figures while the bar and the address show this one.
    // One that isn't the reader's is never read: the bar corrects it (its first option), and
    // that choice opens the report; with no option at all, the page opens with none. A check
    // that fails opens the address's store, which the read itself then judges. A check that
    // takes longer than STORE_CHECK_TIMEOUT_MS offers Try again (never the default store), and
    // still opens the store if it answers later. A choice the reader makes meanwhile wins, and
    // nothing of a disposed instance (Try again starts a new one) acts at all.
    checking = guard.after(token, checkTimeoutMs, () => { if (!opened) onCheckTimeout() })
    guard.settle(token, isMine(inAddress),
      mine => { if (opened) return; if (mine) openOnce(inAddress); else wait() },
      () => { if (!opened) openOnce(inAddress) })
  }
  return () => { guard.dispose(); stop() }
}

/** How long the `report` read has to answer; then it counts as failed and a late answer is ignored. */
export const REPORT_TIMEOUT_MS = 15_000

/** How long the Dive has, from the session request to its frame loading, before the page says it couldn't open. */
export const DIVE_READY_TIMEOUT_MS = 15_000

/**
 * #1483: what the page tells the server about a Dive that never said it was ready: the first
 * timeout (it then retries once by itself), and what the retry came to.
 */
export const DIVE_EVENTS = { timedOut: 'dive_timed_out', retryOpened: 'dive_retry_opened', retryFailed: 'dive_retry_failed' } as const

/** The views a deadline leaves the reader with no report and no reason: worth one more try. */
const UNOPENED: readonly View['kind'][] = ['opening', 'failed', 'offline']

/**
 * The page's one way to choose a store (Codex round 9): the store on show, repeated by the bar
 * or by Back/Forward, changes nothing (no reset, no new attempt), so a reset can never leave
 * the page waiting with nothing in flight. Any other store drops the previous store's answers at
 * once (`select`) and then sets the store, whose effect opens it.
 */
export function storeChooser(loader: { select(store: string, month?: string): void }, setStore: (store?: string) => void,
  month: () => string | undefined = () => undefined) {
  let chosen: { value?: string } | undefined
  return (value?: string) => {
    if (chosen && chosen.value === value) return
    chosen = { value }
    if (value) loader.select(value, month())
    setStore(value)
  }
}

/**
 * The page's one way to choose a month (#750), as `storeChooser` is for stores: the month on show,
 * repeated (the bar announces its first option on a page opened without one), changes nothing;
 * another drops the answers on show at once and sets the month, whose effect opens it.
 */
export function monthChooser(loader: { select(store: string, month?: string): void }, store: () => string | undefined,
  setMonth: (month: MonthChoice) => void, initial: MonthChoice = 'this') {
  let chosen = initial
  return (value: string) => {
    if (!isMonthChoice(value) || value === chosen) return
    chosen = value
    const on = store()
    if (on) loader.select(on, value)
    setMonth(value)
  }
}

/** A month choice as the address and the bar carry it (#750). */
export type MonthChoice = 'this' | 'last'
export const isMonthChoice = (value: unknown): value is MonthChoice => value === 'this' || value === 'last'

/**
 * What may be drawn for the store now chosen: a state published for any other store draws
 * nothing (defence in depth behind `select`, round 8).
 */
export function visibleState<S extends { store?: string; month?: string; embed: unknown; report: unknown; frameFailed: boolean; timedOut: boolean; diveReady: boolean }>(state: S, store: string | undefined,
  month?: string): S {
  return state.store === store && state.month === month ? state
    : { ...state, store, month, embed: undefined, report: undefined, frameFailed: false, timedOut: false, diveReady: false }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** An ISO day as DD-Mon-YYYY. */
export function shortDay(day: string | null): string {
  if (!day) return '—'
  const [y, m, d] = day.slice(0, 10).split('-')
  return `${d}-${MONTHS[Number(m) - 1]}-${y}`
}

/** What the page has heard so far for the store on show. */
export interface LoadState<R = unknown, E = Embed> {
  /** The store this state was opened for; rendering ignores a state of another store. */
  store?: string
  /** The month choice it was opened for (#750); rendering ignores a state of another month too. */
  month?: string
  embed: Answer<E> | undefined
  report: Answer<R> | undefined
  /** The Dive's frame errored: couldn't open, for good. */
  frameFailed: boolean
  /** The deadline passed with the Dive not up: couldn't open, while its frame stays behind it (#1143). */
  timedOut: boolean
  /** The Dive is up: its frame loaded (no ready signal) or it said it is ready. */
  diveReady: boolean
}

/**
 * The Dive's frame address while it may still be shown (#1143): on show, or kept out of sight
 * behind "couldn't open" past the deadline, so a Dive that says it is ready late still takes over.
 * None once the frame errored.
 */
export function liveFrame(state: Pick<LoadState, 'embed' | 'frameFailed'>): string | null {
  const embed = state.embed
  return embed?.ok && !state.frameFailed ? (embed.value as Embed).frame ?? null : null
}

function answered<T>(promise: Promise<T>): Promise<Answer<T>> {
  return promise.then(
    value => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, status: (error as { status?: number } | null)?.status }),
  )
}

/**
 * Opens the report for a store: the `report` read and the Dive's session are asked for
 * together, and one deadline (DIVE_READY_TIMEOUT_MS) covers the session request and the
 * frame loading. Past the first deadline the page tries once more by itself, with a fresh session
 * and frame, still "opening" (#1483: a Dive can stall in its own client, and a fresh one usually
 * opens). Past the retry's deadline, the page says the report couldn't open, and a session that
 * answers late is ignored; a frame already given keeps loading out of sight, and takes over if the
 * Dive says it is ready (#1143). Each timeout, and what the retry came to, is told to the server
 * (DIVE_EVENTS). Opening another store ignores everything the previous one still has in flight.
 */
export function reportLoader<R = unknown>(read: (name: string, payload: Record<string, unknown>) => Promise<unknown>,
  publish: (state: LoadState<R>) => void, timeoutMs = DIVE_READY_TIMEOUT_MS, reportTimeoutMs = REPORT_TIMEOUT_MS,
  /** #1483: how many times the page retries by itself past a deadline: once, or (a test of one deadline) never. */
  retries: 0 | 1 = 1) {
  const guard = generations()
  let token = 0
  let state: LoadState<R> = { embed: undefined, report: undefined, frameFailed: false, timedOut: false, diveReady: false }
  let deadline: ReturnType<typeof setTimeout> | undefined
  /** #1483: the attempt on show, 1 or the automatic retry (2), and whether its outcome was told. */
  let tries = 1
  let told = false
  const update = (opened: number, patch: Partial<LoadState<R>>) => {
    if (!guard.alive(opened)) return
    state = { ...state, ...patch }
    publish(state)
  }
  /** Tells the server one event of this attempt; the page never waits on it or fails for it. */
  const tell = (event: string, payload: Record<string, unknown>) => { void answered(Promise.resolve().then(() => read(event, payload))) }
  /** The Dive is up: on the automatic retry, the server hears the retry opened it. */
  const ready = (attempt: number) => {
    guard.cancel(deadline)
    if (tries === 2 && !told) { told = true; tell(DIVE_EVENTS.retryOpened, payloadOf(state)) }
    update(attempt, { diveReady: true })
  }
  const payloadOf = ({ store, month }: { store?: string; month?: string }) => ({ ...(store ? { store } : {}), ...(month ? { month } : {}) })
  const start = (store: string | undefined, month: string | undefined, attempt: 1 | 2) => {
    const opened = token = guard.bump()
    tries = attempt
    told = false
    state = { store, month, embed: undefined, report: undefined, frameFailed: false, timedOut: false, diveReady: false }
    publish(state)
    const payload = payloadOf({ store, month })
    deadline = guard.after(opened, timeoutMs, () => {
      // #1483: a deadline that leaves the reader without the report is told; the first retries.
      const unopened = UNOPENED.includes(pageView({ ...state, report: state.report as Answer<ReportState> | undefined, timedOut: true }).kind)
      if (unopened && attempt === 1 && retries) { tell(DIVE_EVENTS.timedOut, payload); start(store, month, 2); return }
      if (unopened && attempt === 2) { told = true; tell(DIVE_EVENTS.retryFailed, payload) }
      update(opened, { timedOut: true })
    })
    // The `report` read gets its own deadline: past it, it counts as failed (the page then shows
    // the Dive if it works, or "couldn't load" with Try again), and a late answer is ignored.
    const reportDeadline = guard.after(opened, reportTimeoutMs, () => { if (!state.report) update(opened, { report: { ok: false } }) })
    guard.settle(opened, answered(read('report', payload) as Promise<R>), report => {
      if (state.report) return
      guard.cancel(reportDeadline)
      update(opened, { report })
    })
    guard.settle(opened, answered(read('embed_session', payload) as Promise<Embed>), embed => {
      if (!state.frameFailed && !state.timedOut) update(opened, { embed })
    })
  }
  return {
    /**
     * The reader chose `store`: everything in flight for the previous store is dropped NOW,
     * before React's effect opens the new one, so no answer can land in between (round 8).
     */
    select(store: string, month?: string) {
      token = guard.bump()
      state = { store, month, embed: undefined, report: undefined, frameFailed: false, timedOut: false, diveReady: false }
      publish(state)
    },
    /** Opens `store` for the month chosen (#750; none: the server's default, this month). */
    open(store?: string, month?: string) { start(store, month, 1) },
    /** The attempt now on show, for a frame to name when it reports back. */
    current: () => token,
    /** Is the attempt on show still running (a deadline yet to fire)? */
    running: () => guard.running(),
    /**
     * The Dive's frame fired `load`. Without the ready signal (`dive_ready_signal` off) that is
     * taken as ready; with it, `load` is provisional (an error page loads too) and the deadline
     * keeps running until the Dive's own ready message arrives. A frame of an earlier attempt
     * (`attempt`) is ignored.
     */
    frameLoaded(attempt = token) {
      if (!guard.alive(attempt)) return
      // Only a frame the session answered can load; anything else must not stop the deadline.
      if (!(state.embed?.ok && (state.embed.value as Embed).frame)) return
      if ((state.embed.value as Embed).ready_signal) return
      ready(attempt)
    },
    /** A window message: the Dive's ready signal only from the Dive's origin and its own frame. */
    message(event: { origin: string; source: unknown; data: unknown }, frameWindow: unknown, attempt = token) {
      if (!guard.alive(attempt)) return
      if (event.origin !== DIVE_ORIGIN || !frameWindow || event.source !== frameWindow) return
      if (!READY_MESSAGES.includes((event.data as { type?: unknown } | null)?.type) || state.frameFailed) return
      ready(attempt)
    },
    /** The Dive's frame errored. */
    frameFailed(attempt = token) {
      if (!guard.alive(attempt)) return
      guard.cancel(deadline)
      update(attempt, { frameFailed: true })
    },
    /** Nothing in flight acts any more (a store change, Try again, unmount). */
    close() { token = guard.bump() },
  }
}

/** The period the figures cover, DD-Mon-YYYY to DD-Mon-YYYY. */
export function periodLine({ period_start, period_end }: { period_start: string; period_end: string }): string {
  return `${shortDay(period_start)} to ${shortDay(period_end)}`
}

/** "a", "a and b", "a, b and c". */
function listed(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** Sections as the header names them: up to three by name, from four on by count; null for none. */
function sectionsNamed(sections: readonly string[], join: (names: readonly string[]) => string = listed): string | null {
  if (!sections.length) return null
  return sections.length <= 3 ? join(sections) : `${sections.length} sections`
}

/** The header's title: the store's short name and its sections ("LKS · Alpha · Beta", "LKS · 4 sections"). */
export function headingTitle({ name, sections }: { name: string | null; sections: readonly string[] }): string {
  const named = sectionsNamed(sections, names => names.join(' · '))
  return [name ?? 'Your store', ...(named ? [named] : [])].join(' · ')
}

/** The title split for the page: the count, when sections are counted, is what opens their full list. */
export function headingParts({ name, sections }: { name: string | null; sections: readonly string[] }): { lead: string; count: string | null } {
  if (sections.length <= 3) return { lead: headingTitle({ name, sections }), count: null }
  return { lead: `${name ?? 'Your store'} · `, count: `${sections.length} sections` }
}

/**
 * Every basis a place can carry, in the order a sentence gives them: leadership first (the old
 * page's SCOPE_BASES order), the new org chart's Cluster Manager after Store Manager and Floor
 * Manager before Department Manager. `store` jobs name the store; `section` jobs name sections.
 */
const REASONS = [
  { basis: 'store_manager', job: 'Store Manager', covers: 'store' },
  { basis: 'cluster_manager', job: 'Cluster Manager', covers: 'store' },
  { basis: 'floor_manager', job: 'Floor Manager', covers: 'section' },
  { basis: 'department_manager', job: 'Department Manager', covers: 'section' },
  { basis: 'team_leader', job: 'Team Leader', covers: 'section' },
  { basis: 'section_staff', job: null, covers: 'staff' },
  { basis: 'assignment', job: null, covers: 'assigned' },
] as const

type Known = { rank: number; acting: boolean; job: string | null; covers: (typeof REASONS)[number]['covers']; sections: string[] }

/** The reasons the page knows, merged per job and in sentence order; an unknown basis is left out. */
function knownReasons(reasons: readonly { basis: string; sections: readonly string[] }[]): Known[] {
  const merged = new Map<string, Known>()
  for (const { basis, sections } of reasons) {
    const acting = basis.startsWith('acting_')
    const rank = REASONS.findIndex(r => r.basis === (acting ? basis.slice('acting_'.length) : basis))
    if (rank < 0) continue
    const { job, covers } = REASONS[rank]
    // Acting staff work in the section as staff do: one reason, one wording.
    const asActing = acting && covers !== 'staff' && covers !== 'assigned'
    const key = `${rank}:${asActing}`
    const known = merged.get(key) ?? { rank, acting: asActing, job: job && asActing ? `acting ${job}` : job, covers, sections: [] }
    for (const s of sections) if (!known.sections.includes(s)) known.sections.push(s)
    merged.set(key, known)
  }
  return [...merged.values()].sort((a, b) => a.rank - b.rank || Number(a.acting) - Number(b.acting))
}

/**
 * Why the reader sees the store (#4486), one sentence, or null when no reason is known (never an
 * empty "because you are ."). `name` is the store's short name; null says "your store" (the title's "Your store"), never a
 * plant code. A Store or Cluster Manager's sentence names the store; any other names its sections
 * (three by name, from four on by count); assigned subcategories name none.
 */
export function whyLine({ name, reasons }: { name: string | null; reasons: readonly { basis: string; sections: readonly string[] }[] }): string | null {
  // #1192: the role reaches every store of the holder's region (#1458), whatever job sits beside it here.
  if (reasons.some(r => r.basis === 'all_stores_reader')) return 'You see every store in your region because you hold Dash All-Stores Reader.'
  const known = knownReasons(reasons)
  if (!known.length) return null
  const store = name ?? 'your store'
  const sectionsOf = (r: Known) => sectionsNamed(r.sections) ?? 'these subcategories'
  const whole = known.filter(r => r.covers === 'store')
  const leads = known.filter(r => r.covers === 'section')
  const staff = known.find(r => r.covers === 'staff')
  const assigned = known.find(r => r.covers === 'assigned')

  if (!whole.length && known.length === 1) {
    const [only] = known
    if (only.covers === 'assigned') return `You see these subcategories at ${store} because they are assigned to you.`
    const what = `You see ${sectionsOf(only)} at ${store}`
    return only.covers === 'staff' ? `${what} because you work in them.` : `${what} because you are their ${only.job}.`
  }

  const jobs = [...whole.map((r, i) => `${i === 0 ? 'its ' : ''}${r.job}`), ...leads.map(r => `${r.job} of ${sectionsOf(r)}`)]
  const clauses = [
    ...(jobs.length ? [`are ${listed(jobs)}`] : []),
    ...(staff ? [`work in ${sectionsOf(staff)}`] : []),
    ...(assigned ? [`have ${jobs.length || staff ? 'other ' : ''}subcategories assigned to you`] : []),
  ]
  // In the title's order, whichever job names them.
  const seen = [...new Set([...leads, ...(staff ? [staff] : [])].flatMap(r => r.sections))].sort((a, b) => a.localeCompare(b))
  const what = whole.length ? store : `${sectionsNamed(seen) ?? 'these subcategories'} at ${store}`
  return `You see ${what} because you ${listed(clauses)}.`
}

/** A report's address: the store and month stay, where the report uses them; a sub-page's view does not. */
export function reportAddress(key: string, search: string): string {
  const params = new URLSearchParams(search)
  params.delete('view')
  params.set('report', key)
  return `?${params.toString()}`
}

/** What the page says for a job that reaches nothing; null: the no-access page says it. */
export type ReachProblem = 'no_job' | 'no_section' | 'departments_not_filled' | 'store_sections_not_set_up' | 'head_office' | 'no_cluster' | 'nothing_placed' | 'nothing_assigned'
export interface ReachMessage { title?: string; text: string; sectionsLink: boolean; departmentLink?: boolean; readerOnly?: true }
export function reachMessage(problems: readonly string[]): ReachMessage | null {
  if (problems.includes('no_section') || problems.includes('nothing_placed'))
    return { text: "You aren't set against a section yet, so there is no report to show.", sectionsLink: true }
  // #1195: a Department Manager sets up their own department, which their manager then reviews.
  if (problems.includes('departments_not_filled'))
    return { title: 'Set up your department to open your report', sectionsLink: false, departmentLink: true,
      text: "Your report shows your department's sections, and Dash doesn't know them yet. Say which sections are yours and give the department a name. It takes a minute." }
  if (problems.includes('store_sections_not_set_up'))
    return { title: "Your store's sections aren't set up yet", sectionsLink: false,
      text: "A Department Manager's report shows their department's sections, and Dash has none for your store yet. The master data team sets them up; then you can set up your department here." }
  if (problems.includes('no_cluster'))
    return { text: "Your store isn't in a cluster yet, so there is no report to show.", sectionsLink: false }
  // #1172: Dash opens for any Dash role, so a reader is told these too. Someone who manages the
  // instance keeps its setup guidance instead (`readerOnly`).
  if (problems.includes('head_office'))
    return { text: 'Your job is in head office, so no store report is set against it. Ask the person who gives Dash reports in your company if you need one.', sectionsLink: false, readerOnly: true }
  if (problems.includes('no_job'))
    return { text: "You aren't on the staff list yet, so there is no report to show. Ask HR to add you.", sectionsLink: false, readerOnly: true }
  return null
}
