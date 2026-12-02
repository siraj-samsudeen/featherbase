import { createContext, useContext } from 'react'
import { cx, recipe } from './cx'
import { fmtCount, fmtDate, fmtDay, fmtINR, fmtPct } from './format'

// #1348 (board 2, Site list): every table's look, shared by the Admin list, Dash's Grid and DataList. The
// header is a quiet-fill band; rows are told apart by space and the hover tint, never a line. Comfortable
// (44px, 14px text) is the default; Compact Rows is 32px, 13px text, a faint zebra, and chips without dots.

export type RowDensity = 'comfortable' | 'compact'

/** The rows' density, for what draws inside a cell (a chip drops its dot in Compact Rows). */
export const RowDensityContext = createContext<RowDensity>('comfortable')
export const useRowDensity = () => useContext(RowDensityContext)

// #1501: a column declares what it holds, and that alone decides its alignment, its digits and its
// format, for the header and the cells together. No screen sets text-align on a table cell by hand
// (apps/web/test/table-align-guard.test.ts): a header always lines up with its values.

/** What a column holds. Numbers (money, count, percent, delta) are right-aligned with tabular digits; the rest left. */
export type ColumnKind = 'money' | 'count' | 'percent' | 'delta' | 'text' | 'person' | 'status' | 'date'

const NUMBER_KINDS: ReadonlySet<ColumnKind> = new Set(['money', 'count', 'percent', 'delta'])

/** True for a column of numbers. */
export const isNumberKind = (kind: ColumnKind = 'text') => NUMBER_KINDS.has(kind)

/** The alignment and digits of a column's header and cells: numbers right with stacked digits, text left. */
export function columnAlignClasses(kind: ColumnKind = 'text'): string {
  return isNumberKind(kind) ? 'text-right tabular-nums' : 'text-left'
}

/** The same alignment for a flex box inside a cell (a sortable header's button). */
export function columnJustifyClasses(kind: ColumnKind = 'text'): string {
  return isNumberKind(kind) ? 'justify-end text-right tabular-nums' : 'justify-start text-left'
}

/**
 * A Table's own column, by its column type: Currency, Int, Float and Percent are numbers, every other
 * type is text. Date and Datetime read as dates. (The platform list keeps its own value format, which
 * honours the currency and precision settings; the kind gives it the alignment and digits.)
 */
export function kindOfColumnType(columnType: string | null | undefined): ColumnKind {
  switch (columnType) {
    case 'Currency': return 'money'
    case 'Int': case 'Float': return 'count'
    case 'Percent': return 'percent'
    case 'Date': case 'Datetime': return 'date'
    default: return 'text'
  }
}

/**
 * A column known only by its values (a script report's result, a spreadsheet being imported): a count when
 * every value that is there is a number, otherwise text.
 */
export function kindOfValues(values: readonly unknown[]): ColumnKind {
  const present = values.filter((v) => v != null && v !== '')
  return present.length > 0 && present.every((v) => typeof v === 'number' && Number.isFinite(v)) ? 'count' : 'text'
}

/** A delta's colour: green above zero, red below, nothing at zero or blank. */
export function deltaClasses(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || Math.round(value) === 0) return ''
  return value > 0 ? 'text-positive' : 'text-negative'
}

/**
 * A value as its column shows it: money in the readable lakh/crore format, a delta signed (+₹8.17 L,
 * −₹1.50 L) and blank at zero, a date as DD-Mon-YYYY. Text, people and statuses as written; blank is —.
 */
export function fmtColumn(kind: ColumnKind, value: unknown): string {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : null
  switch (kind) {
    case 'money': return fmtINR(n)
    case 'count': return fmtCount(n)
    case 'percent': return fmtPct(n)
    case 'delta':
      if (n == null || !Number.isFinite(n) || Math.round(n) === 0) return ''
      // A true minus sign, the width of the plus, so signed figures stack.
      return fmtINR(n, { signed: true }).replace(/^-/, '−')
    case 'date':
      if (value instanceof Date) return fmtDay(value)
      return typeof value === 'string' && value ? fmtDate(value.slice(0, 10)) : '—'
    default:
      return value == null || value === '' ? '—' : String(value)
  }
}

/** A header cell: 36px, quiet fill, a 12.5/500 grey label, the band's ends rounded. It sits on the bottom edge. */
export function headCellClasses({ kind, first = false, last = false, className }: { kind?: ColumnKind; first?: boolean; last?: boolean; className?: string } = {}): string {
  return recipe(
    cx('h-9 bg-subtle px-3 pb-2 align-bottom text-[12.5px] font-medium whitespace-nowrap text-ink-subtle', columnAlignClasses(kind), first && 'rounded-l-lg', last && 'rounded-r-lg'),
    className,
  )
}

/**
 * A body cell, sitting on the top edge, so a cell that wraps keeps its first line level with its row.
 * Put `group` on its row: hover and the selected row (aria-selected) tint the whole row.
 */
export function cellClasses({ kind, density = 'comfortable', first = false, last = false, className }: {
  kind?: ColumnKind; density?: RowDensity; first?: boolean; last?: boolean; className?: string
} = {}): string {
  return recipe(
    cx(
      'px-3 align-top',
      columnAlignClasses(kind),
      density === 'compact' ? 'h-8 py-1.5 text-[13px] group-even:bg-subtle' : 'h-11 py-3 text-sm',
      'group-hover:bg-hover group-aria-selected:bg-hover',
      first && 'rounded-l-lg',
      last && 'rounded-r-lg',
    ),
    className,
  )
}

/** The table element: separate cells, so a sticky cell keeps its fill and the rounded ends show. */
export const TABLE_CLASSES = 'w-full border-separate border-spacing-0'
