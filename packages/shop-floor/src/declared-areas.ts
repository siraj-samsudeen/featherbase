import type { AreaAxis, AreaRow } from './AreaPicker'

// #1541 (#1282 G1–G6): the areas an app declares in featherbase.json (`areas`: Location, Merchandise …), read for the
// shared area picker. The Admin and each app used to keep their own copy of this walk. Each column is the platform's
// own list read, as the viewer may see it, and each count under a row is how many rows of the next level they may
// see under it, never the Table's total. The caller says only how a level's rows are read.

/** One condition of a list read: column, operator, value. */
export type AreaFilter = [string, string, unknown]

/** One level of a declared area, as featherbase.json writes it. */
export interface DeclaredAreaLevel {
  table: string
  /** The column that names a row. */
  title: string
  /** The column linking a row to the level above; none on the first level. */
  parent?: string
  label: string
  plural: string
  /** What an admin screen calls the level, where it differs (a staff screen's "Store" is the Admin's "Site"). */
  adminLabel?: string
  adminPlural?: string
  /** Which of the Table's rows are this level's at all. */
  filters?: AreaFilter[]
}

export interface DeclaredArea {
  name: string
  /** What the area is with nothing picked: "Whole company". */
  whole: string
  levels: DeclaredAreaLevel[]
}

/** One read the picker needs: a level's rows under the row picked above it (`under` is empty at the top). */
export interface AreaRead {
  level: DeclaredAreaLevel
  under: AreaFilter[]
  fields: string[]
  limit: number
  orderBy?: string
}

/** A list read's answer: the rows, and how many match in all. */
export interface AreaRows { data: Record<string, unknown>[]; total: number }

/** The most rows one column lists. */
export const AREA_COLUMN_ROWS = 500

/** The declared areas as the picker's axes, in a staff screen's words or an admin screen's. */
export function areaAxes(declared: DeclaredArea[], screen: 'staff' | 'admin' = 'staff'): AreaAxis[] {
  return declared.map(area => ({
    name: area.name, whole: area.whole,
    levels: area.levels.map(level => ({
      table: level.table,
      label: (screen === 'admin' && level.adminLabel) || level.label,
      plural: (screen === 'admin' && level.adminPlural) || level.plural,
    })),
  }))
}

/** Every declared level, by its Table. */
export function areaLevels(declared: DeclaredArea[]): Map<string, DeclaredAreaLevel> {
  return new Map(declared.flatMap(area => area.levels.map(level => [level.table, level] as const)))
}

/** The usual filters of a read: the level's own, then the narrowing under the row picked. */
export const areaFilters = (read: AreaRead): AreaFilter[] => [...read.level.filters ?? [], ...read.under]

/**
 * The picker's `load`: a column's rows under the row picked before it, each with how many of the next level it
 * holds. A count the viewer may not read is left off, and its row stays to pick. `rows` is the caller's list read
 * (most pass `areaFilters(read)` to the platform's list); a level that needs a rule of its own answers it there.
 */
export function areaLoader(levels: ReadonlyMap<string, DeclaredAreaLevel>, rows: (read: AreaRead) => Promise<AreaRows>) {
  const under = (level: DeclaredAreaLevel, parent: string | null): AreaFilter[] => (parent && level.parent ? [[level.parent, '=', parent]] : [])
  return async (axis: AreaAxis, level: number, parent: AreaRow | null): Promise<AreaRow[]> => {
    const here = levels.get(axis.levels[level]!.table)!
    const { data } = await rows({ level: here, under: under(here, parent?.id ?? null), fields: ['row_id', here.title], limit: AREA_COLUMN_ROWS, orderBy: `${here.title} asc` })
    const below = axis.levels[level + 1]
    const next = below ? levels.get(below.table)! : undefined
    return Promise.all(data.map(async (row) => {
      const id = String(row.row_id)
      const name = String(row[here.title] ?? '').trim() || id
      if (!next) return { id, name }
      const total = await rows({ level: next, under: under(next, id), fields: ['row_id'], limit: 1 }).then(r => r.total, () => undefined)
      return total === undefined ? { id, name } : { id, name, count: total }
    }))
  }
}
