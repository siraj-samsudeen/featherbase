// #1555: a reader's reach as the filters of a report built elsewhere (embedded reports, slice 1).
// A report applies what it is sent, so a filter must never widen the reader's reach: when a shape
// can't express a reach, the answer is a refusal, never a wider view. Nothing here knows an engine
// or an app: the app names its scope keys and the report's keys (shared's ReportFilterSpec).
import type { ReportFilterSpec, ReportFilters, ReportOpening, ReportReach, ReportsHelper } from 'shared'

export type { ReportFilterSpec, ReportFilters, ReportOpening, ReportReach, ReportRefusal, ReportsHelper } from 'shared'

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

/** The reports helper of one reader: every answer is worked out from these places and no others. */
export function reportsFor(places: readonly ReportPlace[] = []): ReportsHelper {
  return Object.freeze({
    filters: (spec: ReportFilterSpec, opening: ReportOpening) => filtersOf(places, spec, opening),
    reached: (reach: ReportReach) => sorted(reachOf(places, reach).keys()),
  })
}
