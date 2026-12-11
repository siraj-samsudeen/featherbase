import { z } from 'zod'
import { personScopeSchema, type AppScopeProvider, type AppScopeProviderContext, type PersonScope, type ScopePlace } from 'shared'
import { inAppTransaction, sql, withTransaction } from './db'
import { getMeta } from './meta'
import { getDoc } from './document'
import { getList } from './query'
import { withAppIdentity } from './app-lifecycle'
import { AppError } from './errors'
import { getRoles } from './permissions'

/** The instance's one scope-providing app, bound by runtime-packages. */
export interface ScopeProviderBinding {
  app: string
  /** The provider app's title, for its "not set up yet" answer. */
  title: string
  /** The provider app's installed version, verified against its artifact. */
  version: string
  tables: readonly string[]
  /** #967: of `tables`, those read without the `decides_scope` mark. */
  unmarkedTables?: readonly string[]
  /** #1247: of `tables`, those the instance may not have yet (checked with documents.available()). */
  optionalTables?: readonly string[]
  /** #1280: per Table, columns the instance may not have yet. The provider may name one in a read only after
   *  documents.available(table, columns) said it is there, in the same run: an unchecked read is refused
   *  everywhere, so marking a column optional never hides an unguarded read. */
  optionalColumns?: Readonly<Record<string, readonly string[]>>
  /** #660: the identifier systems whose current values the provider gets. */
  identifiers: readonly string[]
  provide: AppScopeProvider
}

/** Why a person has no usable scope. Every reason means no access. */
export class NoPersonScope extends Error {
  constructor(readonly reason: 'configuration' | 'provider' | 'scope') { super('No person scope') }
}

/** Ask the provider for `user`'s places and hold the answer to the scope
 *  shape. No provider, a provider that throws or reads outside what it
 *  declared, an invalid shape and an empty scope all throw NoPersonScope:
 *  an empty scope is never read as everything, for an administrator too.
 *  #660: a declared identifier system the instance lacks answers "not set
 *  up yet" before the provider runs, so no one gets a scope either.
 *
 *  Codex round 2 on #661: the declared systems' rows are locked FOR SHARE
 *  before they are checked, and the lock lasts until the transaction ends,
 *  after the provider has answered. An admin turning a system off or making
 *  it Secret waits until then, and the next request sees the change. A
 *  request already runs in a transaction (withAppAuthorization), so the lock
 *  is taken in it; called outside one, this opens its own. The rows are taken
 *  in key order, after whatever the request already holds: the app lifecycle
 *  lock (on its own connection) and any idempotency lock. Saving an
 *  Identifier System takes neither, so the wait cannot turn into a cycle. */
export async function resolvePersonScope(user: string, binding: ScopeProviderBinding | undefined): Promise<PersonScope> {
  if (!binding) throw new NoPersonScope('configuration')
  if (!inAppTransaction()) return withTransaction(() => resolvePersonScope(user, binding))
  await assertIdentifierSystems(binding)
  const [person] = await sql`select row_id, email from person where row_id = ${user}`
  let answer: unknown
  try {
    const identifiers = await currentIdentifiers(user, binding.identifiers)
    // #1192: the roles the platform enforces for this person, as an app read's
    // `roles` gets them: read now, never kept for another request.
    const roles = Object.freeze([...new Set(await getRoles(user))].sort())
    answer = await withAppIdentity(binding.app, binding.version, () => withScopeReads(binding, async documents =>
      binding.provide(Object.freeze({ person: Object.freeze({ id: user, email: (person?.email as string | null) ?? null, identifiers, roles }), documents }))))
  } catch { throw new NoPersonScope('provider') }
  const parsed = personScopeSchema.safeParse(answer)
  if (!parsed.success) throw new NoPersonScope('provider')
  if (!parsed.data.length) throw new NoPersonScope('scope')
  return parsed.data
}

async function assertIdentifierSystems(binding: ScopeProviderBinding) {
  if (!binding.identifiers.length) return
  // Owner decision 27-Oct-2026 (provisional): a turned-off system passes no
  // values; it is treated exactly as a missing one. Codex round 1: so is a
  // Secret system, whose rows may still hold a plain value recorded before
  // it was made Secret; no value or hint of one ever reaches an app.
  const locked = await sql`select row_id, enabled, sensitivity from identifier_system
    where row_id in ${sql(binding.identifiers)} order by row_id for share`
  const on = new Set(locked.filter(row => row.enabled === true && row.sensitivity !== 'Secret').map(row => String(row.row_id)))
  const missing = binding.identifiers.filter(system => !on.has(system))
  if (!missing.length) return
  console.warn(`[apps] ${binding.app} is not set up yet; its scope provider needs the identifier systems ${missing.join(', ')}, present and turned on`)
  throw new AppError('NotSetUpError', `${binding.title} is not set up yet. An administrator needs to finish setting it up.`)
}

// #660: the person's current values in each system the provider declared,
// read fresh with the scope, and nothing from any other system. Current means
// valid today (owner decision 27-Oct-2026, provisional): started on or before
// today and not yet ended, so a value with a future start is not passed.
// Today is India's day, as the leaver check and the access alerts count it.
async function currentIdentifiers(user: string, systems: readonly string[]): Promise<AppScopeProviderContext['person']['identifiers']> {
  const values: Record<string, { value: string; shared: boolean }[]> = Object.fromEntries(systems.map(system => [system, []]))
  if (systems.length) {
    // The system's state is checked again here, in the same read, so a
    // system turned off or made Secret since the check passes nothing.
    // #662: `shared` says another person holds the same value in the same
    // system today. Holders are counted by the person they resolve to (a
    // replaced record counts as its survivor), so a person's own merged-away
    // record is not someone else. Only the boolean leaves this query: never
    // who, or how many.
    for (const row of await sql`select i.system, i.value,
        exists (select 1 from person_identifier o join person op on op.row_id = o.person_id
          where o.system = i.system and o.value = i.value and o.valid @> (now() at time zone 'Asia/Kolkata')::date
            and coalesce(op.replaced_by, op.row_id) <> coalesce(me.replaced_by, me.row_id)) as shared
      from person_identifier i
      join identifier_system s on s.row_id = i.system and s.enabled and s.sensitivity <> 'Secret'
      join person me on me.row_id = i.person_id
      where i.person_id = ${user} and i.system in ${sql(systems)} and i.valid @> (now() at time zone 'Asia/Kolkata')::date and i.value is not null order by i.system, i.value`)
      values[String(row.system)].push(Object.freeze({ value: String(row.value), shared: row.shared === true }))
  }
  return Object.freeze(Object.fromEntries(Object.entries(values).map(([system, list]) => [system, Object.freeze(list)])))
}

// The provider reads as the platform, not as the person (a manager needs no
// grant on the roster), so its reach is the declaration: only the Tables it
// named, and only those marked as deciding scope or named as read unmarked. Reads are awaited one at a
// time and end when the provider returns; any failure fails the whole scope.
async function withScopeReads<T>(binding: ScopeProviderBinding, fn: (documents: AppScopeProviderContext['documents']) => Promise<T>): Promise<T> {
  let open = true
  let pending: Promise<unknown> | undefined
  let failed = false
  /** #1280: the optional columns this run has confirmed are there, as "Table.column". */
  const confirmed = new Set<string>()
  /** An optional column named in a read that this run has not confirmed, or null. */
  async function unconfirmed(table: string, args: NonNullable<Parameters<AppScopeProviderContext['documents']['list']>[1]>): Promise<string | null> {
    const optional = binding.optionalColumns?.[table] ?? []
    if (!optional.length) return null
    // Without an order_by the Table's own sort column orders the rows, so it is read too (Codex round 6).
    const sort = args.order_by ? [] : [(await getMeta(table)).sort_column].filter(Boolean)
    const named = [...(args.fields ?? []), ...(args.filters ?? []).map(([column]) => column), ...sort,
      ...String(args.order_by ?? '').split(',').map((part) => part.trim().split(/\s+/)[0]).filter(Boolean)]
    return named.find((column) => optional.includes(String(column)) && !confirmed.has(`${table}.${String(column)}`)) ?? null
  }
  /** Why the provider may not read `table`, or null when it may. */
  async function refusal(table: string): Promise<string | null> {
    if (!binding.tables.includes(table)) return 'Scope provider read an undeclared Table'
    const meta = await getMeta(table)
    // #967: only the provider's own Tables must carry the mark. A Table another
    // app took over (#1566) is still the instance's to name as read unmarked.
    const allowedUnmarked = binding.unmarkedTables?.includes(table) && meta.owner_app !== binding.app
    if ((!meta.decides_scope && !allowedUnmarked) || meta.system || meta.data_source || meta.kind !== 'table') return 'Scope provider read a Table not marked as deciding scope'
    // A row read loads its Sub-table rows, from a Table never declared or
    // marked; refused, as action documents refuse them.
    if (meta.columns.some((column) => column.column_type === 'Sub-table')) return 'Scope provider read a Table with Sub-tables'
    return null
  }
  /** One read at a time, only while the provider runs; any failure refuses the person's scope. */
  async function guarded<R>(work: () => Promise<R>): Promise<R> {
    if (!open || pending) { failed = true; throw new Error('Scope provider reads must be awaited one at a time') }
    const run = work()
    pending = run
    try { return await run } catch (error) { failed = true; throw error } finally { pending = undefined }
  }
  const read = <R>(table: string, work: () => Promise<R>) => guarded(async () => {
    const refused = await refusal(table)
    if (refused) throw new Error(refused)
    return JSON.parse(JSON.stringify(await work())) as R
  })
  const documents: AppScopeProviderContext['documents'] = Object.freeze({
    // #1247: whether the provider may read a Table now. A Table the instance lacks is not available, and
    // answering so is no failure: it contributes nothing. Reading it anyway is still refused.
    available: (table: string, columns?: readonly string[]) => guarded(async () => {
      if (typeof table !== 'string' || !table || !binding.tables.includes(table)) return false
      // Not defined on this instance (its app not installed, or the Table not created yet): not available.
      // A defined Table whose app is turned off still fails, as a read of it would.
      const [defined] = await sql`select 1 from table_def where name = ${table}`
      if (!defined) return false
      if ((await refusal(table)) !== null) return false
      // #1280: and, when asked, every named column is there; an optional one is then confirmed for this run.
      if (!columns?.length) return true
      const meta = await getMeta(table)
      const there = columns.every((column) => typeof column === 'string' && meta.columns.some((c) => c.column_name === column))
      if (there) for (const column of columns) confirmed.add(`${table}.${column}`)
      return there
    }),
    get: (table, rowId) => read(table, () => {
      if (typeof rowId !== 'string' || !rowId) throw new Error('A row ID is required')
      // #1280 (Codex round 5): a whole row holds every optional column, so each must be confirmed first.
      const unchecked = (binding.optionalColumns?.[table] ?? []).find((column) => !confirmed.has(`${table}.${column}`))
      if (unchecked) throw new Error(`Scope provider read optional column ${table}.${unchecked} without checking it is there (documents.available)`)
      return getDoc(table, rowId)
    }),
    list: (table, args = {}) => read(table, async () => {
      if (args.filters?.some(([, operator]) => operator === 'related' || operator === 'not related')) throw new Error('Scope provider lists do not support related filters')
      const unchecked = await unconfirmed(table, args)
      if (unchecked) throw new Error(`Scope provider read optional column ${table}.${unchecked} without checking it is there (documents.available)`)
      // #859: retiring a row never changes access, so scope sees retired rows.
      return (await getList(table, { ...args, with_retired: true })).data
    }),
  })
  try { return await fn(documents) } finally {
    open = false
    if (pending) { failed = true; await pending.catch(() => {}) }
    if (failed) throw new Error('A scope provider read failed')
  }
}

// #559 (design E1): what a `person_scope` request may name — places by their
// label, and filter values. The platform narrows the person's scope to them
// and hands the handler only the narrowed places.
const text = z.string().min(1).max(200)
const distinct = (values: string[]) => new Set(values).size === values.length
const requestedScope = z.object({
  places: z.array(text).min(1).refine(distinct).optional(),
  filters: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), z.array(text).min(1).refine(distinct))
    .refine((filters) => Object.keys(filters).length > 0).optional(),
}).strict()

/** Does `fresh` still cover everything `stored` covered? Each stored place
 *  must be allowed whole by some fresh place: every filter the fresh place
 *  constrains, the stored place constrained too, to a subset of its values.
 *  A filter the stored place left open but the fresh one restricts is not
 *  covered. A replay answers from its stored result, so it is admitted only
 *  when this holds. */
export function coversPersonScope(stored: PersonScope, fresh: PersonScope): boolean {
  return stored.every((place) => fresh.some((current) =>
    Object.entries(current.filters).every(([name, allowed]) => {
      const values = place.filters[name]
      return !!values && values.every((value) => allowed.includes(value))
    })))
}

/** The person's scope narrowed to what the request names, or null when the
 *  request names anything outside it: a place the person does not cover, or a
 *  filter value that no single place covers together with the others. A
 *  place that does not name a requested filter keeps its own filters and
 *  gains the requested values, which narrows it; it never widens it. */
export function narrowPersonScope(scope: PersonScope, request: unknown): PersonScope | null {
  if (request === undefined) return scope
  const parsed = requestedScope.safeParse(request)
  if (!parsed.success) return null
  const { places: labels, filters: requested } = parsed.data
  let places: ScopePlace[] = [...scope]
  if (labels) {
    if (labels.some((label) => !scope.some((place) => place.label === label))) return null
    places = scope.filter((place) => labels.includes(place.label))
  }
  if (!requested) return places
  const narrowed: ScopePlace[] = []
  for (const place of places) {
    const filters: Record<string, readonly string[]> = { ...place.filters }
    let empty = false
    for (const [name, values] of Object.entries(requested)) {
      const own = place.filters[name]
      filters[name] = own ? values.filter((value) => own.includes(value)) : values
      if (!filters[name].length) empty = true
    }
    if (empty) {
      if (labels) return null
      continue
    }
    const confirmation = place.confirmation && Object.fromEntries(Object.entries(place.confirmation)
      .map(([name, statuses]) => [name, Object.fromEntries(Object.entries(statuses).filter(([value]) => filters[name].includes(value)))]))
    narrowed.push({ ...place, filters, ...(confirmation ? { confirmation } : {}) })
  }
  const covered = Object.entries(requested).every(([name, values]) =>
    values.every((value) => narrowed.some((place) => place.filters[name].includes(value))))
  return covered ? narrowed : null
}
