// The filter bar on Day Review and Needs Your Attention (#1465): the same Region, Store and Section dropdowns as the
// review pages, over the person's places, where each choice opens that reach: a region (RB's), a store (its Store
// Manager's) or one section (its Team Leader's). These pages read one region, store or section at a time, so the
// Region dropdown always holds one region, and a section is offered once a store is chosen. Pure.
import { filterBar, type Chosen, type FilterResult } from './filters'
import type { Line } from './model'

/** What a Day Review or Needs Your Attention page is showing, as its address names it. */
export type ReachAt = { kind: 'region'; region: string } | { kind: 'store'; store: string } | { kind: 'section'; store: string; section: string }

/** The bar's values for what the page shows, its region included (the store's, or the first the lines have). */
export function chosenFor(at: ReachAt | null, lines: Line[]): Chosen {
  if (!at) { const region = [...new Set(lines.map(l => l.region).filter(Boolean))].sort()[0]; return region ? { region } : {} }
  if (at.kind === 'region') return { region: at.region }
  const region = lines.find(l => l.store === at.store)?.region
  return { ...(region ? { region } : {}), store: at.store, ...(at.kind === 'section' ? { section: at.section } : {}) }
}

/** The bar over the person's lines for what the page shows. A store's sections are offered only once one store is in
 *  view; the Region dropdown has no "every region", since these pages read one at a time. */
export function reachBar(lines: Line[], at: ReachAt | null): FilterResult {
  const chosen = chosenFor(at, lines)
  const top = filterBar(lines, chosen, ['region', 'store'])
  const oneStore = new Set(top.lines.map(l => l.store)).size === 1
  const r = oneStore ? filterBar(lines, chosen, ['region', 'store', 'section']) : top
  return { ...r, dropdowns: r.dropdowns.map(d => (d.key === 'region' ? { ...d, all: '' } : d)) }
}

/** The reach a choice opens: a section within its store, a store, or a region (null: none left to open). */
export function reachAfter(lines: Line[], at: ReachAt | null, key: 'region' | 'store' | 'section', value: string | null): ReachAt | null {
  const now = chosenFor(at, lines)
  if (key === 'section') {
    const store = now.store ?? lines.find(l => l.section === value)?.store
    if (value && store) return { kind: 'section', store, section: value }
    return store ? { kind: 'store', store } : null
  }
  if (key === 'store') {
    if (value) return { kind: 'store', store: value }
    const region = lines.find(l => l.store === now.store)?.region ?? now.region
    return region ? { kind: 'region', region } : null
  }
  return value ? { kind: 'region', region: value } : null
}
