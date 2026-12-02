// #1498: a row's grids as stored, for Act as's record of a change and for Undo to put back.
import type { sql } from './db'
import type { TableMeta } from './meta'
import { tableRelation } from './table-engine'

type Row = Record<string, unknown>

/** Each grid's rows of a row, as stored, read through `db`; null for a Table with no grid. */
export async function gridRows(meta: TableMeta, rowId: string, db: typeof sql): Promise<Record<string, Row[]> | null> {
  const grids = meta.columns.filter((c) => c.column_type === 'Sub-table')
  if (!grids.length) return null
  const out: Record<string, Row[]> = {}
  for (const grid of grids)
    out[grid.column_name] = [...await db`select * from ${db(await tableRelation(grid.row_table!))}
      where parent = ${rowId} and parenttype = ${meta.name} and parentfield = ${grid.column_name} order by position`]
  return out
}
