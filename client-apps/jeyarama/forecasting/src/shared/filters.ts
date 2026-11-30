// One filter bar for every review page (#1465; owner, 28-Nov-2026: "a single target versus actual dive, which adapts
// to whoever is logged in… Only when they have a choice do they see the dropdown"). The choices come from the rows
// the page is given (already within the signed-in person's places, #1454), never from a list kept in the code, so new
// stores, sections and merchandise appear when their rows do. Each level narrows the next; a level with one value is
// not drawn. The chosen values live in the address under these keys, so a link reopens the same view. Pure.
import type { Line } from './model'

export type FilterKey = 'region' | 'store' | 'section' | 'division' | 'subdivision' | 'category' | 'subcategory'
/** Top down: the place a line sits, then its merchandise. */
export const FILTER_KEYS: FilterKey[] = ['region', 'store', 'section', 'division', 'subdivision', 'category', 'subcategory']

interface FilterDef { name: string; all: string; value: (l: Line) => string; label?: (l: Line) => string }
export const FILTERS: Record<FilterKey, FilterDef> = {
  region: { name: 'Region', all: 'All regions', value: l => l.region },
  store: { name: 'Store', all: 'All stores', value: l => l.store, label: l => (l.storeName && l.storeName !== l.store ? `${l.store} ${l.storeName}` : l.store) },
  section: { name: 'Section', all: 'All sections', value: l => l.section },
  division: { name: 'Division', all: 'All divisions', value: l => l.division },
  subdivision: { name: 'Subdivision', all: 'All subdivisions', value: l => l.subdivision },
  category: { name: 'Category', all: 'All categories', value: l => l.category },
  subcategory: { name: 'Subcategory', all: 'All subcategories', value: l => l.name },
}

export type Chosen = Partial<Record<FilterKey, string>>
export interface Option { value: string; label: string; count: number }
export interface Dropdown { key: FilterKey; name: string; all: string; options: Option[]; value: string | null }
export interface FilterResult {
  /** The dropdowns to draw: only the levels where the person has more than one value to choose from. */
  dropdowns: Dropdown[]
  /** The lines the chosen values leave. */
  lines: Line[]
  /** The values in force: a value the rows no longer have is dropped, never kept as an empty page. */
  chosen: Chosen
}

/** The bar over `lines` for the chosen values, at the page's levels (top down). Each level's choices are the values
 *  left by the levels above it; a chosen value that is no longer among them is let go. */
export function filterBar(lines: Line[], chosen: Chosen, keys: FilterKey[] = FILTER_KEYS): FilterResult {
  let pool = lines
  const dropdowns: Dropdown[] = [], kept: Chosen = {}
  for (const key of FILTER_KEYS.filter(k => keys.includes(k))) {
    const F = FILTERS[key], by = new Map<string, Option>()
    for (const l of pool) {
      const v = F.value(l)
      if (!v) continue
      const o = by.get(v)
      if (o) o.count++; else by.set(v, { value: v, label: F.label?.(l) ?? v, count: 1 })
    }
    const options = [...by.values()].sort((a, b) => a.label.localeCompare(b.label))
    const want = chosen[key]
    const value = want && by.has(want) ? want : null
    if (options.length > 1) dropdowns.push({ key, name: F.name, all: F.all, options, value })
    if (value && options.length > 1) { kept[key] = value; pool = pool.filter(l => F.value(l) === value) }
  }
  // a level above a choice shows what the choice implies (a store's region), without holding it as a choice
  for (const d of dropdowns) {
    if (d.value) continue
    const left = new Set(pool.map(FILTERS[d.key].value))
    if (left.size === 1 && kept[d.key] === undefined && Object.keys(kept).length) d.value = [...left][0]
  }
  return { dropdowns, lines: pool, chosen: kept }
}

/** The chosen values an address names (?store=LKS&category=Girls+Bottom). */
export function chosenIn(search: string, keys: FilterKey[] = FILTER_KEYS): Chosen {
  const q = new URLSearchParams(search), out: Chosen = {}
  for (const k of keys) { const v = q.get(k); if (v) out[k] = v }
  return out
}

/** The address after choosing `value` at `key` (null: every value): the levels below it are let go, since they were
 *  chosen within the old value; everything else in the address stays. */
export function withChoice(search: string, key: FilterKey, value: string | null, keys: FilterKey[] = FILTER_KEYS): string {
  const q = new URLSearchParams(search)
  const below = FILTER_KEYS.slice(FILTER_KEYS.indexOf(key) + 1).filter(k => keys.includes(k))
  for (const k of below) q.delete(k)
  if (value) q.set(key, value); else q.delete(key)
  return q.toString()
}

/** The address with the values in force written back: one the rows no longer have is taken out. */
export function withChosen(search: string, chosen: Chosen, keys: FilterKey[] = FILTER_KEYS): string {
  const q = new URLSearchParams(search)
  for (const k of keys) { if (chosen[k]) q.set(k, chosen[k]!); else q.delete(k) }
  return q.toString()
}

/** A few words for what the bar has chosen ("LKS Lakeside · Girls Bottom"), or '' for everything. */
export function chosenWords(r: FilterResult): string {
  return r.dropdowns.filter(d => r.chosen[d.key]).map(d => d.options.find(o => o.value === d.value)!.label).join(' · ')
}
