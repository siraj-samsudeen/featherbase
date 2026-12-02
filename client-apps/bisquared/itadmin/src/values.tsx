import { Chip, RecordLink, chipHue, fmtDate, fmtExact, statusHue } from '@featherbase/shop-floor'
import type { Column } from './api'
import type { Titles } from './load'

/** One stored value, shown the way its column type reads. */
export function CellValue({ column, value, titles }: { column: Column; value: unknown; titles?: Titles }) {
  if (value === null || value === undefined || value === '') return <span className="text-ink-subtle">—</span>
  switch (column.column_type) {
    case 'Reference': {
      const rowId = String(value)
      const table = column.reference_table ?? ''
      return <RecordLink table={table} rowId={rowId} name={titles?.get(table)?.get(rowId) ?? rowId} />
    }
    case 'Choice': {
      const word = String(value)
      const hue = APP_STATUS[word.toLowerCase()] ?? statusHue(word) ?? chipHue(word)
      return <Chip hue={hue} compact>{word}</Chip>
    }
    case 'Currency': return <span className="tabular-nums">{fmtExact(Number(value))}</span>
    case 'Int': case 'Float': return <span className="tabular-nums">{Number(value).toLocaleString('en-IN')}</span>
    case 'Date': return <>{fmtDate(String(value).slice(0, 10))}</>
    case 'Check': return <>{value ? 'Yes' : 'No'}</>
    case 'Attach': case 'Attach Image': return <a className="text-action" href={String(value)} target="_blank" rel="noreferrer">Open file</a>
    default: return <>{String(value)}</>
  }
}

/** This app's own status words, in the shared status colours: green in use, amber not yet or held up, grey finished. */
const APP_STATUS: Record<string, 'green' | 'amber' | 'grey'> = {
  'in use': 'green', 'in stock': 'amber', 'in repair': 'amber', 'trial': 'amber',
  'paid': 'green', 'unpaid': 'amber', 'partly paid': 'amber',
}

export const columnLabel =(column: Column) => column.label?.trim() || column.column_name
export const isNumeric = (column: Column) => ['Currency', 'Int', 'Float'].includes(column.column_type)
