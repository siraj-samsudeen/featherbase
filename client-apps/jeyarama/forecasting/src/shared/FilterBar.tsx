// The review pages' one filter bar (#1465): Region, Store, Section, Division, Subdivision, Category, Subcategory,
// each drawn only where the signed-in person has more than one value to choose from (filters.ts). The values are kept
// in the address, so a link or a reload reopens the same view; a choice replaces the address in place.
import { useEffect, useMemo, useState } from 'react'
import { Field, Select } from '@featherbase/shop-floor'
import { chosenIn, filterBar, withChoice, withChosen, type FilterKey, type FilterResult } from './filters'
import type { Line } from './model'

/** The bar over `lines` (every line the page may show) at the page's levels, and the lines it leaves. `onChoose`: the
 *  page goes back to its top (a breadcrumb, an open section) when the person chooses. */
export function useFilters(lines: Line[], keys?: FilterKey[], onChoose?: () => void) {
  const [search, setSearch] = useState(() => window.location.search)
  // Back and Forward, and a link that changes only the address, move the choice with them
  useEffect(() => {
    const moved = () => setSearch(window.location.search)
    window.addEventListener('popstate', moved)
    return () => window.removeEventListener('popstate', moved)
  }, [])
  const result = useMemo(() => filterBar(lines, chosenIn(search, keys), keys), [lines, search, keys])
  // a value the rows no longer have leaves the address too, so the link says what the page shows
  useEffect(() => {
    const next = withChosen(window.location.search, result.chosen, keys)
    if (next !== window.location.search.replace(/^\?/, '')) history.replaceState(null, '', `?${next}`)
  }, [result.chosen, keys])
  const choose = (key: FilterKey, value: string | null) => {
    const next = withChoice(window.location.search, key, value, keys)
    history.replaceState(null, '', `?${next}`)
    setSearch(`?${next}`)
    onChoose?.()
  }
  return { ...result, choose }
}
export type FilterState = FilterResult & { choose: (key: FilterKey, value: string | null) => void }

/** The dropdowns, in one row; nothing at all when the person has no choice to make. */
export function FilterBar({ state }: { state: FilterState }) {
  if (!state.dropdowns.length) return null
  return (
    <div className="fr-filters" data-testid="filter-bar">
      {state.dropdowns.map(d => (
        <div key={d.key} className="fr-filter">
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
