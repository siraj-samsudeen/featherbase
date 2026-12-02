// The review table (TL-13..TL-19, TL-25): column blocks (Feather Forecast · Last year · Last month · AOP; Siraj's order, 28-Nov), each
// with the measures Show picked, then Value vs and Built from. Rows come in already in order, one per visible
// row (a subcategory, a group, a level of a tree; levels.ts turns a hierarchy into them); clicking a row opens
// the page's own panel under it, as wide as the visible table. The look is Shop Floor's TableLook, written out
// in forecasting.css because the column bands and the pinned first column are not in TableLook yet.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, PartsBar, columnAlignClasses, cx, deltaClasses, fmtColumn, type ColumnKind } from '@featherbase/shop-floor'
import { Hover } from './Hover'
import { asp, contributions, count, inr, pc, shares, type Group, type Line } from './model'
import { VsAop } from './Aop'
import type { Header } from './review'
import type { ViewChoices } from './ReviewToolbar'

export type Item = Line | Group
export interface TableRow {
  /** Unique among the rows; the open row's key. `data-n` carries `dataName` (or the key) for tests and jumps. */
  key: string; dataName?: string; item: Item
  /** What the first cell shows (a RecordLink, a group tag, a level name), and anything after it (status pills). */
  label: ReactNode; after?: ReactNode
  /** A line under the label (a group's "Moved in opposite directions"). */
  note?: ReactNode
  /** Look: 'band' (a group's violet band), 'head' (a taller first row of a band), 'member' (indented under a group). */
  look?: ('band' | 'head' | 'member')[]
  /** How far down a tree the row is (0 at the top); each step indents the name. */
  depth?: number
  /** Whether clicking it opens a panel. */
  opens?: boolean
  /** A muted line under the name (a floor's "10 sections · 36 subcategories", a section's Team Leader). */
  sub?: ReactNode
  /** A tree node: clicking runs this instead of opening a panel, and `expanded` turns its chevron. */
  onClick?: () => void
  expanded?: boolean
  /** #1509: a panel drawn under the row whatever it opens (a total's change form). */
  extra?: ReactNode
}
/** What the managers' tables sort by, from three headings: Feather Forecast (biggest first), Last year under
 *  Value vs (biggest change in rupees first), AOP under Value vs (furthest behind the plan first). */
export type SortKey = 'size' | 'ly' | 'aop'
export const SORTERS: Record<SortKey, (a: { fc: number; ly: number; aop: number }, b: { fc: number; ly: number; aop: number }) => number> = {
  size: (a, b) => b.fc - a.fc,
  ly: (a, b) => Math.abs(b.fc - b.ly) - Math.abs(a.fc - a.ly),
  aop: (a, b) => (a.fc - a.aop) - (b.fc - b.aop),
}
type Block = [string, string, string, string]

/** #1500 D17: a row's Final: a line's agreed number, or a group's lines' Finals added up, so its Change (Final less
 *  Feather Forecast) nets every change under it. */
export const finalOfItem = (item: Item, finalOf: (line: Line) => number): number =>
  ('members' in item ? item.members.reduce((t, m) => t + finalOf(m), 0) : finalOf(item))

/** Each row's parent, by key ('' for the top): the nearest row above it one level up, a row's level being its tree
 *  depth, or 1 for a group's member. Rows with one parent are siblings, whose shares come to 100%. */
export function parentsOf(rows: Pick<TableRow, 'key' | 'depth' | 'look'>[]): Map<string, string> {
  const parent = new Map<string, string>(), stack: string[] = []
  for (const r of rows) {
    const lv = r.depth ?? ((r.look ?? []).includes('member') ? 1 : 0)
    stack.length = lv
    parent.set(r.key, lv ? stack[lv - 1] ?? '' : '')
    stack[lv] = r.key
  }
  return parent
}

export function MeasureTable({ header, view, rows, total, totalLabel = 'Section', firstHeading = 'Subcategory', open, onToggle, panel, flash, vsAop = false, sort, onSort, valueOnly, rowEnd, finalOf, totalAfter, totalExtra }: {
  header: Header; view: ViewChoices; rows: TableRow[]; total: Item; totalLabel?: string; firstHeading?: string
  /** #1500 D14: a line's agreed number (its Feather Forecast when unchanged). Given, the table opens with Final and
   *  Change; a group's Final is its lines' Finals added up, so its Change nets everything under it. */
  finalOf?: (line: Line) => number
  /** The managers' columns: AOP always shown, and Feather Forecast against it under Value vs (no Gap to AOP column:
   *  the KPI tile carries the gap, owner 27-Nov-2026). */
  vsAop?: boolean
  /** The heading the rows are sorted by (marked ↓); with onSort the three headings sort when clicked. */
  sort?: SortKey; onSort?: (k: SortKey) => void
  open: string | null; onToggle: (key: string | null) => void
  /** A row whose quantity means nothing (pieces of different categories, RB 28-Nov) shows its value only. */
  valueOnly?: (item: Item) => boolean
  /** #1509: what follows the total row's name (Change total), and a panel under it. */
  totalAfter?: ReactNode; totalExtra?: ReactNode
  /** A last cell on each row (RB's ⓘ, opening the row's card in the side pane). */
  rowEnd?: (row: TableRow) => ReactNode
  /** The panel an open row shows, given its width (the visible table's). */
  panel: (row: TableRow, width: number | undefined) => ReactNode
  /** A row to scroll to the top and flash; a new `n` flashes it again. */
  flash?: { key: string; n: number } | null
}) {
  const { month } = header
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number>()
  useLayoutEffect(() => {
    const measure = () => setWidth(scroller.current?.clientWidth)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  useEffect(() => {
    if (!flash) return
    const row = scroller.current?.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(flash.key)}"]`)
    if (!row) return
    row.scrollIntoView({ block: 'start', behavior: 'instant' })
    window.scrollBy(0, -12)
    row.classList.remove('fr-flash'); void row.offsetWidth; row.classList.add('fr-flash')
  }, [flash])

  const blocks: Block[] = [
    ['fc', 'fq', 'Feather Forecast', `Feather Forecast for ${month.name}`],
    ['ly', 'lyq', 'Last year', `${month.name} ${month.year - 1}`],
    ['r31', 'r31q', `Last month (${month.days}-day rate)`, `Last 28 days to ${header.cutOff}, as a rate per day × ${month.name}'s ${month.days} days`],
    ...(view.aop || vsAop ? [['aop', 'aq', 'AOP', `The annual plan for ${month.label}`] as Block] : []),
  ]
  const sortable = (k: SortKey, text: ReactNode, tip: string) => onSort
    ? <button type="button" className="fr-sort" aria-pressed={sort === k} title={`${tip}. ${sort === k ? 'Rows are sorted by this' : 'Click to sort by this'}`}
      onClick={() => onSort(k)}>{text}{sort === k && <span aria-hidden> ↓</span>}</button>
    : text
  const measures = ({ all: ['v', 'q', 'a'], vq: ['v', 'q'], v: ['v'], q: ['q'] } as const)[view.measure]
  // Value vs: last year and last month; the managers' tables add AOP, their sort (the Team Leader's never does, b93dacc16)
  const showAop = vsAop
  const vs = showAop ? 3 : 2
  type M = 'v' | 's' | 'q' | 'a'
  // Feather Forecast and Last year each end in a Share column: the row's value among its siblings (rows with the same
  // parent, parentsOf), so siblings come to 100% and the total row shows 100%
  const SHARED = new Set(['fc', 'ly'])
  const colsOf = (b: Block): M[] => [...measures, ...(SHARED.has(b[0]) ? ['s' as const] : [])]
  const parentOf = parentsOf(rows)
  // each sibling group's shares, rounded together so they show exactly 100% (largest remainder)
  const shareOf = new Map<string, string>()
  for (const k of SHARED) for (const parent of new Set(parentOf.values())) {
    const sibs = rows.filter(x => parentOf.get(x.key) === parent)
    contributions(sibs.map(x => (x.item as unknown as Record<string, number>)[k] || 0)).forEach((t, i) => shareOf.set(`${k}|${sibs[i].key}`, t))
  }
  const share = (key: string | null, l: Item, k: string) => {
    const v = (l as unknown as Record<string, number>)[k] || 0
    return key == null ? (v ? '100%' : '—') : shareOf.get(`${k}|${key}`) ?? '—'
  }
  // #1501: each column's kind aligns its header and cells and stacks its digits
  const KIND: Record<M, ColumnKind> = { v: 'money', s: 'percent', q: 'count', a: 'money' }
  const al = (kind: ColumnKind) => columnAlignClasses(kind)
  const fin = (l: Item) => finalOfItem(l, finalOf!)
  const agreed = (l: Item) => {
    if (!finalOf) return null
    const f = fin(l), change = f - l.fc
    return <>
      <td className={cx('fr-final', al('money'))}>{fmtColumn('money', f)}</td>
      <td className={cx('fr-change', al('delta'), deltaClasses(change))}>{fmtColumn('delta', change)}</td>
    </>
  }
  const columns = 1 + (finalOf ? 2 : 0) + blocks.reduce((t, b) => t + colsOf(b).length, 0) + vs + 1 + (rowEnd ? 1 : 0)
  const cell = (l: Item, [k, q]: Block, m: M, first: boolean, cls: string, key: string | null) => {
    const at = (o: Item, key: string) => (o as unknown as Record<string, number>)[key]
    const v = at(l, k), qty = at(l, q)
    const blank = (m === 'q' || m === 'a') && valueOnly?.(l)
    return <td key={`${k}${m}`} className={cx(first && 'fr-b0', m === 's' && 'fr-share', cls, al(KIND[m]))}>{blank ? '' : m === 'v' ? inr(v) : m === 's' ? share(key, l, k) : m === 'q' ? count(qty) : asp(v, qty)}</td>
  }
  const figures = (l: Item, strong: boolean, key: string | null) => <>
    {blocks.map((b, bi) => colsOf(b).map((m, mi) => cell(l, b, m, mi === 0, m === 's' ? 'fr-dim' : strong && bi === 0 ? 'fr-fc' : strong ? 'fr-dim' : '', key)))}
    <td className={cx('fr-b0', al('percent'))}>{pc(l.fc, l.ly)}</td><td className={al('percent')}>{pc(l.fc, l.r31)}</td>
    {showAop && <td className={al('percent')}>{vsAop ? <VsAop o={l} /> : pc(l.fc, l.aop)}</td>}
    <td className={cx('fr-b0', al('text'))}>{l.fc > 0 && <PartsBar parts={shares(l)} shape={view.shape} />}</td>
  </>

  return (
    <div className="fr-scroll" ref={scroller}>
      <table className={vsAop ? "fr-table fr-table-mgr" : "fr-table"}>
        <thead>
          <tr className="fr-blocks"><th />{finalOf && <th colSpan={2} className="fr-b0" />}
            {blocks.map((b, i) => <th key={b[2]} colSpan={colsOf(b).length} className="fr-b0 text-center">{i === 0 && onSort ? sortable('size', b[2], `${b[3]}, biggest first`) : <Hover text={b[3]}>{b[2]}</Hover>}</th>)}
            <th colSpan={vs} className="fr-b0 text-center"><Hover text={`Feather Forecast's value against last year, last month${showAop ? ' and the AOP' : ''}`}>Value vs</Hover></th>
            <th className={cx('fr-b0', al('text'))}>Built from</th>{rowEnd && <th />}</tr>
          <tr><th className={al('text')}><span className="fr-first" title={firstHeading}>{firstHeading}</span></th>
            {finalOf && <><th className={cx('fr-b0', al('money'))}><Hover text="The agreed number: a change made or approved, else Feather Forecast">Final</Hover></th>
              <th className={al('delta')}><Hover text="Final less Feather Forecast; blank when nothing changed">Change</Hover></th></>}
            {blocks.map(b => colsOf(b).map((m, i) => <th key={b[2] + m} className={cx(i === 0 && 'fr-b0', al(KIND[m]))}>{m === 's'
              ? <Hover text={`Each row's part of the rows beside it at the same level (they add up to 100%): ${b[0] === 'fc' ? 'Feather Forecast' : `${month.name} ${month.year - 1}`}`}>Share</Hover>
              : { v: 'Value', q: 'Qty', a: 'ASP' }[m]}</th>))}
            <th className={cx('fr-b0', al('percent'))}>{onSort ? sortable('ly', vsAop ? <>Last<br />year</> : 'Last year', `${month.name} ${month.year - 1}, biggest change in rupees first`) : <Hover text={`${month.name} ${month.year - 1}`}>Last year</Hover>}</th>
            <th className={al('percent')}><Hover text={`Last 28 days at ${month.name}'s ${month.days} days`}>{vsAop ? <>Last<br />month ({month.days}-day)</> : `Last month (${month.days}-day)`}</Hover></th>
            {showAop && <th className={al('percent')}>{onSort ? sortable('aop', 'AOP', 'Feather Forecast against the annual plan, furthest behind first') : <Hover text={`The annual plan for ${month.label}`}>AOP</Hover>}</th>}<th className="fr-b0" />{rowEnd && <th />}</tr>
        </thead>
        <tbody>{rows.map(r => {
          const isOpen = r.onClick ? Boolean(r.expanded) : open === r.key, look = r.look ?? []
          return (
            <Fragment key={r.key}>
              <tr className={['fr-row', look.includes('band') && 'fr-band', look.includes('head') && 'fr-ghead', look.includes('member') && 'fr-member', r.sub && 'fr-tall'].filter(Boolean).join(' ')}
                data-key={r.key} data-n={r.dataName ?? r.key} aria-selected={isOpen && !r.onClick} aria-expanded={r.opens === false ? undefined : isOpen}
                onClick={e => { if (r.opens === false) return; if ((e.target as HTMLElement).closest('a') && (e.metaKey || e.ctrlKey || e.shiftKey)) return; if (r.onClick) r.onClick(); else onToggle(isOpen ? null : r.key) }}>
                <td className={al('text')} style={r.depth ? { paddingLeft: 10 + (vsAop ? 16 : 26) * r.depth } : undefined}>
                  <span className="fr-name"><span className="fr-twisty" aria-hidden>{r.opens !== false && <ChevronRight size={14} className={cx('transition-transform motion-reduce:transition-none', isOpen && 'rotate-90')} />}</span>{r.label}{r.after}</span>
                  {r.note && <span className="fr-gwhy">{r.note}</span>}
                  {r.sub && <span className="fr-sub" style={r.depth ? { marginLeft: 22 } : undefined}>{r.sub}</span>}
                </td>
                {agreed(r.item)}
                {figures(r.item, true, r.key)}
                {rowEnd && <td className="fr-rowend">{rowEnd(r)}</td>}
              </tr>
              {r.extra && <tr className="fr-panelrow"><td colSpan={columns}><div className="fr-panel" style={width ? { width } : undefined}>{r.extra}</div></td></tr>}
              {isOpen && !r.onClick && <tr className="fr-panelrow"><td colSpan={columns}>{panel(r, width)}</td></tr>}
            </Fragment>)
        })}</tbody>
        <tfoot><tr><td className={al('text')}><span className="fr-name">{totalLabel}{totalAfter}</span></td>{agreed(total)}{figures(total, false, null)}{rowEnd && <td />}</tr>
          {totalExtra && <tr className="fr-panelrow"><td colSpan={columns}><div className="fr-panel" style={width ? { width } : undefined}>{totalExtra}</div></td></tr>}</tfoot>
      </table>
    </div>
  )
}
