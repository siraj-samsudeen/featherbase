// My Section's category totals (RB, 09-Dec-2026): the section's own people pick a category and change its total,
// as well as each subcategory on its own. The same Change total form a manager's page opens (#1509): the new total
// spreads to the category's subcategories in proportion to Feather Forecast, as ordinary per-line changes sharing one
// batch named Store › Section › Category; a Team Leader's lines wait for the Store Manager like each of their changes.
import { useMemo, useState } from 'react'
import { ChipButton, Notice } from '@featherbase/shop-floor'
import { inr, type Line } from '../shared/model'
import { TotalChangeForm, type TotalChange } from '../shared/TotalChangeForm'
import type { TotalPath } from '../shared/totals'
import { Writes } from '../shared/LookOnly'

/** The section's categories, largest Feather Forecast first, each with its subcategories. */
export function categoriesOf(lines: Line[]): { name: string; lines: Line[]; fc: number }[] {
  const by = new Map<string, Line[]>()
  for (const l of lines) by.set(l.category, [...(by.get(l.category) ?? []), l])
  return [...by].map(([name, ls]) => ({ name, lines: ls, fc: ls.reduce((t, l) => t + l.fc, 0) })).sort((a, b) => b.fc - a.fc)
}

/** The batch path of a category's total on one section's page. */
export const categoryPath = (store: string, section: string, category: string): TotalPath => [['Store', store], ['Section', section], ['Category', category]]

export function CategoryTotals({ store, section, lines, finalOf, hrefFor, aop, final = false, onSave }: {
  store: string; section: string; lines: Line[]
  /** The viewer's change is final at once (a Store Manager), not sent for approval. */
  final?: boolean
  /** A line's agreed number on this page (the Final column). */
  finalOf: (l: Line) => number
  hrefFor: (l: Line) => string
  aop?: boolean
  onSave: (c: TotalChange) => Promise<void>
}) {
  const cats = useMemo(() => categoriesOf(lines), [lines])
  const [open, setOpen] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const picked = cats.find(c => c.name === open)
  return (
    <Writes>
      <div className="fr-cat-totals" data-testid="category-totals">
        <span className="fr-dim">Change a category's total:</span>
        {cats.map(c => (
          <ChipButton key={c.name} aria-expanded={open === c.name} onClick={() => { setSaved(null); setOpen(open === c.name ? null : c.name) }}>
            {c.name} <span className="fr-dim">{inr(c.lines.reduce((t, l) => t + finalOf(l), 0))}</span>
          </ChipButton>))}
      </div>
      {saved && <Notice tone="positive">{saved}</Notice>}
      {picked && <TotalChangeForm key={picked.name} path={categoryPath(store, section, picked.name)} lines={picked.lines} finalOf={finalOf} hrefFor={hrefFor} aop={aop}
        onSave={async c => {
          await onSave(c)
          setOpen(null)
          setSaved(`${picked.name}: the change to ${c.items.length} ${c.items.length === 1 ? 'subcategory' : 'subcategories'} ${final ? 'is saved' : 'is sent to the Store Manager'}.`)
        }} onCancel={() => setOpen(null)} />}
    </Writes>
  )
}
