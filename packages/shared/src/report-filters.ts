// #1555: a reader's reach as the filters of a report built elsewhere. The types an app's read sees;
// the platform server works them out (apps/server/src/report-filters.ts).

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
}
