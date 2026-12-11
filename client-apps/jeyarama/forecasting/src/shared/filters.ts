// One filter bar for every review page (#1465; owner, 28-Nov-2026: "a single target versus actual dive, which adapts
// to whoever is logged in… Only when they have a choice do they see the dropdown"). The bar and its rule are Shop
// Floor's FilterBar (#1545): the choices come from the rows the page is given (already within the signed-in person's
// places, #1454), each level narrows the next, a level with one value is not drawn, and the chosen values live in the
// address. This file says only what Forecasting's levels are, and binds them.
import { useMemo } from 'react'
import { choiceWords, choicesIn, filterRows, useFilterBar, withChoice as withLevelChoice, withChoices, type FilterBarState, type FilterChoices, type FilterLevel, type FilterResult as BarResult } from '@featherbase/shop-floor'
import type { Line } from './model'

export type FilterKey = 'region' | 'store' | 'section' | 'division' | 'subdivision' | 'category' | 'subcategory'
/** Top down: the place a line sits, then its merchandise. */
export const FILTER_KEYS: FilterKey[] = ['region', 'store', 'section', 'division', 'subdivision', 'category', 'subcategory']

const FILTERS: Record<FilterKey, Omit<FilterLevel<Line, FilterKey>, 'key'>> = {
  region: { name: 'Region', all: 'All regions', value: l => l.region },
  store: { name: 'Store', all: 'All stores', value: l => l.store, label: l => (l.storeName && l.storeName !== l.store ? `${l.store} ${l.storeName}` : l.store) },
  section: { name: 'Section', all: 'All sections', value: l => l.section },
  division: { name: 'Division', all: 'All divisions', value: l => l.division },
  subdivision: { name: 'Subdivision', all: 'All subdivisions', value: l => l.subdivision },
  category: { name: 'Category', all: 'All categories', value: l => l.category },
  subcategory: { name: 'Subcategory', all: 'All subcategories', value: l => l.name },
}
/** A page's levels, top down, whatever order it names them in. */
const levelsFor = (keys: FilterKey[] = FILTER_KEYS): FilterLevel<Line, FilterKey>[] => FILTER_KEYS.filter(k => keys.includes(k)).map(k => ({ key: k, ...FILTERS[k] }))
const EVERY_LEVEL = levelsFor()

export type Chosen = FilterChoices<FilterKey>
export type FilterResult = BarResult<Line, FilterKey>
export type FilterState = FilterBarState<Line, FilterKey>

/** The bar over `lines` for the chosen values, at the page's levels. */
export const filterBar = (lines: Line[], chosen: Chosen, keys?: FilterKey[]): FilterResult => filterRows(lines, chosen, levelsFor(keys))
/** The chosen values an address names (?store=LKS&category=Girls+Bottom). */
export const chosenIn = (search: string, keys?: FilterKey[]): Chosen => choicesIn(search, levelsFor(keys))
/** The address after choosing `value` at `key` (null: every value); the levels below it are let go. */
export const withChoice = (search: string, key: FilterKey, value: string | null, keys?: FilterKey[]): string => withLevelChoice(search, levelsFor(keys), key, value)
/** The address with the values in force written back. */
export const withChosen = (search: string, chosen: Chosen, keys?: FilterKey[]): string => withChoices(search, levelsFor(keys), chosen)
/** A few words for what the bar has chosen ("LKS Lakeside · Girls Bottom"), or '' for everything. */
export const chosenWords = choiceWords

/** The bar over `lines` (every line the page may show) at the page's levels, and the lines it leaves. `onChoose`: the
 *  page goes back to its top (a breadcrumb, an open section) when the person chooses. */
export function useFilters(lines: Line[], keys?: FilterKey[], onChoose?: () => void): FilterState {
  const levels = useMemo(() => (keys ? levelsFor(keys) : EVERY_LEVEL), [keys])
  return useFilterBar(lines, levels, onChoose)
}
