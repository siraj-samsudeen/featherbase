// #1466: "Check access": how one person comes to read the rows of one Table, step by step, in the order the server
// applies it: signed in, a grant that reaches the Table, its row rule, Data Scope, the app's access policy, and the
// rows shared with them. Each step says what was found, where it comes from and how many rows are left after it.
// Counts and reasons only, never a row. The counts are taken with the conditions scopedWhere itself builds for the
// person (its `parts`), and the last of them is its whole WHERE, so the answer is what a list gives the person.
import { policyNarrowing, rowRuleSchema, type RowRule, type RuleWord } from 'shared'
import { explainRoles, tableLabel } from './access-explanation'
import { actorNames } from './actor-names'
import { rowRuleProblem } from './app-row-rules'
import { sql } from './db'
import { AppError } from './errors'
import { mandatoryWhere } from './mandatory-access'
import { getMeta, type TableMeta } from './meta'
import { getRoles, getScopeMap, isPrivileged, permissionScope, tableScope } from './permissions'
import { placesOf } from './place-scope'
import { ACCESS_LAYERS, hideRetired, scopedWhere, type AccessLayer } from './query'
import { declaredRule, readsConnectedRows, rowRuleOf, withRuleTried } from './row-rule'
import { withinTime } from './table-counts'
import { tableRelation } from './table-engine'

type Frag = ReturnType<typeof sql>

/** The longest one count may take before the page says "not counted" instead of waiting. */
export const CHECK_COUNT_MS = 1_500
/** How many people section 4 of a Table's Access page counts for. */
export const PREVIEW_PEOPLE = 8

export const CHECK_STEPS = ['signed_in', 'reaches', 'rule', 'data_scope', 'policy', 'shared'] as const
export type CheckStepKey = (typeof CHECK_STEPS)[number]

export interface CheckStep {
  key: CheckStepKey
  title: string
  /** `passes`: applies and lets them on. `stops`: they read nothing because of it. `not_applying`: nothing here
   *  concerns this person and Table. `not_reached`: a step before it stopped them. */
  state: 'passes' | 'stops' | 'not_applying' | 'not_reached'
  /** What was found, in words; a record in them is a link on the page. */
  words: RuleWord[]
  /** Where it comes from: how they came by the role, who set the rule or the limit. */
  source: RuleWord[]
  /** Rows left after this step (for `shared`: rows it adds). Null when it has no count. */
  rows: number | null
  /** Why `rows` is null on a step that was reached: the count took too long, or the Table's rows are not ours to count. */
  uncounted: 'slow' | 'outside' | null
}

export interface AccessCheck {
  person: { id: string; name: string }
  table: { name: string; label: string; app: { name: string; title: string } | null }
  steps: CheckStep[]
  /** Every row of the Table (retired rows apart, as a list leaves them out). Null when not counted. */
  total: number | null
  /** The rows the person reads in a list. Null when not counted. */
  reads: number | null
  /** Rows shared with them that they would not otherwise read: opened directly, never listed. */
  shared: number | null
  stopped_at: CheckStepKey | null
  can: { change: boolean; create: boolean; delete: boolean }
  /** Whether the viewer may view as this person now. */
  view_as: boolean
}

const record = (table: string, row: string, name = row): RuleWord => ({ record: { table, row, name } })
const listed = (items: RuleWord[], last = 'and'): RuleWord[] => items.flatMap((item, i) => (i === 0 ? [item] : [i === items.length - 1 ? ` ${last} ` : ', ', item]))
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`
const day = (at: string | null) => (at ? new Date(at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '-') : null)

async function count(table: string, where: Frag): Promise<number | null> {
  const counted = await withinTime<{ rows: string | number }[]>(sql`select count(*)::bigint as rows from ${sql(table)} where ${where}`, CHECK_COUNT_MS)
  return counted ? Number(counted[0]!.rows) : null
}

async function personOf(id: unknown): Promise<{ id: string; name: string; enabled: boolean }> {
  if (typeof id !== 'string' || !id) throw new AppError('ValidationError', 'Choose a person', { person: 'Choose a person' })
  const [row] = await sql`select row_id, enabled, coalesce(nullif(trim(full_name), ''), '@' || nullif(username, ''), row_id) as name from person where row_id = ${id}`
  if (!row) throw new AppError('NotFoundError', `No person ${id}`)
  return { id: String(row.row_id), name: String(row.name), enabled: row.enabled === true }
}

/** How the person came by each of `roles`, in words. */
async function roleSources(person: string, roles: string[]): Promise<RuleWord[]> {
  const explained = (await explainRoles(person)).filter((role) => roles.includes(role.role))
  const names = await actorNames(explained.map((role) => role.given_by))
  const out: RuleWord[] = []
  for (const role of explained) {
    if (out.length) out.push(' ')
    out.push(record('Role', role.role))
    if (role.everyone) out.push(': given to everyone who signs in.')
    else if (role.through && role.app) out.push(role.through.startsWith('the org chart') ? `: given by ${role.through}.` : `: an app role that comes with their role ${role.through}.`)
    else out.push(`: given by ${(role.given_by && names.get(role.given_by)) || 'the system'}${role.given_at ? `, ${day(role.given_at)}` : ''}.`)
  }
  return out
}

/** The roles through which `person` holds a read grant on the Table. */
async function readerRoles(person: string, table: string): Promise<{ role: string; own: boolean }[]> {
  const roles = await getRoles(person)
  const rows = await sql`select role, bool_and(scope_mode = 'creator') as own from permission
    where ref_table = ${table} and operation = 'read' and parent_permission is null and role in ${sql(roles.length ? roles : [''])} group by role order by role`
  return rows.map((row) => ({ role: String(row.role), own: row.own === true }))
}

const RULE_TITLE: Record<RowRule['kind'], string> = { all: 'every row', own: 'their own', places: 'their places', through: 'through another', administrators: 'administrators' }

/** The rule as it falls on this person, in words. */
async function ruleWords(meta: TableMeta, rule: RowRule, person: string): Promise<RuleWord[]> {
  const label = (name: string) => meta.columns.find((c) => c.column_name === name)?.label ?? name
  if (rule.kind === 'all') return ['Whoever reaches this Table reads every row.']
  if (rule.kind === 'administrators') return ['Only System Managers read its rows.']
  const whole = (rule.whole_for ?? []).filter((role) => role !== 'System Manager')
  const held = whole.length ? (await getRoles(person)).filter((role) => whole.includes(role)) : []
  if (held.length) return ['Every row: they hold ', ...listed(held.map((role) => record('Role', role)), 'and'), ', which this rule gives every row.']
  if (rule.kind === 'own') return [`The rows they created${rule.columns?.length ? `, and those naming them in ${rule.columns.map(label).join(' or ')}` : ''}.`]
  if (rule.kind === 'through') {
    const column = meta.columns.find((c) => c.column_name === rule.column)
    const target = column?.reference_base ?? column?.reference_table
    return [`The rows whose ${label(rule.column)} is a `, ...(target ? [record('Table', target, tableLabel(target, (await getMeta(target)).label)), ' '] : []), 'row they can read.']
  }
  const places = await placesOf(person)
  const kinds = Object.keys(rule.columns)
  const within = places.filter((place) => Object.keys(place.filters).length && Object.keys(place.filters).every((kind) => kinds.includes(kind)))
  if (!within.length) return ['The org chart gives them no place this Table is read by, so only the rows they created.']
  return [`Their places on the org chart: ${within.slice(0, 4).map((place) => place.label).join('; ')}${within.length > 4 ? ` and ${within.length - 4} more` : ''}. Also the rows they created.`]
}

async function ruleSource(meta: TableMeta, app: AccessCheck['table']['app']): Promise<RuleWord[]> {
  if (meta.row_rule == null) return app ? ['Set by the ', record('Installed App', app.name, app.title), ' app.'] : []
  const [set] = await sql`select created_by, created_at from access_log where operation = 'set_row_rule' and ref_table = ${meta.name} order by created_at desc limit 1`
  if (!set) return ['Set on this instance.']
  const name = (await actorNames([set.created_by])).get(String(set.created_by)) ?? 'the system'
  return [`Set on this instance by ${name}, ${day((set.created_at as Date).toISOString())}.`]
}

const STEP_TITLES: Record<CheckStepKey, string> = { signed_in: 'Signed in', reaches: 'Reaches the Table', rule: 'Row rule', data_scope: 'Data Scope', policy: 'App policy', shared: 'Shared with them' }
const step = (key: CheckStepKey, state: CheckStep['state'], words: RuleWord[], extra: Partial<CheckStep> = {}): CheckStep =>
  ({ key, title: STEP_TITLES[key], state, words, source: [], rows: null, uncounted: null, ...extra })

/** The rows shared with the person for reading that they would not read otherwise: a share opens a row directly,
 *  past the grant, the rule and Data Scope, but never past the app's access policy (getDoc). */
async function sharedBeyond(meta: TableMeta, person: string, listedWhere: Frag | null): Promise<number | null> {
  if (meta.data_source || meta.kind !== 'table') return null
  const tbl = await tableRelation(meta.name)
  const policy = (await mandatoryWhere(meta, person)).frag
  return count(tbl, sql`${sql(tbl)}.${sql(meta.row_key)} in (select share_name from share where share_table = ${meta.name} and read is true and (person = ${person} or service_account = ${person}))
    and ${policy} and (${listedWhere ?? sql`false`}) is not true`)
}

/**
 * The check. `viewer` is a System Manager (the route refuses anyone else); `mayViewAs` is asked by the route, which
 * holds the viewer's session.
 */
export async function checkAccess(personId: unknown, tableName: unknown, viewAs: (person: string) => Promise<boolean>): Promise<AccessCheck> {
  if (typeof tableName !== 'string' || !tableName) throw new AppError('ValidationError', 'Choose a Table', { table: 'Choose a Table' })
  const person = await personOf(personId)
  const named = await getMeta(tableName)
  // a view is read as its base, and a Sub-table's rows as the rows that hold them: the check is of a Table that has its own rows
  if (named.kind === 'sub_table') throw new AppError('ValidationError', `${tableLabel(named.name, named.label)} is a Sub-table: its rows follow the row that holds them. Check the Table that holds them.`)
  const meta = named.kind === 'view' && named.view_of ? await getMeta(named.view_of) : named
  const [app] = meta.owner_app ? await sql`select name, manifest->>'title' as title from installed_app where name = ${meta.owner_app}` : []
  const table: AccessCheck['table'] = { name: meta.name, label: tableLabel(meta.name, meta.label), app: app ? { name: String(app.name), title: String(app.title ?? app.name) } : null }
  const steps: CheckStep[] = []
  const answer = (rest: Partial<AccessCheck> = {}): AccessCheck => {
    const stopped = steps.find((s) => s.state === 'stops')?.key ?? null
    for (const key of CHECK_STEPS) if (!steps.some((s) => s.key === key)) steps.push(step(key, 'not_reached', []))
    steps.sort((a, b) => CHECK_STEPS.indexOf(a.key) - CHECK_STEPS.indexOf(b.key))
    return { person: { id: person.id, name: person.name }, table, steps, total: null, reads: stopped ? 0 : null, shared: null, stopped_at: stopped, can: { change: false, create: false, delete: false }, view_as: false, ...rest }
  }
  const outside = Boolean(meta.data_source)
  const countable = !outside && meta.kind === 'table'
  const tbl = countable ? await tableRelation(meta.name) : ''
  // every row a list would count: retired rows apart
  const total = countable ? await count(tbl, sql`${hideRetired(meta, []).length ? sql`${sql(tbl)}.retired_at is null` : sql`true`}`) : null
  const uncounted = (rows: number | null): Pick<CheckStep, 'rows' | 'uncounted'> => ({ rows, uncounted: rows === null ? (countable ? 'slow' : 'outside') : null })

  // 1 · signed in
  const source: RuleWord[] = ['Their record: ', record('Person', person.id, person.name), '.']
  if (!person.enabled) {
    steps.push(step('signed_in', 'stops', ['Turned off: this person cannot sign in.'], { source }))
    return answer({ total })
  }
  steps.push(step('signed_in', 'passes', ['An active account: they can sign in.'], { source }))

  // 2 · a grant that reaches the Table (and the app's access policy, which lets in only its roles)
  const roles = await getRoles(person.id)
  const privileged = await isPrivileged(person.id)
  const scope = await permissionScope(person.id, meta.name, 'read')
  const policy = meta.access_policy ?? null
  const view_as = await viewAs(person.id)
  if (scope === 'none') {
    const admitted = !policy || policy.roles.some((role) => roles.includes(role))
    steps.push(step('reaches', 'stops', admitted
      ? ['No role they hold has a read grant on this Table.']
      : ['The app’s access policy lets in only those holding ', ...listed(policy!.roles.map((role) => record('Role', role)), 'or'), ', and they hold none of them.'],
    { source: admitted ? [] : table.app ? ['Set by the ', record('Installed App', table.app.name, table.app.title), ' app.'] : [] }))
    const shared = await sharedBeyond(meta, person.id, null)
    steps.push(shared ? step('shared', 'passes', [`${plural(shared, 'row')} shared with them directly: they open by their link, and are not in the list.`], { rows: shared }) : step('shared', 'not_applying', ['No rows shared directly.'], { rows: shared }))
    return answer({ total, shared, view_as })
  }
  const can = {
    change: (await permissionScope(person.id, meta.name, 'write')) !== 'none',
    create: (await permissionScope(person.id, meta.name, 'create')) !== 'none',
    delete: (await permissionScope(person.id, meta.name, 'delete')) !== 'none',
  }
  const cannot = (['change', 'create', 'delete'] as const).filter((op) => !can[op])
  const may = (['change', 'create', 'delete'] as const).filter((op) => can[op])
  const operations = `${may.length ? ` Can ${may.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : ''}${cannot.length ? ` Cannot ${cannot.join(', ').replace(/, ([^,]*)$/, ' or $1')}.` : ''}`
  const readers = privileged ? [] : await readerRoles(person.id, meta.name)

  // a Table whose rows are not ours to count: a connected Table (its rows live on its source) and a Settings Table (one row)
  if (!countable) {
    steps.push(step('reaches', 'passes', privileged ? [`A System Manager reaches every Table.${operations}`] : ['Reads through ', ...listed(readers.map((r) => record('Role', r.role))), `.${operations}`],
      { source: privileged ? [] : await roleSources(person.id, readers.map((r) => r.role)), ...uncounted(null) }))
    const rule = await rowRuleOf(meta)
    const reads = privileged || (outside ? await readsConnectedRows(meta, person.id) : rule?.kind === 'all')
    const words: RuleWord[] = privileged ? ['Does not narrow a System Manager.'] : !rule ? ['Closed: no rule yet. Only System Managers read its rows.'] : await ruleWords(meta, rule, person.id)
    steps.push(step('rule', privileged ? 'not_applying' : reads ? 'passes' : 'stops', words, { title: rule && !privileged ? `Row rule: ${RULE_TITLE[rule.kind]}` : 'Row rule', source: await ruleSource(meta, table.app), ...(reads ? uncounted(null) : {}) }))
    if (reads) {
      const why = outside ? 'A connected Table is read whole or not at all: its rows live on its source.' : 'A Settings Table has one row.'
      for (const key of ['data_scope', 'policy', 'shared'] as const) steps.push(step(key, 'not_applying', [why]))
    }
    return answer({ total, reads: reads ? null : 0, can, view_as })
  }

  const scoped = await scopedWhere(meta.name, person.id, hideRetired(meta, []))
  const upTo = (layer: AccessLayer): Frag => ACCESS_LAYERS.slice(0, ACCESS_LAYERS.indexOf(layer) + 1).reduce<Frag>((all, part) => sql`${all} and ${scoped.parts[part]}`, scoped.parts.base)
  const own = scope === 'own_rows'
  const afterGrant = await count(scoped.table, upTo('grant'))
  steps.push(step('reaches', 'passes', privileged
    ? [`A System Manager reaches every Table.${operations}`]
    : ['Reads through ', ...listed(readers.map((r) => record('Role', r.role))), own ? ', a grant for the rows they created only.' : '.', operations],
  { source: privileged ? [] : await roleSources(person.id, readers.map((r) => r.role)), ...uncounted(afterGrant) }))

  // 3 · the row rule
  const rule = await rowRuleOf(meta)
  const ruleStep = { title: rule && !privileged ? `Row rule: ${RULE_TITLE[rule.kind]}` : 'Row rule', source: await ruleSource(meta, table.app) }
  if (privileged) steps.push(step('rule', 'not_applying', ['Does not narrow a System Manager.'], { ...ruleStep, ...uncounted(afterGrant) }))
  else if (!rule || rule.kind === 'administrators') {
    steps.push(step('rule', 'stops', rule ? ['Only System Managers read its rows.'] : ['Closed: no rule yet. Only System Managers read its rows.'], ruleStep))
    const shared = await sharedBeyond(meta, person.id, null)
    steps.push(shared ? step('shared', 'passes', [`${plural(shared, 'row')} shared with them directly: they open by their link, and are not in the list.`], { rows: shared }) : step('shared', 'not_applying', ['No rows shared directly.'], { rows: shared }))
    return answer({ total, shared, can, view_as })
  } else steps.push(step('rule', 'passes', await ruleWords(meta, rule, person.id), { ...ruleStep, ...uncounted(await count(scoped.table, upTo('rule'))) }))

  // 4 · Data Scope
  const afterScope = await count(scoped.table, upTo('scope'))
  const limit = privileged ? null : tableScope(meta, await getScopeMap(person.id))
  if (privileged) steps.push(step('data_scope', 'not_applying', ['Does not narrow a System Manager.'], uncounted(afterScope)))
  else if (!limit) steps.push(step('data_scope', 'not_applying', ['No limit set for this person on this Table.'], uncounted(afterScope)))
  else {
    const dimensions = [...new Set([...(limit.own ? [meta.name] : []), ...limit.refs.map((ref) => ref.table), ...limit.missing])]
    const setters = await sql`select distinct created_by from data_scope where (person = ${person.id} or service_account = ${person.id}) and allow_table in ${sql(dimensions.length ? dimensions : [''])}`
    const names = await actorNames(setters.map((row) => row.created_by))
    const words: RuleWord[] = limit.none
      ? ['This Table is read only within a Data Scope, and they have none on ', ...listed(limit.missing.map((name) => record('Table', name))), '.']
      : ['Limited to ', ...listed([
        ...(limit.own ? [`${plural(limit.own.size, 'row')} of this Table`] : []),
        ...limit.refs.map((ref) => `rows whose ${meta.columns.find((c) => c.column_name === ref.column)?.label ?? ref.column} is one of ${plural(ref.allowed.size, 'row')} they are limited to`),
      ]), '. It applies on top of the rule, to rows that name them too.']
    steps.push(step('data_scope', 'passes', words, { source: setters.length ? [`Set by ${[...new Set(setters.map((row) => names.get(String(row.created_by)) ?? 'the system'))].join(', ')}.`] : [], ...uncounted(afterScope) }))
  }

  // 5 · the app's access policy: the whole of what a list gives them
  const reads = await count(scoped.table, scoped.where as Frag)
  const narrowing = policyNarrowing(policy && {
    shared: policy.shared_column ? meta.columns.find((c) => c.column_name === policy.shared_column)?.label ?? policy.shared_column : null,
    follows: policy.inherit_column ? meta.columns.find((c) => c.column_name === policy.inherit_column)?.label ?? policy.inherit_column : null,
  })
  if (!policy) steps.push(step('policy', 'not_applying', ['None on this Table.'], uncounted(reads)))
  else steps.push(step('policy', 'passes', [
    'Lets them in: they hold ', ...listed(policy.roles.filter((role) => roles.includes(role)).map((role) => record('Role', role))), '.',
    !narrowing ? ' It keeps no row from those it lets in.' : policy.shared_column ? ` It leaves them ${narrowing}.` : ` Under it, ${narrowing}.`,
  ], { source: table.app ? ['Set by the ', record('Installed App', table.app.name, table.app.title), ' app.'] : [], ...uncounted(reads) }))

  // 6 · rows shared with them
  const shared = await sharedBeyond(meta, person.id, scoped.where as Frag)
  steps.push(shared
    ? step('shared', 'passes', [`${plural(shared, 'more row')} shared with them directly: they open by their link, and are not in the list.`], { rows: shared })
    : step('shared', 'not_applying', [shared === null ? 'Shares were not counted.' : 'No rows shared beyond those above.'], { rows: shared, uncounted: shared === null ? 'slow' : null }))
  return answer({ total, reads, shared, can, view_as })
}

export interface AccessPreview {
  /** Why the rule as chosen cannot be counted with (what a save would refuse it for), else null. */
  problem: string | null
  total: number | null
  people: { id: string; name: string; through: string[]; rows: number | null }[]
  /** More people reach the Table than are counted for. */
  more: boolean
}

/**
 * Section 4 of a Table's Access page: for a few of the people who reach the Table, the rows each would read with
 * `rule` (the rule as chosen on the page, saved or not). Each is counted through scopedWhere with the rule tried.
 */
export async function previewAccess(tableName: string, input: { row_rule?: unknown }): Promise<AccessPreview> {
  const meta = await getMeta(tableName)
  const none: AccessPreview = { problem: null, total: null, people: [], more: false }
  if (meta.kind !== 'table' || meta.data_source) return none
  let rule: RowRule | null
  if (!Object.hasOwn(input, 'row_rule')) rule = await declaredRule(meta)
  else if (input.row_rule == null) rule = null
  else {
    const parsed = rowRuleSchema.safeParse(input.row_rule)
    if (!parsed.success) return { ...none, problem: parsed.error.issues[0]?.message ?? 'Invalid row rule' }
    const problem = rowRuleProblem(meta, parsed.data)
    if (problem) return { ...none, problem }
    rule = parsed.data
  }
  const tbl = await tableRelation(meta.name)
  const total = await count(tbl, sql`${hideRetired(meta, []).length ? sql`${sql(tbl)}.retired_at is null` : sql`true`}`)
  // the roles that hold a read grant, and the people who hold one of them themselves; a role that reaches a person
  // another way (everyone, an app's binding, the org chart) is found by asking for each candidate
  const granted = (await sql`select distinct role from permission where ref_table = ${meta.name} and operation = 'read' and parent_permission is null`).map((row) => String(row.role))
  if (!granted.length) return { ...none, total }
  const { everyoneRoles } = await import('./everyone-roles')
  const everyone = new Set(['All', ...(await everyoneRoles(sql))])
  const candidates = granted.some((role) => everyone.has(role))
    ? await sql`select row_id from person where enabled and not coalesce(built_in, false) order by full_name, row_id limit ${PREVIEW_PEOPLE * 4}`
    : await sql`select row_id from person p where enabled and not coalesce(built_in, false) and (
        exists (select 1 from has_role h where h.parent = p.row_id and h.parenttype = 'Person' and h.role in ${sql(granted)})
        or exists (select 1 from has_role h join app_role_binding b on b.bound_role = h.role where h.parent = p.row_id and h.parenttype = 'Person' and b.app_role in ${sql(granted)})
        or exists (select 1 from app_role_from_org_chart o where o.person = p.row_id and o.app_role in ${sql(granted)}))
      order by full_name, row_id limit ${PREVIEW_PEOPLE * 4}`
  const people: AccessPreview['people'] = []
  let more = false
  for (const candidate of candidates) {
    const id = String(candidate.row_id)
    if (await isPrivileged(id)) continue
    if ((await permissionScope(id, meta.name, 'read')) === 'none') continue
    if (people.length === PREVIEW_PEOPLE) { more = true; break }
    const rows = await withRuleTried(meta.name, rule, async () => {
      const scoped = await scopedWhere(meta.name, id, hideRetired(meta, []))
      return count(scoped.table, scoped.where as Frag)
    })
    people.push({ id, name: (await personOf(id)).name, through: (await readerRoles(id, meta.name)).map((r) => r.role), rows })
  }
  return { problem: null, total, people, more }
}
