// #1523: an app's Tables on an instance may be changed by hand (renamed,
// deleted, a column added, renamed or removed in the Admin or through MCP).
// Nothing refuses that; instead the difference from what the app declares is
// worked out here, from the stored definitions, whenever it is asked for (the
// app's upgrade preview). Who made each change is in the access log and the
// Tables' history.
import { sql } from './db'

interface DeclaredTable { name: string; columns: readonly { column_name: string }[] }

/** Each way the instance's Tables of `app` differ from `declared`, in words, sorted by Table. */
export async function appTableDifferences(app: string, declared: readonly DeclaredTable[]): Promise<string[]> {
  const live = await sql<{ name: string; columns: string[] | null }[]>`
    select t.name, array_remove(array_agg(c.column_name order by c.column_name), null) as columns
    from table_def t left join column_def c on c.parent = t.name
    where t.owner_app = ${app} group by t.name`
  const found = new Map(live.map((t) => [t.name, new Set(t.columns ?? [])]))
  const said = new Set(declared.map((t) => t.name))
  const differences: { table: string; text: string }[] = []
  for (const table of declared) {
    const columns = found.get(table.name)
    if (!columns) { differences.push({ table: table.name, text: `${table.name} is missing` }); continue }
    const declaredColumns = new Set(table.columns.map((c) => c.column_name))
    for (const column of declaredColumns)
      if (!columns.has(column)) differences.push({ table: table.name, text: `${table.name}.${column} is missing` })
    for (const column of columns)
      if (!declaredColumns.has(column)) differences.push({ table: table.name, text: `${table.name}.${column} is a column the app does not declare` })
  }
  for (const name of found.keys())
    if (!said.has(name)) differences.push({ table: name, text: `${name} is a table the app does not declare` })
  return differences.sort((a, b) => Number(!said.has(a.table)) - Number(!said.has(b.table)) || a.table.localeCompare(b.table)).map((d) => d.text)
}
