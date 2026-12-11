// #1524: an app may declare a Table by a plain name, as it stands on an
// instance ("Site"). When such a Table already exists and belongs to no app,
// declaring it takes it over: it becomes the app's Table and no row is touched.
// Differences are shown, never refused:
//   - a column the app declares and the Table lacks is added;
//   - a column only the Table has is kept, as the instance's own;
//   - a property the app declares and the Table holds differently keeps the
//     instance's value and is listed. What the app does not declare is never a
//     difference.
// The only refusals are a Table that is not the instance's to give: another
// app's, Featherbase's own, or one of another kind.
import { sql } from './db'
import { PLATFORM_SCHEMA, tableName } from './platform-schema'
import { AppError } from './errors'
import { getMeta, invalidateMeta, type TableMeta } from './meta'
import { createTable, tableDefSchema, updateTable, type TableDef } from './table-engine'
import { appsReading } from './linked-readers'

export interface Difference { column?: string; property: string; instance: unknown; app: unknown }
export interface Adoption { table: string; addedColumns: string[]; instanceColumns: string[]; differences: Difference[] }

type Declared = { name: string; columns?: { column_name: string }[] } & Record<string, unknown>

/** Only an app's plainly named Tables can stand on an instance before it. */
export const isPlainName = (name: string) => !name.includes('.')

// Never a definition: the name and parts compared on their own, and what an
// app declares about rows rather than the Table.
const NOT_PROPERTIES = new Set(['name', 'columns', 'kind', 'rows', 'seeded_columns', 'column_name'])

// Empty is empty however it is spelled; a list of choices is its lines.
function comparable(property: string, value: unknown): unknown {
  if (value === null || value === undefined || value === false || value === '') return undefined
  if (Array.isArray(value) && !value.length) return undefined
  if (property === 'choices' && typeof value === 'string')
    return value.split(/\n/).map((line) => line.trim()).filter(Boolean).join('\n')
  if (typeof value === 'object') return JSON.stringify(value)
  return typeof value === 'string' ? value.trim() : value
}

function differences(declared: Record<string, unknown>, stored: Record<string, unknown>, column?: string): Difference[] {
  const found: Difference[] = []
  for (const [property, app] of Object.entries(declared)) {
    if (NOT_PROPERTIES.has(property) || app === undefined) continue
    const instance = stored[property]
    if (comparable(property, app) !== comparable(property, instance))
      found.push({ ...(column ? { column } : {}), property, instance: instance ?? null, app })
  }
  return found
}

/** How a Table stored here compares with an app's declaration of it. A Table
 *  with no label of its own reads as its name. */
async function compare(declared: Declared): Promise<Adoption> {
  const [table] = await sql`select * from table_def where name = ${declared.name}`
  const columns = await sql`select * from column_def where parent = ${declared.name} order by position`
  const stored = new Map(columns.map((c) => [String(c.column_name), c as Record<string, unknown>]))
  const named = new Set((declared.columns ?? []).map((c) => c.column_name))
  // A submittable Table's link to the row it amends is the engine's, not the instance's.
  const engines = table.is_submittable ? new Set(['amended_from']) : new Set<string>()
  return {
    table: declared.name,
    addedColumns: [...named].filter((name) => !stored.has(name)),
    instanceColumns: [...stored.keys()].filter((name) => !named.has(name) && !engines.has(name)),
    differences: [
      ...differences(declared, { ...table, label: table.label ?? table.name }),
      ...(declared.columns ?? []).flatMap((c) => stored.has(c.column_name)
        ? differences(c as Record<string, unknown>, stored.get(c.column_name)!, c.column_name) : []),
    ],
  }
}

const KINDS: Record<string, string> = { table: 'Table', sub_table: 'Sub-table', settings: 'Settings Table' }

/** Whether `app` may take over the existing Table `name`: 'absent' when the
 *  instance has none, null when it may, else why not (the Table is not the
 *  instance's to give). */
async function refusal(name: string, app: string, kind: string): Promise<string | null | 'absent'> {
  const [table] = await sql`select * from table_def where name = ${name}`
  if (!table) return 'absent'
  const owner = table.owner_app ?? (await sql`select name from installed_app where tables ? ${name} and name <> ${app}`)[0]?.name
  const why = owner && owner !== app ? `belongs to the app ${String(owner)}`
    : table.system || table.system_written ? 'is one of Featherbase\'s own Tables'
    : table.kind === 'view' ? `is a view of ${String(table.view_of)}, not a Table of its own`
    : table.data_source ? `is read from the outside source ${String(table.data_source)}`
    : table.archived_at ? 'is archived; restore it first'
    : table.kind !== kind ? `is a ${KINDS[String(table.kind)] ?? String(table.kind)} here, and the app declares a ${KINDS[kind] ?? kind}`
    : null
  return why && `App ${app} declares ${name}, but ${name} ${why}`
}

/** True when `app` takes over `name`, false when there is none to take; refused, naming why. */
async function claimable(name: string, app: string, kind: string): Promise<boolean> {
  const why = await refusal(name, app, kind)
  if (why === 'absent') return false
  if (why) throw new AppError('ConflictError', why, { [name]: why })
  return true
}

/** The declared Tables with those already on the instance last. */
export async function existingLast<T>(tables: readonly T[]): Promise<T[]> {
  const names = tables.map((t) => String((t as { name?: unknown } | null)?.name))
  const existing = new Set(names.length ? (await sql`select name from table_def where name in ${sql(names)}`).map((r) => String(r.name)) : [])
  return [...tables].sort((a, b) => Number(existing.has(String((a as { name?: unknown }).name))) - Number(existing.has(String((b as { name?: unknown }).name))))
}

/** What declaring these Tables would take over, before anything changes: the
 *  install's preview, with the installed apps that read each one (#1566). A
 *  Table that would be refused says why. */
export async function adoptionPreview(app: string, tables: readonly Declared[]): Promise<((Adoption & { readBy: string[] }) | { table: string; refused: string })[]> {
  const preview = []
  for (const declared of tables.filter((t) => isPlainName(t.name))) {
    const why = await refusal(declared.name, app, String(declared.kind ?? 'table'))
    if (why === null) preview.push({ ...(await compare(declared)), readBy: await appsReading(declared.name, app) })
    else if (why !== 'absent') preview.push({ table: declared.name, refused: why })
  }
  return preview
}

/** The app's Table `def`: created when the instance has none, taken over when
 *  it has one that belongs to no app. The second part is what was taken over. */
export async function declareAppTable(def: Declared, app: string, opts: { alongside?: readonly string[] } = {}): Promise<[TableMeta, Adoption | null]> {
  if (!isPlainName(def.name) || !(await claimable(def.name, app, String(def.kind ?? 'table'))))
    return [await createTable(def, app, { ...opts, owned: true }), null]
  const adoption = await compare(def)
  await sql`update table_def set owner_app = ${app}, physical_schema = ${PLATFORM_SCHEMA}, physical_relation = ${tableName(def.name)} where name = ${def.name}`
  invalidateMeta(def.name)
  if (adoption.addedColumns.length) {
    // The stored definition, never getMeta's (that folds in Admin's
    // overrides), with the app's new columns after the instance's.
    const [table] = await sql`select * from table_def where name = ${def.name}`
    const columns = await sql`select * from column_def where parent = ${def.name} order by position`
    const current: TableDef = tableDefSchema.parse({ ...table, access_policy: table.access_policy ?? undefined, columns })
    const added = (def.columns ?? []).filter((c) => adoption.addedColumns.includes(c.column_name))
    await updateTable(def.name, { ...current, columns: [...current.columns, ...added] })
  }
  return [await getMeta(def.name), adoption]
}

/** The app's plainly named Tables as they differ from its declaration now:
 *  instance health. Only the ones it holds are compared. */
export async function appTableDrift(app: string, tables: readonly Declared[]): Promise<Adoption[]> {
  const plain = tables.filter((t) => isPlainName(t.name))
  const held = new Set(plain.length ? (await sql`select name from table_def where owner_app = ${app} and name in ${sql(plain.map((t) => t.name))}`).map((r) => String(r.name)) : [])
  const drift = []
  for (const declared of plain.filter((t) => held.has(t.name))) {
    const found = await compare(declared)
    if (found.addedColumns.length || found.instanceColumns.length || found.differences.length) drift.push(found)
  }
  return drift
}

const list = (names: string[]) => names.join(', ')
const shown = (value: unknown) => value === null || value === undefined || value === '' ? '(none)' : typeof value === 'object' ? JSON.stringify(value) : String(value)

/** One line for the activity log and the deploy. */
export function adoptionLine(app: string, version: string, adoption: Adoption): string {
  const parts = [
    adoption.addedColumns.length ? `added ${list(adoption.addedColumns)}` : '',
    adoption.instanceColumns.length ? `kept the instance's ${list(adoption.instanceColumns)}` : '',
    adoption.differences.length ? `${adoption.differences.length} ${adoption.differences.length === 1 ? 'difference' : 'differences'}` : '',
  ].filter(Boolean)
  return `app_table_adopted ${app}@${version}: ${[adoption.table, ...parts].join('; ')}`.slice(0, 140)
}

const inWords = (d: Difference) => `${d.column ? `${d.column} ` : ''}${d.property} is ${shown(d.instance)} here, ${shown(d.app)} in the app`

/** In words: what taking a Table over did. */
export function describeAdoption(adoption: Adoption): string {
  return `${adoption.table}: ${[
    adoption.addedColumns.length ? `added ${list(adoption.addedColumns)}` : '',
    adoption.instanceColumns.length ? `kept the instance's ${list(adoption.instanceColumns)}` : '',
    ...adoption.differences.map(inWords),
  ].filter(Boolean).join('; ') || 'matches the app'}.`
}

/** In words: where one Table differs from the app. */
export function describeDrift(drift: Adoption): string {
  const own = drift.instanceColumns.length === 1
    ? `${drift.instanceColumns[0]} is the instance's own column`
    : `${list(drift.instanceColumns)} are the instance's own columns`
  return `${drift.table}: ${[
    drift.instanceColumns.length ? own : '',
    drift.addedColumns.length ? `${list(drift.addedColumns)} ${drift.addedColumns.length === 1 ? 'is' : 'are'} missing here` : '',
    ...drift.differences.map(inWords),
  ].filter(Boolean).join('; ')}.`
}
