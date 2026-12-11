// The filters a Dive receives for one reader. The platform works them out from the reader's places
// and never wider (#1555: `reports` on a read's context); this module only says, in the platform's
// words, what a row of `dash.report` reads, and gives a refusal back in Dash's words.
import { PREFIX_LENGTHS } from './reach-prefixes.ts'

/** How a Dive's filters are shaped: `Report.filter_shape`'s choices. */
export type FilterShape = 'One store and subcategories' | 'Whole stores' | 'Stores and subcategories' | 'No filter'

/** One row of `dash.report`: one Dive Dash can open. */
export interface ReportRecord {
  report_key: string
  report_name: string
  dive_id: string
  filter_shape: FilterShape
  /** The Dive's key for the store (one store), the stores (whole stores), or each store's reach. */
  store_key: string | null
  subcategory_key: string | null
  whole_store_key: string | null
  /** The Dive's key for the last day of the chosen month; empty when the report takes no month. */
  month_key: string | null
  /** The Dive posts a message once it has drawn, so it needs the page's origin. */
  ready_signal: boolean
  /** #1159: the Dive has its own Store and Month pickers: Dash sends the reader's reach and where to open. */
  pickers_in_dive: boolean
}

export interface Opening {
  /** The store chosen in the bar; only a one-store report reads it. */
  store?: string
  /** The last day of the chosen month; only a report with a month key reads it. */
  periodEnd: string
  appOrigin: string | null
  /** #1159: the month to open on, for a Dive with its own pickers; this month when none. */
  month?: 'this' | 'last'
  /** #1269: every Subcategory code there is, so `reach` sends wholly held code prefixes; absent, the codes themselves. */
  everyCode?: readonly string[]
}

/** #1423: `no_reach` is a reader who reaches no store at all yet; `not_your_store` one whose store isn't among theirs. */
export type Refusal = 'no_reach' | 'not_your_store' | 'whole_stores_only' | 'report_not_set_up'
export type Filters = { state: Record<string, unknown> } | { refused: Refusal }

/** The platform's reports helper, bound to the reader's places (the part this module uses). */
export interface Reports {
  filters(spec: ReturnType<typeof specOf>, opening: { outer?: string; periodEnd: string; origin: string | null; period?: string; everyInner?: readonly string[] }): { state: Record<string, unknown> } | { refused: keyof typeof REFUSALS }
  reached(reach: typeof REACH): string[]
  /** The report's engine opens it: the frame to show, or why not, for the log, with no secret in it. */
  open(ask: { engine: string; id: string; account: string; token: string; state: Record<string, unknown> }): Promise<{ frame: string; bytes: number } | { failed: string; answer?: string; tooLarge: boolean; bytes: number }>
}

/** A place names a store and, for a section's, its subcategories; their codes nest by SAP's levels (#1269). */
const REACH = { outer: 'store', inner: 'subcategory', innerPrefixes: PREFIX_LENGTHS }
const SHAPES: Record<FilterShape, string> = { 'One store and subcategories': 'one', 'Whole stores': 'whole', 'Stores and subcategories': 'each', 'No filter': 'none' }
const REFUSALS = { no_reach: 'no_reach', not_in_reach: 'not_your_store', whole_only: 'whole_stores_only', not_set_up: 'report_not_set_up' } as const satisfies Record<string, Refusal>

/** What the report's row reads, as the platform takes it. #1159: a Dive with its own pickers reads `reach`, `store` and `month`. */
function specOf(report: ReportRecord) {
  return { reach: REACH, shape: SHAPES[report.filter_shape] ?? 'unknown', outerKey: report.store_key, innerKey: report.subcategory_key, wholeKey: report.whole_store_key,
    periodKey: report.month_key, originKey: report.ready_signal ? 'app_origin' : null,
    ownPickers: report.pickers_in_dive ? { reachKey: 'reach', openOnKey: 'store', periodKey: 'month' } : null }
}

export function diveFilters(report: ReportRecord, reports: Reports, opening: Opening): Filters {
  const answer = reports.filters(specOf(report), { outer: opening.store, periodEnd: opening.periodEnd, origin: opening.appOrigin,
    period: report.pickers_in_dive ? opening.month ?? 'this' : undefined, everyInner: opening.everyCode })
  return 'refused' in answer ? { refused: REFUSALS[answer.refused] } : answer
}

/** The stores the bar offers on this report: the reader's, on a report taking one store; else none (#1159: none when the Dive has its own pickers). */
export function storesOfReport(report: ReportRecord, reports: Reports): string[] {
  return report.filter_shape === 'One store and subcategories' && !report.pickers_in_dive ? reports.reached(REACH) : []
}

/** Every store the reader reaches, whatever the report takes. */
export function storesReached(reports: Reports): string[] {
  return reports.reached(REACH)
}
