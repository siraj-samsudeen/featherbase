import { createHash } from 'node:crypto'
import { quoteIdent } from './sql-identifier'
import { z } from 'zod'
import { accessPolicySchema } from './access-policy'
import { AppError, errorMessage } from './errors'
import { sql, withTransaction } from './db'
import { provisionApp } from './app-lifecycle'
import { namingColumn, renameNamingColumn, tableSchemaToZod } from 'shared'
import { changeColumnType, columnSchema, deleteTable, isLinkTypeChange, isSafeTypeChange, pgType, quoteRelation, RESERVED_COLUMNS, storedRelation, tableDefSchema, updateTable, type TableDef } from './table-engine'
import { renameColumn, renameTable } from './table-rename'
import { ensureHomePageForTable } from './home-pages'
import { retireDeclaredRow, syncDeclaredRows } from './app-reference-rows'
import { discardingEffects } from './action-transaction'
import { COLUMN_TYPE_VALUES, defaultValueFor, invalidateMeta, physicalRowKey } from './meta'
import { declareAppTable, type Adoption } from './table-adoption'

export const packageVersion = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
export function compareVersions(a: string, b: string): number {
  const left = packageVersion.parse(a).split('.').map(BigInt)
  const right = packageVersion.parse(b).split('.').map(BigInt)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1
  return 0
}

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  return JSON.stringify(value)
}
export const checksum = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex')
export function refuse(message: string): never { throw new AppError('ValidationError', message) }

const columnName = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/)
const ownedTableName = z.string().regex(/^[a-z][a-z0-9_]{0,30}\.[a-z][a-z0-9_]{0,30}$/, 'An app Table is named <app>.<table>')
const column = columnSchema.extend({ column_name: columnName }).strict()
const fill = z.union([z.string(), z.number(), z.boolean()])
// The properties alterColumn may change. `null` in `from` means "not set
// before"; `null` in `to` removes the property.
const alterable = z.object({
  label: z.string().min(1).nullable(),
  choices: z.string().nullable(),
  choice_labels: z.record(z.string(), z.string()).nullable(),
  reqd: z.boolean().nullable(),
  unique: z.boolean().nullable(),
  default_value: z.string().nullable(),
  hidden: z.boolean().nullable(),
  description: z.string().nullable(),
  // #1340: whether the shared list shows the column; what people read only.
  in_list_view: z.boolean().nullable(),
  column_type: z.enum(COLUMN_TYPE_VALUES),
  // #911: named only when a text column becomes a link, or a link text.
  reference_table: z.string().nullable(),
}).partial().strict()
// What only changes what people read: a step naming nothing else writes the
// definition and no row (#663).
const DISPLAY_ONLY = new Set(['label', 'description', 'hidden', 'choice_labels', 'in_list_view'])
const displayOnly = (to: z.infer<typeof alterable>) => Object.keys(to).every(key => DISPLAY_ONLY.has(key))

// #651: every operation carries what it removes or replaces (a dropped Table
// or column as it stood, an altered column's `from`), so a history replays
// backward from the final declaration as well as forward from the installed
// one.
const tableLabel = z.string().trim().min(1)

// #1505: the fixed rows an app's code relies on, declared on the app's own
// Table (`rows` on its entry in `tables`). Each row names its id and the
// values of the columns the app fixes; install and upgrade keep them in step
// (app-reference-rows.ts), and Admin cannot change them.
const rowValue = z.union([z.string(), z.number(), z.boolean(), z.null()])
export const declaredRowId = z.string().regex(/^[a-z][a-z0-9_]{0,139}$/, 'A declared row id is snake_case, like new_stock_arriving')
export const declaredRowSchema = z.object({ row_id: declaredRowId }).catchall(rowValue)
export type DeclaredRow = z.infer<typeof declaredRowSchema>
/** A Table as an app declares it: its definition, and the rows it must hold. */
// Owner, 02-Dec-2026 (#1500): a declared row's columns the code relies on are
// locked and enforced on every install and upgrade; its `seeded_columns`
// (wording, order) are filled once, when the row is made or while the
// instance's row holds none, and are then people's to edit.
export const declaredTableSchema = tableDefSchema.extend({
  rows: z.array(declaredRowSchema).optional(),
  seeded_columns: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,62}$/)).optional(),
})
export type DeclaredTable = z.infer<typeof declaredTableSchema>
// What a declared row may fix: a column holding one plain value in the row.
const DECLARABLE = new Set(['Data', 'Int', 'Float', 'Currency', 'Check', 'Choice', 'Date', 'Datetime', 'Text', 'Long Text', 'Reference'])
const rowFields = z.record(columnName, rowValue)

export const operationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('addAccessPolicy'), table: z.string(), policy: accessPolicySchema }).strict(),
  z.object({ kind: z.literal('addTable'), table: declaredTableSchema }).strict(),
  z.object({ kind: z.literal('dropTable'), table: declaredTableSchema, destructive: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('addColumn'), table: z.string(), column, position: z.number().int().min(1).optional(), backfill: fill.optional() }).strict(),
  z.object({ kind: z.literal('alterColumn'), table: z.string(), column: columnName, from: alterable, to: alterable,
    destructive: z.boolean().optional(), backfill: fill.optional() }).strict(),
  z.object({ kind: z.literal('renameColumn'), table: z.string(), from: columnName, to: columnName }).strict(),
  z.object({ kind: z.literal('dropColumn'), table: z.string(), column, position: z.number().int().min(1).optional(), destructive: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('renameTable'), from: z.string(), to: ownedTableName }).strict(),
  // #1256: what people call a Table; no row and no storage changes.
  z.object({ kind: z.literal('relabelTable'), table: z.string(), from: tableLabel, to: tableLabel }).strict(),
  // #1340: the module a Table is listed under in the sidebar; no row and no storage changes.
  z.object({ kind: z.literal('moveTable'), table: z.string(), from: tableLabel, to: tableLabel }).strict(),
  // #1277: an app's own Table its scope provider comes to read is marked as deciding scope, which makes it a
  // security Table (only a System Manager writes it). No row changes. The mark is never taken off by a step.
  z.object({ kind: z.literal('markDecidesScope'), table: z.string() }).strict(),
  // #1505: a declared row: added (or, on an instance that already holds a row
  // with that id, adopted), changed (`from` and `to` name the same columns;
  // null means not declared), or retired (never deleted, so links keep working).
  z.object({ kind: z.literal('addRow'), table: z.string(), row: declaredRowSchema }).strict(),
  z.object({ kind: z.literal('alterRow'), table: z.string(), row_id: declaredRowId, from: rowFields, to: rowFields }).strict(),
  z.object({ kind: z.literal('retireRow'), table: z.string(), row: declaredRowSchema }).strict(),
  // Which of a Table's declared columns are filled once and then left to people.
  z.object({ kind: z.literal('seedColumns'), table: z.string(), from: z.array(columnName), to: z.array(columnName) }).strict(),
])
export type Operation = z.infer<typeof operationSchema>
export const migrationSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,80}$/),
  fromVersion: packageVersion,
  toVersion: packageVersion,
  operations: z.array(operationSchema),
}).strict().superRefine((migration, ctx) => {
  migration.operations.forEach((op, index) => {
    if (op.kind === 'alterRow') {
      const keys = Object.keys(op.from).sort().join(',')
      if (!keys || keys !== Object.keys(op.to).sort().join(','))
        ctx.addIssue({ code: 'custom', path: ['operations', index], message: 'alterRow names the same columns in from and to' })
      return
    }
    if (op.kind !== 'alterColumn') return
    const from = Object.keys(op.from).sort().join(',')
    if (!from || from !== Object.keys(op.to).sort().join(','))
      ctx.addIssue({ code: 'custom', path: ['operations', index], message: 'alterColumn names the same properties in from and to' })
    // #911: a link's Table is named only as a text column becomes a link.
    const linking = Boolean(op.from.column_type && op.to.column_type && isLinkTypeChange(op.from.column_type, op.to.column_type))
    if ('reference_table' in op.to && !linking)
      ctx.addIssue({ code: 'custom', path: ['operations', index, 'to', 'reference_table'],
        message: "a link's Table changes only when a text column becomes a link" })
    if (linking && !('reference_table' in op.to))
      ctx.addIssue({ code: 'custom', path: ['operations', index, 'to'], message: 'a change between text and link names the Table it links to and from' })
    else if (linking && op.to.column_type === 'Reference' && !op.to.reference_table)
      ctx.addIssue({ code: 'custom', path: ['operations', index, 'to', 'reference_table'], message: 'a link needs the Table it links to' })
    else if (linking && op.to.column_type === 'Data' && op.to.reference_table !== null)
      ctx.addIssue({ code: 'custom', path: ['operations', index, 'to', 'reference_table'], message: 'text links to no Table: reference_table is null' })
    if (op.backfill !== undefined && displayOnly(op.to))
      ctx.addIssue({ code: 'custom', path: ['operations', index, 'backfill'],
        message: 'alterColumn changes only what people read (label, description, hidden), so it takes no backfill' })
  })
})
export type PackageMigration = z.infer<typeof migrationSchema>
type MigrationEntry = { id: string; checksum: string }
export const migrationLedger = (migrations: PackageMigration[]): MigrationEntry[] =>
  migrations.map(m => ({ id: m.id, checksum: checksum(m) }))

type Column = TableDef['columns'][number]
type State = DeclaredTable[]
type Alterable = z.infer<typeof alterable>

// Unset, null and false mean the same thing in a declaration (the engine
// stores `reqd ?? false`), so they compare equal.
// #1505: except a Table's declared rows, where false and null are values the
// app fixes; no rows and an empty list are the same.
function norm(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(norm)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== undefined && v !== null && v !== false && !((k === 'rows' || k === 'seeded_columns') && Array.isArray(v) && !v.length))
      .map(([k, v]) => [k, k === 'rows' ? [...(v as DeclaredRow[])].sort((a, b) => a.row_id.localeCompare(b.row_id))
        : k === 'seeded_columns' ? [...(v as string[])].sort() : norm(v)]))
  return value === null || value === false ? undefined : value
}
const same = (a: unknown, b: unknown) => canonical(norm(a)) === canonical(norm(b))
const byName = (tables: State) => [...tables].sort((a, b) => a.name.localeCompare(b.name))

/** Do two declarations describe the same Tables (in any order)? */
export const sameDeclaration = (a: State, b: State) => same(byName(a), byName(b))

// #1524: the app's own Tables are its prefixed ones and its plainly named ones
// (taken over or created on install); never another app's.
function mustOwn(app: string, ...names: string[]) {
  for (const name of names)
    if (name.includes('.') && !name.startsWith(`${app}.`)) refuse(`An app's migrations change only its own Tables (${app}.*); ${name} is not one`)
}
function tableIn(state: State, name: string, what: string): DeclaredTable {
  const table = state.find(t => t.name === name)
  // #1524: a plain name the app does not declare is the instance's or Featherbase's.
  if (!table) refuse(`${what}: ${name} is not one of the app's Tables at this point in its history${name.includes('.') ? '' : ` (an app's migrations change only its own Tables)`}`)
  return table
}
function columnIn(table: TableDef, name: string, what: string): Column {
  const found = table.columns.find(c => c.column_name === name)
  if (!found) refuse(`${what}: ${table.name} has no column ${name} at this point in its history`)
  return found
}
function linksTo(state: State, name: string): string[] {
  return state.flatMap(t => t.name === name ? [] : t.columns
    .filter(c => c.reference_table === name || c.row_table === name)
    .map(c => `${t.name}.${c.column_name}`))
}
function renameLinks(state: State, from: string, to: string) {
  for (const t of state) for (const c of t.columns) {
    if (c.reference_table === from) c.reference_table = to
    if (c.row_table === from) c.row_table = to
  }
}
function renameColumnIn(table: DeclaredTable, from: string, to: string) {
  columnIn(table, from, `renameColumn ${table.name}.${from}`).column_name = to
  // #1505: a declared row's value follows its column.
  for (const row of table.rows ?? []) if (from in row) {
    row[to] = row[from]
    delete row[from]
  }
  if (table.seeded_columns?.includes(from)) table.seeded_columns = table.seeded_columns.map(c => c === from ? to : c)
  if (table.title_column === from) table.title_column = to
  // #1346 (Codex round 3): the searched columns follow it, as the rename does in the database.
  if (table.search_columns?.includes(from)) table.search_columns = table.search_columns.map((c) => c === from ? to : c)
  // #1345: and the column through which a row is a person's record.
  if (table.person_column === from) table.person_column = to
  table.id_pattern = renameNamingColumn(table.id_pattern, from, to)
}
function setProperties(target: Column, values: Alterable) {
  for (const [key, value] of Object.entries(values)) {
    if (value === null) delete (target as Record<string, unknown>)[key]
    else (target as Record<string, unknown>)[key] = value
  }
}

// What a new or changed column may name: a Sub-table the app holds at that
// point, and a link to one of the app's own Tables that exists by then.
// Links to platform Tables are checked by the engine when the step runs.
function checkColumns(app: string, state: State, table: TableDef, columns: Column[], what: string) {
  for (const c of columns) {
    if (RESERVED_COLUMNS.includes(c.column_name)) refuse(`${what}: ${c.column_name} is a standard column name`)
    if (c.column_type === 'Choice' && !c.choices) refuse(`${what}: Choice column ${c.column_name} needs choices`)
    if (c.column_type === 'Reference' && !c.reference_table) refuse(`${what}: link column ${c.column_name} needs reference_table`)
    if (c.column_type === 'Reference' && c.reference_table!.startsWith(`${app}.`) && c.reference_table !== table.name &&
        !state.some(t => t.name === c.reference_table))
      refuse(`${what}: link column ${c.column_name} names ${c.reference_table}, which the app does not hold at this point`)
    if (c.column_type === 'Sub-table' && !state.some(t => t.name === c.row_table && t.kind === 'sub_table'))
      refuse(`${what}: Sub-table column ${c.column_name} names ${String(c.row_table)}, which is not a Sub-table of the app at this point`)
  }
}

// #1505: rows are declared only on the app's own stored Table that takes a
// given id and does not decide scope (a row there would change who sees what,
// which an upgrade never does on its own, #1169).
function checkRowTable(app: string, table: DeclaredTable, what: string) {
  mustOwn(app, table.name)
  if ((table.kind ?? 'table') !== 'table' || table.data_source || table.system)
    refuse(`${what}: rows are declared only on one of the app's own stored Tables`)
  if (table.decides_scope) refuse(`${what}: ${table.name} decides scope; its rows are the instance's to set, never the app's`)
  // A submitted row takes no change, so it could never be kept in step.
  if (table.is_submittable) refuse(`${what}: ${table.name} is submittable, and a declared row must stay changeable by the app`)
  if (table.id_pattern?.startsWith('opaque:') || namingColumn(table.id_pattern))
    refuse(`${what}: ${table.name} names its own rows, so a row cannot be declared with a fixed id`)
}
function checkRowFields(table: DeclaredTable, fields: Record<string, unknown>, what: string) {
  for (const name of Object.keys(fields)) {
    if (name === 'row_id') continue
    if (RESERVED_COLUMNS.includes(name)) refuse(`${what}: ${name} is a standard column, which a declared row does not set`)
    const column = table.columns.find(c => c.column_name === name)
    if (!column) refuse(`${what}: ${table.name} has no column ${name} at this point in its history`)
    if (!DECLARABLE.has(column.column_type)) refuse(`${what}: ${name} is a ${column.column_type} column, which a declared row does not set`)
  }
}
function checkRow(table: DeclaredTable, row: DeclaredRow, what: string) {
  checkRowFields(table, row, what)
  for (const c of table.columns)
    if (c.reqd && c.default_value == null && DECLARABLE.has(c.column_type) && (row[c.column_name] ?? null) === null)
      refuse(`${what}: ${c.column_name} is required, so the row names it`)
}
const rowIn = (table: DeclaredTable, id: string) => (table.rows ?? []).find(r => r.row_id === id)
function setRows(table: DeclaredTable, rows: DeclaredRow[]) {
  if (rows.length) table.rows = rows
  else delete table.rows
}

function checkSeeded(table: DeclaredTable, columns: string[], what: string) {
  if (new Set(columns).size !== columns.length) refuse(`${what}: a seeded column is named twice`)
  checkRowFields(table, Object.fromEntries(columns.map(c => [c, null])), what)
}
const sameList = (a: string[] | undefined, b: string[]) => canonical([...(a ?? [])].sort()) === canonical([...b].sort())

/** #1505: the rows a declaration names, checked as each step checks them. */
export function validateDeclaredRows(app: string, tables: State) {
  for (const table of tables) {
    if (table.seeded_columns?.length) {
      checkRowTable(app, table, `${table.name} seeded_columns`)
      checkSeeded(table, table.seeded_columns, `${table.name} seeded_columns`)
    }
    if (!table.rows?.length) continue
    const what = `${table.name} rows`
    checkRowTable(app, table, what)
    const ids = new Set<string>()
    for (const row of table.rows) {
      if (ids.has(row.row_id)) refuse(`${what}: ${row.row_id} is declared twice`)
      ids.add(row.row_id)
      checkRow(table, row, `${what}: ${row.row_id}`)
    }
  }
}

function forward(app: string, state: State, op: Operation) {
  switch (op.kind) {
    case 'addAccessPolicy': {
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, 'addAccessPolicy')
      if (table.access_policy) refuse('The Table already has mandatory access')
      if (table.data_source || (table.kind && table.kind !== 'table')) refuse('Mandatory access requires a local collection')
      for (const [name, type] of [[op.policy.shared_column, 'Check'], [op.policy.inherit_column, 'Reference']])
        if (name && !table.columns.some(c => c.column_name === name && c.column_type === type))
          refuse(`Mandatory access column ${name} must be ${type}`)
      table.access_policy = structuredClone(op.policy)
      return
    }

    case 'addTable': {
      const what = `addTable ${op.table.name}`
      mustOwn(app, op.table.name)
      if (state.some(t => t.name === op.table.name)) refuse(`${what}: the Table already exists`)
      if ((op.table.kind ?? 'table') === 'settings' || op.table.data_source || op.table.system || !op.table.label)
        refuse(`${what}: an app Table needs a label and its own storage (no settings, data_source or system)`)
      if (new Set(op.table.columns.map(c => c.column_name)).size !== op.table.columns.length) refuse(`${what}: duplicate column names`)
      if (op.table.rows?.length || op.table.seeded_columns?.length) refuse(`${what}: a new Table declares no rows; add each with addRow after it`)
      checkColumns(app, state, op.table, op.table.columns, what)
      state.push(structuredClone(op.table))
      return
    }
    case 'dropTable': {
      const what = `dropTable ${op.table.name}`
      mustOwn(app, op.table.name)
      if (!op.destructive) refuse(`${what} removes the Table and its rows; mark the operation destructive: true`)
      const table = tableIn(state, op.table.name, what)
      if (!same(table, op.table)) refuse(`${what} must declare the Table as it stood before the drop`)
      const links = linksTo(state, table.name)
      if (links.length) refuse(`${what}: ${links.join(', ')} still link to it; drop or change those columns first`)
      state.splice(state.indexOf(table), 1)
      return
    }
    case 'addColumn': {
      const what = `addColumn ${op.table}.${op.column.column_name}`
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, what)
      if (table.columns.some(c => c.column_name === op.column.column_name)) refuse(`${what}: ${op.table} already has that column`)
      checkColumns(app, state, table, [op.column], what)
      const filled = op.backfill !== undefined || Boolean(op.column.reqd && op.column.default_value != null)
      if (op.column.reqd && !filled) refuse(`${what}: a required column needs a default_value or a backfill for the rows already there`)
      if (op.column.column_type === 'Sub-table' && op.backfill !== undefined) refuse(`${what}: a Sub-table column holds no value to backfill`)
      if (op.column.unique && filled) refuse(`${what}: a unique column cannot be backfilled with one value`)
      const at = op.position ?? table.columns.length + 1
      if (at > table.columns.length + 1) refuse(`${what}: position ${at} is past the end of ${op.table}`)
      table.columns.splice(at - 1, 0, structuredClone(op.column))
      return
    }
    case 'alterColumn': {
      const what = `alterColumn ${op.table}.${op.column}`
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, what)
      const target = columnIn(table, op.column, what)
      for (const [key, value] of Object.entries(op.from))
        if (!same((target as Record<string, unknown>)[key], value)) refuse(`${what} does not hold ${key} ${JSON.stringify(value)}`)
      const fromType = op.from.column_type
      const toType = op.to.column_type
      if (fromType && toType && fromType !== toType && !isSafeTypeChange(fromType, toType))
        refuse(`${what}: ${fromType} to ${toType} is not a safe conversion; add a new column, copy the data, then drop the old one`)
      if (fromType && toType && isLinkTypeChange(fromType, toType) && target.table_column)
        refuse(`${what}: a link to a row of any Table does not turn into text`)
      setProperties(target, op.to)
      checkColumns(app, state, table, [target], what)
      if (target.unique && op.backfill !== undefined) refuse(`${what}: a unique column cannot be backfilled with one value`)
      return
    }
    case 'renameColumn': {
      const what = `renameColumn ${op.table}.${op.from}`
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, what)
      columnIn(table, op.from, what)
      if (RESERVED_COLUMNS.includes(op.to)) refuse(`${what}: ${op.to} is a standard column name`)
      if (table.columns.some(c => c.column_name === op.to)) refuse(`${what}: ${op.table} already has a column ${op.to}`)
      renameColumnIn(table, op.from, op.to)
      return
    }
    case 'dropColumn': {
      const name = op.column.column_name
      const what = `dropColumn ${op.table}.${name}`
      mustOwn(app, op.table)
      if (!op.destructive) refuse(`${what} removes the column and its values; mark the operation destructive: true`)
      const table = tableIn(state, op.table, what)
      const index = table.columns.indexOf(columnIn(table, name, what))
      if (!same(table.columns[index], op.column)) refuse(`${what} must declare the column as it stood before the drop`)
      if (op.position !== undefined && op.position !== index + 1) refuse(`${what}: the column stood at position ${index + 1}, not ${op.position}`)
      if (table.title_column === name || namingColumn(table.id_pattern)?.column === name) refuse(`${what}: it is the Table's title column or names its rows`)
      if (name === 'amended_from' && table.is_submittable) refuse(`${what}: a submittable Table keeps amended_from`)
      if (table.columns.length === 1) refuse(`${what}: a Table keeps at least one column`)
      if (table.seeded_columns?.includes(name)) refuse(`${what}: it is one of the Table's seeded columns; take it out with seedColumns first`)
      const naming = (table.rows ?? []).filter(r => name in r).map(r => r.row_id)
      if (naming.length) refuse(`${what}: the declared rows ${naming.join(', ')} still set it; take it out of them with alterRow first`)
      table.columns.splice(index, 1)
      return
    }
    case 'renameTable': {
      const what = `renameTable ${op.from}`
      mustOwn(app, op.from, op.to)
      // A prefixed Table lives in the app's storage, a plainly named one in the instance's.
      if (op.from.includes('.') !== op.to.includes('.')) refuse(`${what}: a Table keeps its prefix, or its plain name`)
      const table = tableIn(state, op.from, what)
      if (state.some(t => t.name === op.to)) refuse(`${what}: ${op.to} already exists`)
      table.name = op.to
      renameLinks(state, op.from, op.to)
      return
    }
    case 'relabelTable': {
      const what = `relabelTable ${op.table}`
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, what)
      if (table.label !== op.from) refuse(`${what} does not hold the label ${JSON.stringify(op.from)}`)
      table.label = op.to
      return
    }
    case 'moveTable': {
      const what = `moveTable ${op.table}`
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, what)
      if (table.module !== op.from) refuse(`${what} is not in the module ${JSON.stringify(op.from)}`)
      table.module = op.to
      return
    }
    case 'markDecidesScope': {
      const what = `markDecidesScope ${op.table}`
      mustOwn(app, op.table)
      const table = tableIn(state, op.table, what)
      if (table.decides_scope) refuse(`${what}: the Table already decides scope`)
      if (table.data_source || (table.kind && table.kind !== 'table')) refuse(`${what}: only a stored Table decides scope`)
      if (table.rows?.length) refuse(`${what}: the Table holds declared rows, and a Table that decides scope holds none`)
      table.decides_scope = true
      return
    }
    case 'addRow': {
      const what = `addRow ${op.table} ${op.row.row_id}`
      const table = tableIn(state, op.table, what)
      checkRowTable(app, table, what)
      if (rowIn(table, op.row.row_id)) refuse(`${what}: the row is already declared`)
      checkRow(table, op.row, what)
      setRows(table, [...(table.rows ?? []), structuredClone(op.row)])
      return
    }
    case 'alterRow': {
      const what = `alterRow ${op.table} ${op.row_id}`
      const table = tableIn(state, op.table, what)
      checkRowTable(app, table, what)
      const row = rowIn(table, op.row_id)
      if (!row) refuse(`${what}: the row is not declared at this point in its history`)
      if ('row_id' in op.to) refuse(`${what}: a declared row keeps its id`)
      for (const [key, value] of Object.entries(op.from))
        if ((row[key] ?? null) !== value) refuse(`${what} does not hold ${key} ${JSON.stringify(value)}`)
      checkRowFields(table, op.to, what)
      for (const [key, value] of Object.entries(op.to)) {
        if (value === null) delete row[key]
        else row[key] = value
      }
      checkRow(table, row, what)
      return
    }
    case 'retireRow': {
      const what = `retireRow ${op.table} ${op.row.row_id}`
      const table = tableIn(state, op.table, what)
      mustOwn(app, op.table)
      const row = rowIn(table, op.row.row_id)
      if (!row) refuse(`${what}: the row is not declared at this point in its history`)
      if (!same(rowsOnly(row), rowsOnly(op.row))) refuse(`${what} must declare the row as it stood before it was retired`)
      setRows(table, table.rows!.filter(r => r !== row))
      return
    }
    case 'seedColumns': {
      const what = `seedColumns ${op.table}`
      const table = tableIn(state, op.table, what)
      checkRowTable(app, table, what)
      if (!sameList(table.seeded_columns, op.from)) refuse(`${what} does not hold the seeded columns ${JSON.stringify(op.from)}`)
      checkSeeded(table, op.to, what)
      setSeeded(table, op.to)
    }
  }
}
function setSeeded(table: DeclaredTable, columns: string[]) {
  if (columns.length) table.seeded_columns = [...columns].sort()
  else delete table.seeded_columns
}
// Rows compare exactly: false and null are values a row fixes.
const rowsOnly = (row: DeclaredRow) => ({ rows: [row] })

function backward(state: State, op: Operation) {
  switch (op.kind) {
    case 'addAccessPolicy': {
      const table = tableIn(state, op.table, 'addAccessPolicy')
      if (!same(table.access_policy, op.policy)) refuse('Mandatory access does not match the declared policy')
      delete table.access_policy
      return
    }

    case 'addTable': {
      const table = tableIn(state, op.table.name, `addTable ${op.table.name}`)
      if (!same(table, op.table)) refuse(`addTable ${op.table.name} does not match the Table as declared after it`)
      state.splice(state.indexOf(table), 1)
      return
    }
    case 'dropTable':
      if (state.some(t => t.name === op.table.name)) refuse(`dropTable ${op.table.name}: the Table is declared after it was dropped`)
      state.push(structuredClone(op.table))
      return
    case 'addColumn': {
      const what = `addColumn ${op.table}.${op.column.column_name}`
      const table = tableIn(state, op.table, what)
      const index = (op.position ?? table.columns.length) - 1
      if (!same(table.columns[index], op.column)) refuse(`${what} does not match column ${index + 1} as declared after it`)
      table.columns.splice(index, 1)
      return
    }
    case 'dropColumn': {
      const what = `dropColumn ${op.table}.${op.column.column_name}`
      const table = tableIn(state, op.table, what)
      if (table.columns.some(c => c.column_name === op.column.column_name)) refuse(`${what}: the column is declared after it was dropped`)
      table.columns.splice((op.position ?? table.columns.length + 1) - 1, 0, structuredClone(op.column))
      return
    }
    case 'alterColumn': {
      const what = `alterColumn ${op.table}.${op.column}`
      const target = columnIn(tableIn(state, op.table, what), op.column, what)
      for (const [key, value] of Object.entries(op.to))
        if (!same((target as Record<string, unknown>)[key], value)) refuse(`${what}: the column as declared after it does not hold ${key} ${JSON.stringify(value)}`)
      setProperties(target, op.from)
      return
    }
    case 'renameColumn':
      renameColumnIn(tableIn(state, op.table, `renameColumn ${op.table}.${op.to}`), op.to, op.from)
      return
    case 'renameTable':
      tableIn(state, op.to, `renameTable ${op.to}`).name = op.from
      renameLinks(state, op.to, op.from)
      return
    case 'relabelTable': {
      const what = `relabelTable ${op.table}`
      const table = tableIn(state, op.table, what)
      if (table.label !== op.to) refuse(`${what}: the Table as declared after it does not hold the label ${JSON.stringify(op.to)}`)
      table.label = op.from
      return
    }
    case 'moveTable': {
      const what = `moveTable ${op.table}`
      const table = tableIn(state, op.table, what)
      if (table.module !== op.to) refuse(`${what}: the Table as declared after it is not in the module ${JSON.stringify(op.to)}`)
      table.module = op.from
      return
    }
    case 'markDecidesScope': {
      const what = `markDecidesScope ${op.table}`
      const table = tableIn(state, op.table, what)
      if (!table.decides_scope) refuse(`${what}: the Table as declared after it does not decide scope`)
      delete table.decides_scope
      return
    }
    case 'addRow': {
      const what = `addRow ${op.table} ${op.row.row_id}`
      const table = tableIn(state, op.table, what)
      const row = rowIn(table, op.row.row_id)
      if (!row || !same(rowsOnly(row), rowsOnly(op.row))) refuse(`${what} does not match the row as declared after it`)
      setRows(table, table.rows!.filter(r => r !== row))
      return
    }
    case 'alterRow': {
      const what = `alterRow ${op.table} ${op.row_id}`
      const row = rowIn(tableIn(state, op.table, what), op.row_id)
      if (!row) refuse(`${what}: the row is not declared after it`)
      for (const [key, value] of Object.entries(op.to))
        if ((row[key] ?? null) !== value) refuse(`${what}: the row as declared after it does not hold ${key} ${JSON.stringify(value)}`)
      for (const [key, value] of Object.entries(op.from)) {
        if (value === null) delete row[key]
        else row[key] = value
      }
      return
    }
    case 'retireRow': {
      const what = `retireRow ${op.table} ${op.row.row_id}`
      const table = tableIn(state, op.table, what)
      if (rowIn(table, op.row.row_id)) refuse(`${what}: the row is declared after it was retired`)
      setRows(table, [...(table.rows ?? []), structuredClone(op.row)])
      return
    }
    case 'seedColumns': {
      const what = `seedColumns ${op.table}`
      const table = tableIn(state, op.table, what)
      if (!sameList(table.seeded_columns, op.to)) refuse(`${what}: the Table as declared after it does not hold the seeded columns ${JSON.stringify(op.to)}`)
      setSeeded(table, op.from)
    }
  }
}

/** #651: `tables` with `operations` applied in order, each checked against
 *  the declaration it meets. Refuses an operation outside the app's own
 *  Tables, a destructive one without `destructive: true`, and one whose
 *  declared starting point is not what the history holds. */
export function replayForward(app: string, tables: State, operations: Operation[]): State {
  const state = structuredClone(tables)
  for (const op of operations) forward(app, state, op)
  return state
}

// Reverse/replay makes the final declaration and cumulative history one
// contract: the baseline is the final declaration with the history undone,
// and replaying the history forward from it must give the final declaration.
export function validateMigrations(name: string, version: string, tables: State, migrations: PackageMigration[]) {
  validateDeclaredRows(name, tables)
  const ids = new Set<string>()
  let previous: string | undefined
  for (const migration of migrations) {
    if (ids.has(migration.id) || (previous && previous !== migration.fromVersion) ||
        compareVersions(migration.toVersion, migration.fromVersion) <= 0)
      refuse('Migration history has duplicate, reordered or skipped steps')
    ids.add(migration.id)
    previous = migration.toVersion
  }
  if (previous && previous !== version) refuse('Migration history does not reach the package version')
  const operations = migrations.flatMap(m => m.operations)
  const baseline = structuredClone(tables)
  for (const op of [...operations].reverse()) backward(baseline, op)
  if (!sameDeclaration(replayForward(name, baseline, operations), tables))
    refuse('Migration history does not replay to the final declaration')
  return baseline
}

/** What a destructive step removes, counted, never shown. */
export interface Loss {
  migration: string
  operation: number
  kind: Operation['kind']
  table: string
  column?: string
  destructive: boolean
  rows?: number
  childRows?: number
  values?: number
}

export function describeLoss(loss: Loss): string {
  const counts = [
    loss.rows !== undefined ? `${loss.rows} ${loss.rows === 1 ? 'row' : 'rows'}` : '',
    loss.childRows ? `${loss.childRows} Sub-table ${loss.childRows === 1 ? 'row' : 'rows'}` : '',
    loss.values !== undefined ? `${loss.values} ${loss.values === 1 ? 'value' : 'values'}` : '',
  ].filter(Boolean).join(' and ')
  return `${loss.migration} #${loss.operation} ${loss.kind} ${loss.table}${loss.column ? `.${loss.column}` : ''}: ${counts}`
}

const choiceList = (choices: string | null | undefined) =>
  (choices ?? '').split('\n').map(o => o.trim()).filter(Boolean)

interface Stored { relation: string; schema: string; name: string; kind: string; columns: Map<string, { column_type: string; choices: string | null; row_table: string | null }> }

// Read straight from the stored definition: no metadata overrides, no app
// availability check (the release guard runs outside any app lifecycle).
async function stored(name: string, owner: string): Promise<Stored | null> {
  const [table] = await sql`select kind, owner_app, physical_schema, physical_relation from table_def where name = ${name}`
  if (!table || table.owner_app !== owner || !table.physical_schema || !table.physical_relation) return null
  const columns = await sql<{ column_name: string; column_type: string; choices: string | null; row_table: string | null }[]>`
    select column_name, column_type, choices, row_table from column_def where parent = ${name}`
  return { relation: quoteRelation(`${table.physical_schema}.${table.physical_relation}`), kind: String(table.kind),
    schema: String(table.physical_schema), name: String(table.physical_relation),
    columns: new Map(columns.map(c => [c.column_name, c])) }
}

const count = async (query: string, parameters: unknown[] = []) =>
  Number(((await sql.unsafe(query, parameters as never[])) as unknown as { n: number }[])[0].n)

async function childRows(name: string, owner: string, table: Stored, column?: string): Promise<number> {
  let total = 0
  for (const [columnName, c] of table.columns) {
    if (c.column_type !== 'Sub-table' || !c.row_table || (column && column !== columnName)) continue
    const child = await stored(c.row_table, owner)
    if (child) total += await count(`select count(*)::int as n from ${child.relation} where parenttype = $1 and parentfield = $2`, [name, columnName])
  }
  return total
}

// The values a Choice column holds outside `choices`: what narrowing them,
// or turning a Data column into a Choice, would clear.
const outsideChoices = (table: Stored, column: string, choices: string[]) =>
  count(`select count(*)::int as n from ${table.relation} where ${quoteIdent(column)} is not null and not (${quoteIdent(column)}::text = any($1))`, [choices])

const narrowsChoices = (op: Extract<Operation, { kind: 'alterColumn' }>) =>
  op.to.choices !== undefined || (op.to.column_type === 'Choice' && op.from.column_type !== 'Choice')

const DRY_RUN = new Error('counting what an upgrade removes')

/** #651: what each destructive step of `migrations` would remove from this
 *  instance, before anything runs. The steps run for real inside a
 *  transaction that is always rolled back, so each one meets the rows the
 *  steps before it left, and a step the upgrade would refuse is refused here
 *  too. Counts only, never values. */
/** #1505: the declared rows an upgrade brings in step after its steps run. */
export interface RowSync { version: string; target: DeclaredTable[]; prior?: DeclaredTable[] }

export async function countLosses(owner: string, migrations: PackageMigration[], opts: { ownsClient?: boolean; featherbase?: string[]; rows?: RowSync; adopted?: Adoption[] } = {}): Promise<Loss[]> {
  let losses: Loss[] = []
  try {
    await discardingEffects(() => withTransaction(() => provisionApp(owner, async () => {
      // #1524: what the steps take over is told to opts.adopted, as found in the dry run.
      losses = await applyMigrations(migrations, owner, 'Administrator', opts)
      // A declared row the save would refuse is refused here too.
      if (opts.rows) await syncDeclaredRows(owner, opts.rows.version, opts.rows.target,
        { prior: opts.rows.prior, operations: migrations.flatMap(m => m.operations) })
      throw DRY_RUN
    })))
  } catch (error) {
    if (error !== DRY_RUN) {
      if (error instanceof AppError) throw error
      refuse(`The upgrade would fail here: ${errorMessage(error)}`)
    }
  } finally {
    invalidateMeta()
  }
  return losses
}

// The stored definition of an app Table, as updateTable takes it. Built from
// table_def/column_def, never getMeta: that folds in Admin's metadata
// overrides, which must not be written into the app's definition.
async function definition(name: string): Promise<TableDef> {
  const [table] = await sql`select * from table_def where name = ${name}`
  const columns = await sql`select * from column_def where parent = ${name} order by position`
  return tableDefSchema.parse({ ...table, access_policy: table.access_policy ?? undefined, columns })
}

async function owned(name: string, owner: string, what: string): Promise<Stored> {
  const found = await stored(name, owner)
  if (!found || found.kind === 'settings')
    refuse(`${what}: ${name} is not one of ${owner}'s Tables here; restore the app's metadata before retrying`)
  return found
}

// No value: NULL, or empty text (a save stores "" as no value too).
const isEmpty = (column: string) => `(${quoteIdent(column)} is null or ${quoteIdent(column)}::text = '')`

// A backfill, or a required column's default, lands in rows no save ever
// checked, so it meets the column's own rules first: its kind, its choices,
// and for a link, a row the target holds.
// What a column fills its empty rows with when the step names no backfill:
// a required column's default, converted as a save converts it.
const automaticFill = (column: Column) =>
  column.reqd && column.default_value != null ? defaultValueFor(column.column_type, column.default_value) : undefined

async function writeFill(found: Stored, table: string, column: Column, value: unknown, what: string) {
  if (value === undefined || value === null) return
  const name = column.column_name
  const parsed = tableSchemaToZod([{ ...column, reqd: true }]).safeParse({ [name]: value })
  if (!parsed.success) refuse(`${what}: the backfill ${JSON.stringify(value)} is not a value ${table}.${name} accepts`)
  if (column.column_type === 'Reference') {
    const target = column.reference_table!
    const rows = await sql.unsafe(`select 1 from ${quoteRelation(await storedRelation(target))} where ${quoteIdent(physicalRowKey(target))} = $1`, [String(value)])
    if (!rows.length) refuse(`${what}: the backfill ${JSON.stringify(value)} names no row of ${target}`)
  }
  await sql.unsafe(`update ${found.relation} set ${quoteIdent(name)} = $1 where ${isEmpty(name)}`, [(parsed.data as Record<string, never>)[name]])
}

async function applyOperation(owner: string, op: Operation, actor: string, base: Omit<Loss, 'table'>, ownsClient: boolean, featherbase: string[], version: string, adopted: Adoption[]): Promise<Loss | null> {
  switch (op.kind) {
    case 'addAccessPolicy': {
      await owned(op.table, owner, 'addAccessPolicy')
      const def = await definition(op.table)
      if (def.access_policy) refuse('The Table already has mandatory access')
      await updateTable(op.table, { ...def, access_policy: op.policy })
      return null
    }

    case 'addTable': {
      const { rows: _rows, seeded_columns: _seeded, ...def } = op.table
      // #1524: a plainly named Table the instance already has, and no app holds, is taken over.
      const [meta, adoption] = await declareAppTable(def, owner)
      if (adoption) adopted.push(adoption)
      await sql`update installed_app set tables = tables || ${sql.json([meta.name])} where name = ${owner}`
      // As an install does: an app without its own client keeps the
      // generated Table home page as its usable UI.
      // #1340: so does a Table an app with its own client hands to Featherbase's pages (its `records`).
      if ((!ownsClient || featherbase.includes(meta.name)) && meta.kind !== 'sub_table') await ensureHomePageForTable(meta.name, meta.module)
      return null
    }
    case 'dropTable': {
      const what = `dropTable ${op.table.name}`
      const found = await owned(op.table.name, owner, what)
      const loss = { ...base, table: op.table.name, rows: await count(`select count(*)::int as n from ${found.relation}`),
        childRows: await childRows(op.table.name, owner, found) }
      await deleteTable(op.table.name, actor, { ownerApp: owner })
      // The grants and links that went with it leave the registry too.
      await sql`update installed_app set tables = coalesce((select jsonb_agg(value order by ordinality)
          from jsonb_array_elements(tables) with ordinality where value <> to_jsonb(${op.table.name}::text)), '[]'::jsonb),
        perms = coalesce((select jsonb_agg(value order by ordinality) from jsonb_array_elements(perms) with ordinality
          where exists (select 1 from permission where row_id = value #>> '{}')), '[]'::jsonb)
        where name = ${owner}`
      return loss
    }
    case 'addColumn': {
      const what = `addColumn ${op.table}.${op.column.column_name}`
      const found = await owned(op.table, owner, what)
      // #1524: a column a taken-over Table already defines stays the instance's, as it is.
      if (found.columns.has(op.column.column_name)) return null
      // No adoption: a stored column the definition does not know is drift.
      const [stray] = await sql`select 1 from information_schema.columns
        where table_schema = ${found.schema} and table_name = ${found.name} and column_name = ${op.column.column_name}`
      if (stray) refuse(`${what}: ${op.table} already stores a ${op.column.column_name} column outside its definition, so the prior version and data are unchanged. Remove that column before retrying`)
      const def = await definition(op.table)
      def.columns.splice((op.position ?? def.columns.length + 1) - 1, 0, op.column)
      await updateTable(op.table, def)
      // An explicit backfill is checked as written; the default as a save converts it.
      await writeFill(found, op.table, op.column, op.backfill ?? automaticFill(op.column), what)
      return null
    }
    case 'alterColumn': {
      const what = `alterColumn ${op.table}.${op.column}`
      let found = await owned(op.table, owner, what)
      // A definition read back leaves an absent description out, so removing
      // one is named.
      const clearing = op.to.description === null ? { clear_descriptions: [op.column] } : {}
      if (displayOnly(op.to)) {
        const def = await definition(op.table)
        setProperties(def.columns.find(c => c.column_name === op.column)!, op.to)
        await updateTable(op.table, def, clearing)
        return null
      }
      if (op.to.column_type) await changeColumnType(op.table, op.column, op.to.column_type, { reference_table: op.to.reference_table })
      found = await owned(op.table, owner, what)
      let loss: Loss | null = null
      if (narrowsChoices(op)) {
        const choices = choiceList(op.to.choices ?? found.columns.get(op.column)?.choices)
        const values = await outsideChoices(found, op.column, choices)
        if (values && !op.destructive)
          refuse(`${what} would clear ${values} ${values === 1 ? 'value' : 'values'} outside its new choices; mark the operation destructive: true`)
        await sql.unsafe(`update ${found.relation} set ${quoteIdent(op.column)} = null where ${quoteIdent(op.column)} is not null and not (${quoteIdent(op.column)}::text = any($1))`, [choices])
        loss = { ...base, table: op.table, column: op.column, values }
      }
      const def = await definition(op.table)
      const target = def.columns.find(c => c.column_name === op.column)!
      const wasUnique = Boolean(target.unique)
      const { column_type: _type, ...properties } = op.to
      setProperties(target, properties)
      // Rules the step withdraws go first and rules it adds go after the
      // fill, so the fill meets the rules the column ends with: one value
      // may fill many rows once unique is off, never while it turns on.
      const addsUnique = Boolean(target.unique) && !wasUnique
      if (addsUnique) target.unique = false
      await updateTable(op.table, def, clearing)
      // The column as it ends up decides: a narrowing can empty a column
      // that was already required.
      await writeFill(found, op.table, target, op.backfill ?? automaticFill(target), what)
      if (target.reqd) {
        const empty = await count(`select count(*)::int as n from ${found.relation} where ${isEmpty(op.column)}`)
        if (empty) refuse(`${what}: ${empty} ${empty === 1 ? 'row holds' : 'rows hold'} no value; give the operation a backfill`)
      }
      if (addsUnique) {
        target.unique = true
        await updateTable(op.table, def)
      }
      return loss
    }
    case 'renameColumn':
      await owned(op.table, owner, `renameColumn ${op.table}.${op.from}`)
      await renameColumn(op.table, op.from, op.to, actor)
      return null
    case 'dropColumn': {
      const name = op.column.column_name
      const what = `dropColumn ${op.table}.${name}`
      const found = await owned(op.table, owner, what)
      const type = found.columns.get(name)?.column_type
      let values = 0
      if (type === 'Sub-table') {
        values = await childRows(op.table, owner, found, name)
        const child = await stored(found.columns.get(name)!.row_table!, owner)
        if (child) await sql.unsafe(`delete from ${child.relation} where parenttype = $1 and parentfield = $2`, [op.table, name])
      } else if (type && pgType(type)) {
        values = await count(`select count(*)::int as n from ${found.relation} where ${quoteIdent(name)} is not null`)
      }
      const def = await definition(op.table)
      def.columns = def.columns.filter(c => c.column_name !== name)
      await updateTable(op.table, def, { remove_columns: [name], drop_columns: true })
      return { ...base, table: op.table, column: name, values }
    }
    case 'renameTable':
      await owned(op.from, owner, `renameTable ${op.from}`)
      await renameTable(op.from, op.to, owner, actor)
      return null
    case 'relabelTable': {
      await owned(op.table, owner, `relabelTable ${op.table}`)
      // The app's own declared label: an Admin relabel is a Metadata
      // Override, kept apart, and still wins over this.
      await sql`update table_def set label = ${op.to}, updated_at = ${new Date()} where name = ${op.table}`
      invalidateMeta(op.table)
      return null
    }
    case 'moveTable': {
      await owned(op.table, owner, `moveTable ${op.table}`)
      await sql`update table_def set module = ${op.to}, updated_at = ${new Date()} where name = ${op.table}`
      invalidateMeta(op.table)
      // Moved into a module, it is listed on that module's home page, as a Table added there is.
      await ensureHomePageForTable(op.table, op.to)
      return null
    }
    case 'markDecidesScope': {
      await owned(op.table, owner, `markDecidesScope ${op.table}`)
      await sql`update table_def set decides_scope = true, updated_at = ${new Date()} where name = ${op.table}`
      invalidateMeta(op.table)
      return null
    }
    // #1505: added and changed rows are written once every step has run, from
    // the version's own declaration (syncDeclaredRows). A retired one is
    // retired here, under the Table's name at this point in the history.
    case 'addRow':
    case 'alterRow':
    case 'seedColumns':
      return null
    case 'retireRow':
      await owned(op.table, owner, `retireRow ${op.table} ${op.row.row_id}`)
      await retireDeclaredRow(owner, op.table, op.row.row_id, version, actor)
      return null
  }
}

/** #651: run `migrations` for `owner` through the table engine, in order,
 *  inside the caller's transaction (a failing step rolls back the whole
 *  upgrade). Answers what the destructive steps removed. */
export async function applyMigrations(migrations: PackageMigration[], owner: string, actor = 'Administrator',
  opts: { ownsClient?: boolean; featherbase?: string[]; adopted?: Adoption[] } = {}): Promise<Loss[]> {
  const losses: Loss[] = []
  try {
    for (const migration of migrations) for (const [index, op] of migration.operations.entries()) {
      const base = { migration: migration.id, operation: index + 1, kind: op.kind, destructive: 'destructive' in op && op.destructive === true }
      const loss = await applyOperation(owner, op, actor, base, opts.ownsClient ?? false, opts.featherbase ?? [], migration.toVersion, opts.adopted ?? [])
      if (loss) losses.push(loss)
    }
  } finally {
    invalidateMeta()
  }
  return losses
}
