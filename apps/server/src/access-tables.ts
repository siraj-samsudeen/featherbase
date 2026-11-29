// #1466: what the list "Access to Tables" reads, in one answer: every Table (not a Sub-table or a view, which follow
// another Table) with who reaches it, the rule its rows are read by and what else narrows them, as names, counts
// and words. Never a row. It asks a fixed number of questions of the database, however many Tables there are.
import type { RowRule } from 'shared'
import { sql } from './db'
import { tableScope } from './permissions'
import { declaredRule, everyoneReadsWhole } from './row-rule'

export interface AccessTableLine {
  table: string
  label: string
  app: { name: string; title: string } | null
  /** Roles that hold a read grant, own rows only included. */
  readers: string[]
  /** Those of them whose grant is for the rows they created only: the grant narrows before the rule does. */
  own_readers: string[]
  /** One of them is held by everyone who signs in: All, or a role System Settings gives everyone. */
  everyone: boolean
  rule: RowRule | null
  from: 'instance' | 'app' | 'none'
  /** The labels of the columns the rule names, in its order. */
  rule_columns: string[]
  everyone_reads_whole: boolean
  /** Not everyone who reaches the Table reads every row: a grant for their own rows, its rule, a Data Scope or an
   *  app's access policy narrows. */
  narrowed: boolean
  /** People and service accounts whose Data Scope narrows this Table's rows. */
  data_scope_people: number
  /** The Tables whose Data Scopes those are: this one, and those its rows name. */
  data_scope_tables: string[]
  /** The mandatory access policy: the roles it admits, and the labels of its shared mark and of the row it follows. */
  policy: { roles: string[]; shared: string | null; follows: string | null } | null
}

interface Policy { roles: string[]; shared_column?: string; inherit_column?: string }

function ruleColumns(rule: RowRule | null): string[] {
  if (rule?.kind === 'own') return rule.columns ?? []
  if (rule?.kind === 'places') return Object.values(rule.columns)
  return rule?.kind === 'through' ? [rule.column] : []
}

export async function accessTablesReport(): Promise<AccessTableLine[]> {
  const { everyoneRoles } = await import('./everyone-roles')
  const everyone = new Set(['All', ...(await everyoneRoles(sql))])
  const tables = await sql`
    select d.name, coalesce(d.label, d.name) as label, d.owner_app, d.row_rule, d.scope_on, d.scope_required, to_jsonb(d)->'access_policy' as policy,
      (d.owner_app is null or exists (select 1 from installed_app a
        where a.name = d.owner_app and a.enabled and not a.activation_pending)) as available,
      coalesce((select array_agg(distinct p.role order by p.role) from permission p
        where p.ref_table = d.name and p.operation = 'read' and p.parent_permission is null), '{}') as readers,
      coalesce((select array_agg(distinct p.role order by p.role) from permission p
        where p.ref_table = d.name and p.operation = 'read' and p.scope_mode = 'all' and p.parent_permission is null), '{}') as whole_readers
    from table_def d where d.kind in ('table', 'settings') order by coalesce(d.label, d.name), d.name`
  const apps = new Map((await sql`select name, manifest->>'title' as title from installed_app`).map((app) => [String(app.name), String(app.title ?? app.name)]))

  // who is scoped on which Table, and the columns of every Table that name one of those Tables (a link to a view
  // holds its base's rows): what tableScope reads, for all the Tables at once
  const scoped = new Map<string, Set<string>>()
  for (const scope of await sql`select distinct allow_table, coalesce(person, service_account) as who from data_scope where allow_table is not null`) {
    const table = String(scope.allow_table)
    scoped.set(table, (scoped.get(table) ?? new Set()).add(String(scope.who)))
  }
  const naming = new Map<string, { column_name: string; column_type: string; reference_table: string }[]>()
  if (scoped.size)
    for (const column of await sql`select c.parent, c.column_name, coalesce(v.view_of, c.reference_table) as dimension
      from column_def c left join table_def v on v.name = c.reference_table and v.kind = 'view'
      where c.column_type = 'Reference' and coalesce(v.view_of, c.reference_table) in ${sql([...scoped.keys()])}`) {
      const parent = String(column.parent)
      naming.set(parent, [...(naming.get(parent) ?? []), { column_name: String(column.column_name), column_type: 'Reference', reference_table: String(column.dimension) }])
    }

  // the rule is taken from the Table's definition, not through getMeta, which asks the caller's page for its app's
  // version (the Admin has none); a Table of an app that is turned off is listed with no rule, as it is read
  const ruled: { row: (typeof tables)[number]; rule: RowRule | null; policy: Policy | null }[] = []
  for (const row of tables)
    ruled.push({
      row, policy: (row.policy as Policy | null) ?? null,
      rule: row.available ? await declaredRule({ name: String(row.name), owner_app: row.owner_app as string | null, row_rule: row.row_rule }) : null,
    })
  const named = ruled.flatMap(({ row, rule, policy }) =>
    [...ruleColumns(rule), policy?.shared_column, policy?.inherit_column].filter((column): column is string => !!column).map((column) => ({ table: String(row.name), column })))
  const labels = new Map((named.length
    ? await sql`select parent, column_name, label from column_def
        where parent in ${sql([...new Set(named.map((n) => n.table))])} and column_name in ${sql([...new Set(named.map((n) => n.column))])}`
    : []).map((column) => [`${String(column.parent)}\n${String(column.column_name)}`, (column.label as string | null) ?? String(column.column_name)]))

  return ruled.map(({ row, rule, policy }) => {
    const table = String(row.name)
    const label = (column: string) => labels.get(`${table}\n${column}`) ?? column
    const readers = row.readers as string[]
    const ownReaders = readers.filter((role) => !(row.whole_readers as string[]).includes(role))
    const scope = tableScope({ name: table, columns: naming.get(table) ?? [], scope_on: row.scope_on as string[] | null, scope_required: row.scope_required as boolean | null }, scoped)
    const people = new Set(scope ? [...(scope.own ?? []), ...scope.refs.flatMap((ref) => [...ref.allowed])] : [])
    // an access policy admits its roles only, so its Table is never read whole by everyone
    const whole = !policy && everyoneReadsWhole(rule, row.whole_readers as string[], everyone)
    return {
      table, label: String(row.label),
      app: row.owner_app ? { name: String(row.owner_app), title: apps.get(String(row.owner_app)) ?? String(row.owner_app) } : null,
      readers, own_readers: ownReaders, everyone: readers.some((role) => everyone.has(role)),
      rule, from: row.row_rule != null ? 'instance' : rule ? 'app' : 'none',
      rule_columns: ruleColumns(rule).map(label),
      everyone_reads_whole: whole,
      narrowed: people.size > 0 || !!policy || ownReaders.length > 0 || (!!rule && rule.kind !== 'all' && !whole),
      data_scope_people: people.size,
      data_scope_tables: scope ? [...new Set([...(scope.own ? [table] : []), ...scope.refs.map((ref) => ref.table)])] : [],
      policy: policy ? { roles: [...policy.roles], shared: policy.shared_column ? label(policy.shared_column) : null, follows: policy.inherit_column ? label(policy.inherit_column) : null } : null,
    }
  })
}
