// #1496: who is named on rows, as one answer for every screen, the Admin's and each app's. For rows
// of a Table the caller may read and the person columns asked for: each person's name, their label
// (code · role · place, #1345) and, when the person was put there by a tester acting as them, that
// tester (act_as_change, #1469). Apps draw it with PersonLabel; none works it out itself.
import type { PersonLabel } from 'shared'
import { AppError } from './errors'
import { actingByColumn } from './act-as'
import { actorNames } from './actor-names'
import { getList } from './query'
import { getMeta, ROW_KEY } from './meta'
import { personLabels } from './person-labels'

export interface NamedPerson { id: string; name: string; label?: PersonLabel; can_open: boolean }
export type RowPerson = NamedPerson & { acting?: { tester: NamedPerson } }

/** Columns every Table names a person in. */
const STAMPS = ['created_by', 'updated_by', 'retired_by']

export async function rowPeople(table: unknown, rows: unknown, columns: unknown, viewer: string): Promise<Record<string, Record<string, RowPerson>>> {
  if (typeof table !== 'string' || !Array.isArray(rows) || rows.length > 500 || rows.some((r) => typeof r !== 'string')
    || !Array.isArray(columns) || !columns.length || columns.length > 12 || columns.some((c) => typeof c !== 'string'))
    throw new AppError('ValidationError', 'Expected { table, rows: [row id, …] (at most 500), columns: [person column, …] }')
  const meta = await getMeta(table)
  const people = (columns as string[]).filter((c) => STAMPS.includes(c)
    || meta.columns.some((d) => d.column_name === c && d.column_type === 'Reference' && d.reference_table === 'Person'))
  const strange = (columns as string[]).filter((c) => !people.includes(c))
  if (strange.length) throw new AppError('ValidationError', `${strange.join(', ')} ${strange.length === 1 ? 'is not a column' : 'are not columns'} of ${meta.name} that name a person`)
  if (!rows.length) return {}
  // Only rows, and columns, the viewer may read.
  const readable = (await getList(meta.name, { fields: [ROW_KEY, 'updated_at', ...people], filters: [[ROW_KEY, 'in', rows]],
    limit_page_length: rows.length, with_retired: true }, viewer)).data
  if (!readable.length) return {}
  const byRow = new Map(readable.map((r) => [String(r[ROW_KEY]), r]))
  const marks = await actingByColumn(meta.name, byRow, people)
  const ids = new Set<string>()
  for (const r of readable) for (const c of people) if (typeof r[c] === 'string' && r[c]) ids.add(r[c] as string)
  for (const m of marks.values()) for (const x of Object.values(m)) ids.add(x.tester)
  const [names, labels] = await Promise.all([actorNames(ids), personLabels([...ids], viewer)])
  const named = (id: string): NamedPerson => ({ id, name: names.get(id) ?? 'Unknown person', ...(labels.has(id) ? { label: labels.get(id) } : {}), can_open: labels.has(id) })
  const out: Record<string, Record<string, RowPerson>> = {}
  for (const [rowId, r] of byRow) {
    for (const c of people) {
      if (typeof r[c] !== 'string' || !r[c]) continue
      const mark = marks.get(rowId)?.[c]
      ;(out[rowId] ??= {})[c] = { ...named(r[c] as string), ...(mark ? { acting: { tester: named(mark.tester) } } : {}) }
    }
  }
  return out
}
