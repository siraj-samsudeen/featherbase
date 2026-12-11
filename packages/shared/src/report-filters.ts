// #1555: a reader's reach as the filters of a report built elsewhere (embedded reports, slice 1).
// A report applies what it is sent, so a filter must never widen the reader's reach: when a shape
// can't express a reach, the answer is a refusal, never a wider view. Nothing here knows an engine
// or an app: the app names its scope keys and the report's keys. This file and report-engines import nothing else, so an
// app's tests can stand it in for the helper the platform hands a read.
import { REPORT_ENGINES, type ReportOpenAsk, type ReportOpened } from './report-engines'

/** Which of a place's scope keys narrow a report: where (outer) and, sometimes, which part of it (inner). */
export interface ReportReach {
  readonly outer: string
  readonly inner: string
  /** Where inner codes nest by their leading characters: the prefix lengths, shortest first. */
  readonly innerPrefixes?: readonly number[]
}

/**
 * What one report reads. `shape` is one of four:
 * `one` (one outer value the reader chose, with its inner values or the whole flag),
 * `whole` (every outer value held whole), `each` (each outer value's reach), `none`.
 * Any other shape, or a shape missing a key it needs, is refused as not set up.
 */
export interface ReportFilterSpec {
  readonly reach: ReportReach
  readonly shape: string
  /** The report's key for the outer value (`one`), the values (`whole`) or each value's reach (`each`). */
  readonly outerKey: string | null
  readonly innerKey: string | null
  readonly wholeKey: string | null
  /** The report's key for the period's last day; null when it takes none. */
  readonly periodKey: string | null
  /** The report's key for the page's origin; null when it is told none. */
  readonly originKey: string | null
  /** A report that picks its own outer value and period: it is sent the reach, where to open, and the period. */
  readonly ownPickers: Readonly<{ reachKey: string; openOnKey: string; periodKey: string }> | null
}

export interface ReportOpening {
  /** The outer value chosen; a `one` report needs it, a report with its own pickers opens on it when it is the reader's. */
  readonly outer?: string
  readonly periodEnd: string
  readonly origin: string | null
  /** The period to open on, for a report with its own pickers. */
  readonly period?: string
  /** Every inner code there is, so a reach is sent as the prefixes wholly held; absent, the codes themselves. */
  readonly everyInner?: readonly string[]
}

/** `no_reach`: the reader reaches nothing. `not_in_reach`: the outer value chosen is not theirs. `whole_only`: they hold none whole. */
export type ReportRefusal = 'no_reach' | 'not_in_reach' | 'whole_only' | 'not_set_up'
export type ReportFilters = { readonly state: Record<string, unknown> } | { readonly refused: ReportRefusal }

/** Handed to an app's read, bound to the reader's places: the read cannot name other places. */
export interface ReportsHelper {
  /** The filters to open the report with, never wider than the reader's reach, or why it can't open. */
  filters(spec: ReportFilterSpec, opening: ReportOpening): ReportFilters
  /** Every outer value the reader reaches, in order. */
  reached(reach: ReportReach): string[]
  /** Ask the report's engine to open it. A failure comes back as an answer, with no secret in it. */
  open(ask: ReportOpenAsk): Promise<ReportOpened>
}

/** A place, as far as reports read it: the values of its scope keys. */
export interface ReportPlace { readonly filters: Readonly<Record<string, readonly string[]>> }

/** Per outer value, null when held whole, else its inner values. A whole place beats a part's. */
type Reach = Map<string, Set<string> | null>

function reachOf(places: readonly ReportPlace[], { outer, inner }: ReportReach): Reach {
  const reach: Reach = new Map()
  for (const place of places) {
    for (const value of place.filters[outer] ?? []) {
      const part = place.filters[inner]
      if (!part) { reach.set(value, null); continue }
      const held = reach.get(value)
      if (held === null) continue
      reach.set(value, new Set([...(held ?? []), ...part]))
    }
  }
  return reach
}

const sorted = (values: Iterable<string>) => [...values].sort()

/**
 * `held`'s codes as the shortest prefixes wholly held, given `every` code there is and the prefix
 * `lengths`, shortest first. A prefix stands in for every code that starts with it, so it is sent
 * only when the reader holds every known code under it; a held code no prefix covers goes as
 * itself. Sorted, no duplicates.
 */
export function collapseCodes(held: Iterable<string>, every: readonly string[], lengths: readonly number[]): string[] {
  const holds = new Set(held)
  // Per prefix length, the prefixes some known code under them isn't held for.
  const partial = new Map<number, Set<string>>(lengths.map(length => [length, new Set<string>()]))
  for (const code of every) {
    if (holds.has(code)) continue
    for (const length of lengths) partial.get(length)!.add(code.slice(0, length))
  }
  const known = new Set(every)
  const sent = new Set<string>()
  for (const code of holds) {
    // Only a code the hierarchy knows collapses: an unknown one could be shorter than a prefix.
    const length = known.has(code) ? lengths.find(at => code.length > at && !partial.get(at)!.has(code.slice(0, at))) : undefined
    sent.add(length === undefined ? code : code.slice(0, length))
  }
  return [...sent].sort()
}

/** Each outer value's reach as a report reads it: null for the whole, else its inner values in order, shortened when the hierarchy is known. */
function reachState(reach: Reach, { innerPrefixes }: ReportReach, every: readonly string[] | undefined) {
  return Object.fromEntries(sorted(reach.keys()).map(value => {
    const held = reach.get(value)!
    return [value, held === null ? null : every && innerPrefixes ? collapseCodes(held, every, innerPrefixes) : sorted(held)]
  }))
}

function filtersOf(places: readonly ReportPlace[], spec: ReportFilterSpec, opening: ReportOpening): ReportFilters {
  const reach = reachOf(places, spec.reach)
  const origin = spec.originKey && opening.origin ? { [spec.originKey]: opening.origin } : {}
  // A report with its own pickers gets exactly the reach, where to open when it is the reader's,
  // the period and the origin: no key of its shape.
  if (spec.ownPickers) {
    if (!reach.size) return { refused: 'no_reach' }
    const { reachKey, openOnKey, periodKey } = spec.ownPickers
    return { state: { [reachKey]: reachState(reach, spec.reach, opening.everyInner),
      ...(opening.outer !== undefined && reach.has(opening.outer) ? { [openOnKey]: opening.outer } : {}),
      ...(opening.period !== undefined ? { [periodKey]: opening.period } : {}), ...origin } }
  }
  const state: Record<string, unknown> = {}
  switch (spec.shape) {
    case 'one': {
      if (!spec.outerKey || !spec.innerKey || !spec.wholeKey) return { refused: 'not_set_up' }
      if (!reach.size) return { refused: 'no_reach' }
      const held = opening.outer === undefined ? undefined : reach.get(opening.outer)
      if (held === undefined) return { refused: 'not_in_reach' }
      state[spec.outerKey] = opening.outer
      if (held === null) state[spec.wholeKey] = true
      else state[spec.innerKey] = sorted(held)
      break
    }
    case 'whole': {
      if (!spec.outerKey) return { refused: 'not_set_up' }
      const whole = sorted([...reach].filter(([, held]) => held === null).map(([value]) => value))
      if (!whole.length) return { refused: 'whole_only' }
      state[spec.outerKey] = whole
      break
    }
    case 'each': {
      if (!spec.outerKey) return { refused: 'not_set_up' }
      state[spec.outerKey] = reachState(reach, spec.reach, opening.everyInner)
      break
    }
    case 'none':
      break
    default:
      return { refused: 'not_set_up' }
  }
  if (spec.periodKey) state[spec.periodKey] = opening.periodEnd
  return { state: { ...state, ...origin } }
}

/** What a read holds besides the reader's places: its secrets, and how it reaches an engine (the tests give their own). */
export interface ReportsIo { readonly secrets?: Readonly<Record<string, string>>; readonly fetch?: typeof fetch }

/** The reports helper of one reader: every answer is worked out from these places and no others. */
export function reportsFor(places: readonly ReportPlace[] = [], io: ReportsIo = {}): ReportsHelper {
  return Object.freeze({
    async open(ask: ReportOpenAsk): Promise<ReportOpened> {
      const engine = REPORT_ENGINES[ask.engine]
      if (!engine) return { failed: `no report engine "${ask.engine}"`, tooLarge: false, bytes: 0 }
      return engine.open(ask, { fetch: io.fetch ?? fetch, secrets: io.secrets ?? {} })
    },
    filters: (spec: ReportFilterSpec, opening: ReportOpening) => filtersOf(places, spec, opening),
    reached: (reach: ReportReach) => sorted(reachOf(places, reach).keys()),
  })
}
