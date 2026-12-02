// #1501: a column declares what it holds, and that alone decides its alignment, its digits and its
// format, for the header and the cells together.
import { render } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import {
  cellClasses, DataList, deltaClasses, fmtColumn, headCellClasses, kindOfColumnType, kindOfValues,
  type ColumnKind, type DataColumn,
} from '@featherbase/shop-floor'
import { columnAlignments } from './table-alignment'

const KINDS: ColumnKind[] = ['money', 'count', 'percent', 'delta', 'text', 'person', 'status', 'date']
const align = (classes: string) => (/\btext-right\b/.test(classes) ? 'right' : /\btext-center\b/.test(classes) ? 'center' : 'left')

describe('the column kind decides the alignment and the digits', () => {
  test.each(KINDS)('a %s header aligns the same way as its cells', (kind) => {
    expect(align(headCellClasses({ kind }))).toBe(align(cellClasses({ kind })))
  })
  test('numbers are right-aligned with tabular digits; text, people, statuses and dates are left-aligned', () => {
    for (const kind of ['money', 'count', 'percent', 'delta'] as const) expect(cellClasses({ kind })).toMatch(/\btext-right\b.*\btabular-nums\b/)
    for (const kind of ['text', 'person', 'status', 'date'] as const) {
      expect(align(cellClasses({ kind }))).toBe('left')
      expect(cellClasses({ kind })).not.toMatch(/tabular-nums/)
    }
  })
  test('a header sits on the bottom edge and a cell on the top edge', () => {
    expect(headCellClasses()).toMatch(/\balign-bottom\b/)
    expect(cellClasses()).toMatch(/\balign-top\b/)
  })
  test("a call site's padding replaces the recipe's, not adds to it", () => {
    const head = headCellClasses({ className: 'p-0' }).split(' ')
    expect(head).toContain('p-0')
    expect(head.filter((c) => /^p[xytb]?-/.test(c))).toEqual(['p-0'])
  })
})

describe("a Table's own column type gives its kind", () => {
  test.each([
    ['Currency', 'money'], ['Int', 'count'], ['Float', 'count'], ['Percent', 'percent'],
    ['Date', 'date'], ['Datetime', 'date'], ['Data', 'text'], ['Choice', 'text'], ['Reference', 'text'], ['Check', 'text'],
  ])('%s is %s', (type, kind) => expect(kindOfColumnType(type)).toBe(kind))
  test('a column known only by its values is a count when every value there is a number', () => {
    expect(kindOfValues([1, null, 2.5, ''])).toBe('count')
    expect(kindOfValues([1, 'two'])).toBe('text')
    expect(kindOfValues([null, ''])).toBe('text')
  })
})

describe('the column kind decides the format', () => {
  test('money is the readable lakh/crore format', () => {
    expect(fmtColumn('money', 8_174_000)).toBe('₹81.74 L')
    expect(fmtColumn('money', null)).toBe('—')
  })
  test('a delta is signed, with a true minus, and blank at zero', () => {
    expect(fmtColumn('delta', 817_000)).toBe('+₹8.17 L')
    expect(fmtColumn('delta', -150_000)).toBe('−₹1.50 L')
    expect(fmtColumn('delta', 0)).toBe('')
    expect(fmtColumn('delta', 0.3)).toBe('')
    expect(fmtColumn('delta', null)).toBe('')
  })
  test('a delta is green when positive, red when negative, plain at zero', () => {
    expect(deltaClasses(817_000)).toBe('text-positive')
    expect(deltaClasses(-150_000)).toBe('text-negative')
    expect(deltaClasses(0)).toBe('')
  })
  test('a date reads DD-Mon-YYYY', () => {
    expect(fmtColumn('date', '2026-12-02')).toBe('02-Dec-2026')
    expect(fmtColumn('date', '2026-12-02T10:00:00Z')).toBe('02-Dec-2026')
    expect(fmtColumn('date', new Date(2026, 11, 2))).toBe('02-Dec-2026')
  })
  test('counts, percentages and text', () => {
    expect(fmtColumn('count', 123_456)).toBe('1,23,456')
    expect(fmtColumn('percent', 12.34)).toBe('12.3%')
    expect(fmtColumn('person', 'A Person')).toBe('A Person')
    expect(fmtColumn('status', '')).toBe('—')
  })
})

test('in a drawn list, every header lines up with its cells', () => {
  interface Line { name: string; sales: number; gap: number; day: string }
  const columns: DataColumn<Line>[] = [
    { key: 'name', header: 'Subcategory', cell: (l) => l.name },
    { key: 'sales', header: 'Sales', kind: 'money', cell: (l) => fmtColumn('money', l.sales) },
    { key: 'gap', header: 'Gap', kind: 'delta', cell: (l) => fmtColumn('delta', l.gap) },
    { key: 'day', header: 'Day', kind: 'date', cell: (l) => fmtColumn('date', l.day) },
  ]
  const { container } = render(
    <DataList caption="Lines" layout="table" columns={columns} rowKey={(l) => l.name} empty={{ title: 'None', action: null }}
      rows={[{ name: 'Shirts', sales: 8_174_000, gap: -150_000, day: '2026-12-02' }, { name: 'Sarees', sales: 90_000, gap: 0, day: '2026-12-01' }]} />,
  )
  expect(columnAlignments(container.querySelector('table')!)).toEqual([
    { header: 'left', cells: ['left'] },
    { header: 'right', cells: ['right'] },
    { header: 'right', cells: ['right'] },
    { header: 'left', cells: ['left'] },
  ])
})
