// #1466: what the Access page of one Table reads, in one answer: the Table's row rule and who said it, the kinds of
// rule and the columns the Table can take (asked of rowRuleProblem, so the page offers only what a save accepts), the
// kinds of place the instance knows, and the further limits on its rows as counts and words. Never a row.
import { ROW_RULE_KINDS, type RowRule } from 'shared'
import { rowRuleProblem } from './app-row-rules'
import { sql, withTransaction } from './db'
import { AppError } from './errors'
import { admittedToTable } from './mandatory-access'
import { getMeta, type TableMeta } from './meta'
import { tableScope } from './permissions'
import { setMatrixRole } from './permission-matrix'
import { declaredRule, setRowRule } from './row-rule'

interface NamedColumn { name: string; label: string }

export interface TableAccess {
  table: string
  label: string
  kind: TableMeta['kind']
  /** The module the Table sits in, for the page's way back. */
  module: string | null
  /** Whether the asker may open the Table itself: an access policy can keep a System Manager from it. */
  can_open: boolean
  /** Its rows live on an outside source. */
  connected: boolean
  app: { name: string; title: string } | null
  /** The Tables a Sub-table's rows are held by, or a view's base: the Tables whose access it follows. */
  follows: { table: string; label: string }[]
  /** The Table's own rule now: the instance's, else its app's. Null for none, and for a Sub-table or a view. */
  rule: RowRule | null
  from: 'instance' | 'app' | 'none'
  /** What the app declares, whatever the instance says: what clearing the instance's rule returns to. */
  app_rule: RowRule | null
  /** The kinds of rule this Table can take; none for a Sub-table or a view. */
  kinds: RowRule['kind'][]
  /** Columns an `own` rule can name: links to Person. */
  person_columns: NamedColumn[]
  /** Columns a `through` rule can name, each with the Table it points at. */
  through_columns: (NamedColumn & { table: string; table_label: string })[]
  /** Columns a kind of place can be read from. */
  place_columns: NamedColumn[]
  /** The kinds of place (store, section, …) this instance's apps and its own rules read rows by. */
  place_kinds: string[]
  limits: {
    /** People and service accounts whose Data Scope narrows this Table's rows. */
    data_scope_people: number
    /** The Tables whose Data Scopes those are: this one, and those its rows name. */
    data_scope_tables: string[]
    shared_rows: number
    shared_people: number
    /** The mandatory access policy: the roles it admits, and the labels of its shared mark and of the row it follows. */
    policy: { roles: string[]; shared: string | null; follows: string | null } | null
  }
}

/** The scope filters this instance reads rows by: those its running apps map in a row rule or a dataset, and those
 *  the instance's own rules map. A scope provider does not declare its filters, so what is mapped is what is known. */
async function placeKinds(): Promise<string[]> {
  const apps = await sql`select manifest from installed_app where enabled and not activation_pending and manifest is not null`
  const rules = await sql`select row_rule from table_def where row_rule->>'kind' = 'places'`
  const kinds = new Set<string>()
  const add = (mapping: unknown) => { for (const kind of Object.keys((mapping ?? {}) as object)) kinds.add(kind) }
  for (const { manifest } of apps as unknown as { manifest: { rowRules?: Record<string, { kind: string; columns?: unknown }>; datasets?: { filters?: unknown }[] } }[]) {
    for (const rule of Object.values(manifest.rowRules ?? {})) if (rule.kind === 'places') add(rule.columns)
    for (const dataset of manifest.datasets ?? []) add(dataset.filters)
  }
  for (const { row_rule } of rules) add((row_rule as { columns?: unknown }).columns)
  return [...kinds].sort()
}

async function labelsOf(tables: string[]): Promise<Map<string, string>> {
  const rows = tables.length ? await sql`select name, label from table_def where name in ${sql(tables)}` : []
  return new Map(rows.map((row) => [String(row.name), String(row.label ?? row.name)]))
}

async function limitsOf(meta: TableMeta): Promise<TableAccess['limits']> {
  // every Table a Data Scope names, each standing for "someone is scoped on it": tableScope then says which of them
  // narrow this Table (its own rows, and the Reference columns its scope declaration counts)
  const scoped = await sql`select distinct allow_table from data_scope where allow_table is not null`
  const scope = tableScope(meta, new Map(scoped.map((row) => [String(row.allow_table), new Set<string>()])))
  const dimensions = scope ? [...new Set([...(scope.own ? [meta.name] : []), ...scope.refs.map((ref) => ref.table)])] : []
  const [scopes] = dimensions.length
    ? await sql`select count(distinct coalesce(person, service_account))::int as people from data_scope where allow_table in ${sql(dimensions)}`
    : [{ people: 0 }]
  const [shares] = await sql`select count(distinct share_name)::int as rows, count(distinct coalesce(person, service_account))::int as people
    from share where share_table = ${meta.name} and read is true`
  const label = (name: string | undefined) => (name ? meta.columns.find((c) => c.column_name === name)?.label ?? name : null)
  const policy = meta.access_policy
  return {
    data_scope_people: Number(scopes!.people), data_scope_tables: dimensions, shared_rows: Number(shares!.rows), shared_people: Number(shares!.people),
    policy: policy ? { roles: [...policy.roles], shared: label(policy.shared_column), follows: label(policy.inherit_column) } : null,
  }
}

export async function tableAccess(name: string, user: string): Promise<TableAccess> {
  const meta = await getMeta(name)
  const takes = (rule: RowRule) => rowRuleProblem(meta, rule) === null
  const kinds = ROW_RULE_KINDS.filter((kind) => (kind === 'all' || kind === 'administrators' ? takes({ kind }) : takes({ kind: 'own' })))
  const narrows = kinds.includes('own')
  const named = (c: { column_name: string; label: string | null }): NamedColumn => ({ name: c.column_name, label: c.label ?? c.column_name })
  const through = narrows ? meta.columns.filter((c) => takes({ kind: 'through', column: c.column_name })) : []
  const holders = meta.kind === 'sub_table'
    ? (await sql`select distinct parent from column_def where column_type = 'Sub-table' and row_table = ${meta.name} order by parent`).map((row) => String(row.parent))
    : meta.kind === 'view' && meta.view_of ? [meta.view_of] : []
  const labels = await labelsOf([...holders, ...through.map((c) => c.reference_base ?? c.reference_table!)])
  const [app] = meta.owner_app ? await sql`select name, manifest->>'title' as title from installed_app where name = ${meta.owner_app}` : []
  const { appRowRule } = await import('./runtime-packages')
  const appRule = kinds.length && meta.owner_app ? appRowRule(meta.owner_app, meta.name) : null
  const rule = kinds.length ? await declaredRule(meta) : null
  return {
    table: meta.name, label: meta.label ?? meta.name, kind: meta.kind, module: meta.module ?? null, can_open: await admittedToTable(user, meta.name), connected: Boolean(meta.data_source),
    app: app ? { name: String(app.name), title: String(app.title ?? app.name) } : null,
    follows: holders.map((table) => ({ table, label: labels.get(table)! })),
    rule, from: kinds.length && meta.row_rule != null ? 'instance' : rule ? 'app' : 'none', app_rule: appRule, kinds,
    person_columns: narrows ? meta.columns.filter((c) => takes({ kind: 'own', columns: [c.column_name] })).map(named) : [],
    through_columns: through.map((c) => {
      const table = c.reference_base ?? c.reference_table!
      return { ...named(c), table, table_label: labels.get(table)! }
    }),
    // a column that links to Person is no place
    place_columns: narrows ? meta.columns.filter((c) => c.reference_table !== 'Person' && takes({ kind: 'places', columns: { place: c.column_name } })).map(named) : [],
    place_kinds: await placeKinds(),
    limits: await limitsOf(meta),
  }
}

/** The page's Save: the grants of the roles it changed and, when `row_rule` is sent, the Table's rule (null takes it
 *  away), in one transaction. A refused rule or grant saves nothing. */
export async function saveTableAccess(name: string, input: { grants?: unknown; row_rule?: unknown }, user: string): Promise<void> {
  const grants = (input.grants ?? []) as ({ role?: unknown } & Record<string, unknown>)[]
  if (!Array.isArray(grants) || grants.some((grant) => typeof grant?.role !== 'string' || !grant.role))
    throw new AppError('ValidationError', 'Expected { grants: [{ role, … }], row_rule }')
  await withTransaction(async () => {
    for (const grant of grants) await setMatrixRole(name, grant.role as string, grant, user)
    if (Object.hasOwn(input, 'row_rule')) await setRowRule(name, input.row_rule, user)
  })
}
