// #1566: which installed apps read a Table, and which of the Tables an app
// links it cannot read. An app reads an instance Table as a base Table once the
// instance lists it in the app's `linked_tables` setting, and a scope provider
// reads the Tables it names. Who owns a Table never decides either.
import { sql } from './db'
import { STANDARD_COLUMNS } from './table-engine'
import { linkedTables } from './runtime-actions'

type Manifest = { baseTables?: { read?: Record<string, string[]> }; scopeProvider?: { tables?: string[] } }

/** The installed apps and the Tables each links, from its `linked_tables` setting. */
async function installedWithLinks(): Promise<{ app: string; manifest: Manifest; linked: string[] }[]> {
  const rows = await sql`select a.name, a.manifest, s.value from installed_app a
    left join app_setting s on s.app = a.name and s.setting = 'linked_tables'
    where a.runtime_package order by a.name`
  return rows.map((row) => ({ app: String(row.name), manifest: (row.manifest ?? {}) as Manifest,
    linked: linkedTables(row.value == null ? {} : { linked_tables: String(row.value) }) }))
}

/** The installed apps other than `except` that read `table`. */
export async function appsReading(table: string, except: string): Promise<string[]> {
  return (await installedWithLinks()).filter(({ app, manifest, linked }) => app !== except && (
    (linked.includes(table) && !!manifest.baseTables?.read?.[table])
    || !!manifest.scopeProvider?.tables?.includes(table))).map(({ app }) => app)
}

/** Each installed app that links Tables, with why it cannot read each one it cannot. */
export async function unreadableLinkedTables(): Promise<{ app: string; problems: string[] }[]> {
  const found = []
  for (const { app, manifest, linked } of await installedWithLinks()) {
    if (!linked.length) continue
    const defs = new Map((await sql`select name, kind, system, data_source from table_def where name in ${sql(linked)}`).map((d) => [String(d.name), d]))
    const columns = await sql`select parent, column_name, column_type from column_def where parent in ${sql(linked)}`
    const problems = linked.map((table) => {
      const def = defs.get(table)
      const own = columns.filter((c) => c.parent === table)
      const lacking = (manifest.baseTables?.read?.[table] ?? []).filter((column) =>
        !(STANDARD_COLUMNS as readonly string[]).includes(column) && !own.some((c) => c.column_name === column))
      // As a base-Table read refuses them (change-proposals.ts reachable()).
      return !def ? `${table} is not on this instance`
        : def.system || def.data_source || def.kind !== 'table' || own.some((c) => c.column_type === 'Sub-table')
          ? `${table} is not supported as a base Table`
        : lacking.length ? `${table} lacks ${lacking.join(', ')}`
        : null
    }).filter((problem): problem is string => problem !== null)
    found.push({ app, problems })
  }
  return found
}
