// One filter bar for a page over rows the person may see (#1545; agreed for Forecasting in #1465; owner, 28-Nov-2026:
// "Only when they have a choice do they see the dropdown"). The choices come from the rows the page is given, never
// from a list kept in code, so new values appear when their rows do. A page names its levels top down; each level
// narrows the next; a level with one value is not drawn. The chosen values live in the address under the levels'
// keys, so a link or a reload reopens the same view; a choice replaces the address in place.
import { useEffect, useMemo, useState } from 'react'
import { Field, Select } from './Field'

/** One level of the bar: its key in the address, its label, the words for "every value" ('' for none), and how a
 *  row's value (and the words shown for it) is read. */
export interface FilterLevel<Row, Key extends string = string> { key: Key; name: string; all: string; value: (row: Row) => string; label?: (row: Row) => string }
export type FilterChoices<Key extends string = string> = Partial<Record<Key, string>>
export interface FilterOption { value: string; label: string; count: number }
export interface FilterDropdown<Key extends string = string> { key: Key; name: string; all: string; options: FilterOption[]; value: string | null }
export interface FilterResult<Row, Key extends string = string> {
  /** The dropdowns to draw: only the levels where the person has more than one value to choose from. */
  dropdowns: FilterDropdown<Key>[]
  /** The rows the chosen values leave. */
  rows: Row[]
  /** The values in force: a value the rows no longer have is dropped, never kept as an empty page. */
  chosen: FilterChoices<Key>
}

/** The bar over `rows` for the chosen values, at the page's levels (top down). Each level's choices are the values
 *  left by the levels above it; a chosen value that is no longer among them is let go. */
export function filterRows<Row, Key extends string>(rows: Row[], chosen: FilterChoices<Key>, levels: FilterLevel<Row, Key>[]): FilterResult<Row, Key> {
  let pool = rows
  const dropdowns: FilterDropdown<Key>[] = [], kept: FilterChoices<Key> = {}
  for (const level of levels) {
    const by = new Map<string, FilterOption>()
    for (const row of pool) {
      const v = level.value(row)
      if (!v) continue
      const o = by.get(v)
      if (o) o.count++; else by.set(v, { value: v, label: level.label?.(row) ?? v, count: 1 })
    }
    const options = [...by.values()].sort((a, b) => a.label.localeCompare(b.label))
    const want = chosen[level.key]
    const value = want && by.has(want) ? want : null
    if (options.length > 1) dropdowns.push({ key: level.key, name: level.name, all: level.all, options, value })
    if (value && options.length > 1) { kept[level.key] = value; pool = pool.filter(row => level.value(row) === value) }
  }
  // a level above a choice shows what the choice implies (a store's region), without holding it as a choice
  for (const d of dropdowns) {
    if (d.value) continue
    const left = new Set(pool.map(levels.find(l => l.key === d.key)!.value))
    if (left.size === 1 && kept[d.key] === undefined && Object.keys(kept).length) d.value = [...left][0]
  }
  return { dropdowns, rows: pool, chosen: kept }
}

/** The chosen values an address names (?store=LKS&category=Girls+Bottom). */
export function choicesIn<Key extends string>(search: string, levels: { key: Key }[]): FilterChoices<Key> {
  const q = new URLSearchParams(search), out: FilterChoices<Key> = {}
  for (const { key } of levels) { const v = q.get(key); if (v) out[key] = v }
  return out
}

/** The address after choosing `value` at `key` (null: every value): the levels below it are let go, since they were
 *  chosen within the old value; everything else in the address stays. */
export function withChoice<Key extends string>(search: string, levels: { key: Key }[], key: Key, value: string | null): string {
  const q = new URLSearchParams(search)
  for (const below of levels.slice(levels.findIndex(l => l.key === key) + 1)) q.delete(below.key)
  if (value) q.set(key, value); else q.delete(key)
  return q.toString()
}

/** The address with the values in force written back: one the rows no longer have is taken out. */
export function withChoices<Key extends string>(search: string, levels: { key: Key }[], chosen: FilterChoices<Key>): string {
  const q = new URLSearchParams(search)
  for (const { key } of levels) { if (chosen[key]) q.set(key, chosen[key]!); else q.delete(key) }
  return q.toString()
}

/** A few words for what the bar has chosen ("LKS Lakeside · Girls Bottom"), or '' for everything. */
export function choiceWords<Key extends string>(r: Pick<FilterResult<unknown, Key>, 'dropdowns' | 'chosen'>): string {
  return r.dropdowns.filter(d => r.chosen[d.key]).map(d => d.options.find(o => o.value === d.value)!.label).join(' · ')
}

export type FilterBarState<Row = unknown, Key extends string = string> = FilterResult<Row, Key> & { choose: (key: Key, value: string | null) => void }

/** The bar over `rows` (every row the page may show) at the page's levels, and the rows it leaves. Keep `levels` the
 *  same array between renders. `onChoose`: the page goes back to its top (a breadcrumb, an open section) when the
 *  person chooses. */
export function useFilterBar<Row, Key extends string>(rows: Row[], levels: FilterLevel<Row, Key>[], onChoose?: () => void): FilterBarState<Row, Key> {
  const [search, setSearch] = useState(() => window.location.search)
  // Back and Forward, and a link that changes only the address, move the choice with them
  useEffect(() => {
    const moved = () => setSearch(window.location.search)
    window.addEventListener('popstate', moved)
    return () => window.removeEventListener('popstate', moved)
  }, [])
  const result = useMemo(() => filterRows(rows, choicesIn(search, levels), levels), [rows, search, levels])
  // a value the rows no longer have leaves the address too, so the link says what the page shows
  useEffect(() => {
    const next = withChoices(window.location.search, levels, result.chosen)
    if (next !== window.location.search.replace(/^\?/, '')) history.replaceState(null, '', `?${next}`)
  }, [result.chosen, levels])
  const choose = (key: Key, value: string | null) => {
    const next = withChoice(window.location.search, levels, key, value)
    history.replaceState(null, '', `?${next}`)
    setSearch(`?${next}`)
    onChoose?.()
  }
  return { ...result, choose }
}

/** The dropdowns, in one row; nothing at all when the person has no choice to make. */
export function FilterBar<Key extends string>({ state }: { state: Pick<FilterBarState<unknown, Key>, 'dropdowns' | 'choose'> }) {
  if (!state.dropdowns.length) return null
  return (
    <div className="mt-1 mb-3 flex flex-wrap items-end gap-x-3 gap-y-2" data-testid="filter-bar">
      {state.dropdowns.map(d => (
        <div key={d.key} className="max-w-52 min-w-32 shrink grow basis-36">
          <Field label={d.name}>
            <Select value={d.value ?? ''} data-testid={`filter-${d.key}`} onChange={e => state.choose(d.key, e.target.value || null)}>
              {d.all && <option value="">{d.all}</option>}
              {d.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        </div>))}
    </div>
  )
}
