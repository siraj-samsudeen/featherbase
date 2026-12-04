import { z } from 'zod'
import { afterCommitOf } from './action-transaction'
import { sql, withTransaction } from './db'
import { AppError } from './errors'
import { viewsOf } from './views'
import { readLegacyPermission, type ColumnLevel } from './app-permission-format'
import { createTable, tableRelation, quoteRelation } from './table-engine'
import { adoptionLine, declareAppTable, existingLast, type Adoption } from './table-adoption'
import { logActivity } from './audit'
import { asNameList, declaresOwnPages } from './installed-app-ledger'
import { ensureHomePageForTable } from './home-pages'
import { getMeta, invalidateMeta, physicalRowKey } from './meta'
import { saveDoc, deleteDoc } from './document'
import { reflectTables } from './sources/reflect'
import { invalidateSources } from './sources/registry'
import { activeApps, appOperation, provisionApp } from './app-lifecycle'
import { cadenceSeconds, jobRegistrant, registerJob, syncScheduledJobs, unregisterAppJobs, type Cadence, type JobHandler } from './jobs'
import { assertJobClaimable, declaredJobTitle, jobClaimRefusal } from './app-jobs'
import {
  registerController,
  unregisterController,
  type TableController,
  type Hook,
  type HookEvent,
} from './controllers'

// PLAT-001/002: the app system. An app is a code-defined manifest that can
// declare Tables and doc_events (lifecycle hooks on ANY Table, including
// ones it doesn't own). Installing an app materializes its Tables and wires
// its hooks. Legacy in-process samples still have a destructive test teardown.
// Runtime packages expose disable only: remove-code and delete-data are
// distinct future operations, never aliases for that legacy teardown.
//
// App CODE (manifests + hook functions) lives in the process; the
// `installed_app` table records which apps are installed and what each
// install created (Tables, roles, grants), so state survives restarts.

export interface SchedulerEvent {
  // The job method name (registered in the job registry; must be unique).
  method: string
  handler: JobHandler
  // One of jobs.ts CADENCE_SECONDS. Installing writes a Scheduled Job row
  // with it; an administrator may change the cadence afterwards and the
  // manifest's value is only the default, never re-imposed.
  cadence: Cadence
  description?: string
  // #1330: how the job reads in lists and links; its method in words when absent.
  title?: string
}

// PLAT-004 (#54): a role grant an app declares on a Table. `table` may
// name a Table the app does not own — the same latitude doc_events has.
export interface AppPermission {
  table: string
  role: string
  scope_mode?: 'all' | 'creator'
  operations: Partial<Record<'read' | 'create' | 'update', string[] | ColumnLevel> &
    Record<'delete' | 'submit' | 'cancel' | 'amend', true>>
}

export type { ColumnLevel } from './app-permission-format'

// PLAT-006 (#78): fixture documents an app ships — workflows, email rules,
// server scripts, SLAs, sample rows. Anything saveDoc can save.
export interface AppFixture {
  table: string
  rows: Record<string, unknown>[]
}

// EDS/M3: a Data Source the app needs, plus which of its relations to
// reflect. This is how a source-bound deployment becomes reproducible from
// git: the manifest declares WHAT to connect and reflect, reflection derives
// the column shape from the live source at install time (so a schema change
// upstream is picked up, not frozen into the manifest).
//
// Credentials never appear here — `url_env` names an environment variable,
// exactly as the Data Source Table itself requires (spec BV7!).
export interface AppSource {
  name: string
  engine: 'postgres' | 'duckdb' | 'csv-folder'
  url_env?: string
  root_path?: string
  default_schema?: string
  access?: 'read_only' | 'read_write'
  table_allowlist?: string
  // Relations to reflect once the source is connected. Table names may be
  // schema-qualified; ambiguous bare names are refused by the reflector.
  reflect?: {
    schema?: string
    prefix?: string
    module?: string
    tables: string[]
  }
}

export interface AppManifest {
  name: string
  runtime_package?: boolean
  runtime_manifest?: unknown
  runtime_identity?: { version: string; digest: string; ledger: { id: string; checksum: string }[] }
  // Data Sources this app connects, and the relations it reflects from them.
  // Materialized FIRST — the app's own tables may be bound to them.
  sources?: AppSource[]
  // Table definitions this app owns (same shape accepted by createTable).
  tables?: unknown[]
  // Roles this app needs. An existing role of the same name is adopted, not
  // redefined — roles are shared between apps and users.
  roles?: string[]
  // Permission grants this app declares. An existing grant of the same
  // identity (table, role, tier) is adopted as-is — overwriting a
  // pre-existing grant's flags would be worse than ignoring a redundant
  // declaration.
  permissions?: AppPermission[]
  // Fixture documents (PLAT-006, #78), materialized through the normal
  // saveDoc lifecycle AFTER tables/roles/permissions, in declaration order —
  // declare a Workflow before rows that reference it. A named row that
  // already exists is adopted, not recreated and not recorded (same
  // discipline as roles), so uninstall can never remove a row that predated
  // the app.
  fixtures?: AppFixture[]
  // Lifecycle hooks keyed by target Table then event. The target need not be
  // owned by this app — that is the whole point of doc_events (PLAT-002). The
  // "*" key hooks EVERY Table.
  doc_events?: Record<string, Partial<Record<HookEvent, Hook>>>
  // Recurring jobs this app schedules. Wired as
  // job handlers + a Scheduled Job row while the app is installed.
  scheduler_events?: SchedulerEvent[]
}

// Registry of apps KNOWN to this process (installed or not).
const available = new Map<string, AppManifest>()
// Controllers currently wired for each installed app, for clean removal.
const wired = new Map<string, TableController[]>()

export function registerApp(manifest: AppManifest): void {
  available.set(manifest.name, manifest)
}

export function getAvailableApps(): string[] {
  return [...available.keys()]
}

// A fixture row's identity in the install ledger: enough to delete exactly
// that row on uninstall, nothing more.
interface FixtureRef {
  table: string
  row_id: string
}

function asFixtureRefs(v: unknown): FixtureRef[] {
  const raw = typeof v === 'string' ? (() => { try { return JSON.parse(v) } catch { return [] } })() : v
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (r): r is FixtureRef =>
      r != null && typeof r === 'object' &&
      typeof (r as FixtureRef).table === 'string' && typeof (r as FixtureRef).row_id === 'string',
  )
}

// Wire an app's doc_events into the controller registry, tracking the created
// controllers so uninstall can remove exactly them.
// #700, Codex standard review round 2: the app's jobs whose name it still
// holds. A job row someone else now holds (deleted and re-created in Admin,
// say) is skipped, logged, never wired: its handler must not run on a
// schedule the app does not own. The app's other jobs still load.
async function claimedJobs(manifest: AppManifest): Promise<Set<string>> {
  const claimed = new Set<string>()
  for (const ev of manifest.scheduler_events ?? []) {
    const refusal = manifest.runtime_package ? await jobClaimRefusal(manifest.name, ev.method) : null
    if (refusal) console.warn(`[apps] ${manifest.name}: its job ${ev.method} was not loaded: ${refusal}`)
    else claimed.add(ev.method)
  }
  return claimed
}

function wireHooks(manifest: AppManifest, claimed?: Set<string>): void {
  if (wired.has(manifest.name)) return
  const controllers: TableController[] = []
  for (const [table, hooks] of Object.entries(manifest.doc_events ?? {})) {
    const controller: TableController = { table, hooks }
    registerController(controller)
    controllers.push(controller)
  }
  wired.set(manifest.name, controllers)
  activeApps.add(manifest.name)

  // scheduler_events: register the handlers; the recurring enqueue itself is
  // ensured separately (install + boot) so a dead row gets re-seeded. #700:
  // a runtime app's handlers are registered as that app's, and never over a
  // handler someone else registered (refused when its files loaded).
  for (const ev of manifest.scheduler_events ?? []) {
    if (claimed && !claimed.has(ev.method)) continue
    if (!manifest.runtime_package) registerJob(ev.method, ev.handler)
    else if ([null, manifest.name].includes(jobRegistrant(ev.method))) registerJob(ev.method, ev.handler, manifest.name)
  }
}

function unwireHooks(name: string): void {
  activeApps.delete(name)
  for (const controller of wired.get(name) ?? []) unregisterController(controller)
  wired.delete(name)
  unregisterAppJobs(name)
}

/** #700: make the queue agree with an app's Scheduled Jobs, which run only
 *  while the app does (jobs.ts). */
export async function syncAppJobs(name: string): Promise<void> {
  for (const row of await sql`select method from scheduled_job where owner_app = ${name}`)
    await syncScheduledJobs(String(row.method))
}

// Called under the exclusive lifecycle lock after the schema commit.
export function suspendRuntimeApp(name: string): void { unwireHooks(name) }

// Ensure each scheduler_event has a Scheduled Job row (the manifest's cadence
// is the default for a NEW row only — an edited row is the administrator's)
// and a live queue entry to match.
async function ensureSchedulerJobs(manifest: AppManifest, claimed?: Set<string>): Promise<void> {
  for (const ev of manifest.scheduler_events ?? []) {
    if (claimed && !claimed.has(ev.method)) continue
    cadenceSeconds(ev.cadence) // refuse an unknown cadence before writing anything
    // #700: a runtime app's job is its own row; a name Featherbase or another
    // app already schedules is refused, never adopted.
    if (manifest.runtime_package) await assertJobClaimable(manifest.name, ev.method)
    const [have] = await sql`select 1 from scheduled_job where method = ${ev.method}`
    if (!have)
      await sql`insert into scheduled_job ${sql({
        row_id: ev.method,
        created_by: 'Administrator',
        updated_by: 'Administrator',
        method: ev.method,
        title: ev.title ?? declaredJobTitle({ name: ev.method.replace(/^[a-z0-9_]+\./, '') }),
        cadence: ev.cadence,
        enabled: true,
        description: ev.description ?? `Scheduled by app ${manifest.name}.`,
        owner_app: manifest.runtime_package ? manifest.name : null,
      })}`
    await syncScheduledJobs(ev.method)
  }
}

// Remove an uninstalled app's schedule and its pending recurrence so it stops
// firing; a run already in progress finishes and, finding no row, does not recur.
async function dropSchedulerJobs(manifest: AppManifest): Promise<void> {
  for (const ev of manifest.scheduler_events ?? []) {
    await sql`delete from scheduled_job where method = ${ev.method}`
    await sql`delete from background_job where method = ${ev.method} and job_status = 'queued'`
  }
}

// #700: an app's own Scheduled Jobs, by the owner recorded on each row, so
// they go even when this process no longer holds the app's files.
async function dropAppJobs(name: string): Promise<void> {
  const gone = await sql`delete from scheduled_job where owner_app = ${name} returning method`
  for (const row of gone) await sql`delete from background_job where method = ${String(row.method)} and job_status = 'queued'`
}

// PLAT-004 (#54): materialize the manifest's roles and Permissions. Returns
// only what this install genuinely CREATED — adopted (pre-existing) roles
// and grants are not recorded, so uninstall can never remove something that
// predated the app.
async function provisionAccess(manifest: AppManifest): Promise<{ roles: string[]; perms: string[] }> {
  return provisionGrants(manifest, manifest.permissions ?? [])
}

/** #651: the roles `manifest` declares and the given grants of it, as an
 *  install creates them. An upgrade calls it for the grants on the Tables
 *  that upgrade adds. */
export async function provisionGrants(
  manifest: Pick<AppManifest, 'name' | 'roles' | 'runtime_package'>,
  permissions: AppPermission[],
): Promise<{ roles: string[]; perms: string[] }> {
  const roles: string[] = []
  for (const role of manifest.roles ?? []) {
    const [have] = await sql`select 1 from role where row_id = ${role}`
    if (have) continue
    await saveDoc('Role', { row_id: role })
    roles.push(role)
  }
  const perms: string[] = []
  for (const p of permissions) {
    const [role] = await sql`select 1 from role where row_id = ${p.role}`
    if (!role)
      throw new AppError(
        'ValidationError',
        `Permission on ${p.table} names unknown role ${p.role} — declare it in the manifest's roles`,
      )
    // Existing manual configuration, whatever its scope, is kept as it is: the
    // app must not add a wider grant beside a creator-only one. What this install
    // just created is not existing configuration.
    const [adopted] = await sql`
      select 1 from permission where ref_table = ${p.table} and role = ${p.role} and owner_app is null
        and parent_permission is null and requires_permission is null and row_id <> all(${perms}::text[]) limit 1`
    if (adopted) continue
    for (const [operation, selection] of Object.entries(p.operations)) {
      const scope = p.scope_mode ?? 'all'
      const [have] = await sql`
        select row_id from permission
        where ref_table = ${p.table} and role = ${p.role} and operation = ${operation}
          and parent_permission is null and requires_permission is null
          and (owner_app is null or owner_app = ${manifest.name}) and row_id <> all(${perms}::text[])`
      if (have) continue
      // A level ('*', '@basic') keeps following the Table's Columns and line
      // items; a list names Columns, and `lines.qty` a line item's Column.
      async function provision(table: string, selection: string[] | ColumnLevel | true, parent?: string, parentColumn?: string): Promise<void> {
        const meta = await getMeta(table)
        const columns = Array.isArray(selection) ? meta.columns.filter((column) =>
          selection.some((name) => name === column.column_name || name.startsWith(`${column.column_name}.`))) : []
        // A dotted name goes through a grid; recursion checks the rest of it.
        if (Array.isArray(selection) && selection.some((name) => !columns.some((column) => name.split('.')[0] === column.column_name
          && (!name.includes('.') || column.column_type === 'Sub-table'))))
          throw new AppError('ValidationError', `Permission on ${table} names an unknown Column`)
        const rule = selection === '*' ? 'every' : Array.isArray(selection) ? 'listed' : 'basic'
        const saved = await saveDoc('Permission', {
          ref_table: table, role: p.role, operation, scope_mode: scope, column_rule: rule, parent_permission: parent, parent_column: parentColumn,
          columns: columns.map((column) => ({ target_column: column.row_id })),
        })
        if (manifest.runtime_package)
          await sql`update permission set owner_app = ${manifest.name} where row_id = ${String(saved.row_id)}`
        perms.push(String(saved.row_id))
        for (const column of columns.filter((column) => column.column_type === 'Sub-table')) {
          const children = (selection as string[])
            .filter((name) => name.startsWith(`${column.column_name}.`)).map((name) => name.slice(column.column_name.length + 1))
          if (children.length) await provision(column.row_table!, children, String(saved.row_id), column.row_id)
        }
      }
      await provision(p.table, selection)
    }
  }
  return { roles, perms }
}

// Remove the grants an install created, then any of its roles that nothing
// references any more — a role survives while any Permission still links to
// it or any user still holds it (shared roles outlive one app's uninstall).
async function teardownAccess(roles: string[], perms: string[]): Promise<void> {
  for (const name of perms) await sql`delete from permission where row_id = ${name}`
  for (const role of roles) {
    const [inPerm] = await sql`select 1 from permission where role = ${role} limit 1`
    if (inPerm) continue
    const [held] = await sql`select 1 from has_role where role = ${role} limit 1`
    if (held) continue
    await sql`delete from role where row_id = ${role}`
  }
}

// PLAT-006 (#78): materialize the manifest's fixture documents through the
// NORMAL saveDoc lifecycle — validation, automation triggers, id patterns and
// sub-tables all run, exactly as if an admin had saved each row. Declaration
// order is the dependency order (a Workflow before rows that reference it).
// Returns only the rows this install genuinely CREATED: a declared row whose
// name already exists is adopted as-is, not overwritten and not recorded, so
// uninstall can never remove (or an install redefine) a row that predated
// the app — the same discipline provisionAccess applies to roles and grants.
async function provisionFixtures(manifest: AppManifest): Promise<FixtureRef[]> {
  const created: FixtureRef[] = []
  for (const fixture of manifest.fixtures ?? []) {
    for (const row of fixture.rows) {
      const name = row.row_id == null ? '' : String(row.row_id).trim()
      if (name) {
        const [have] = await sql`
          select 1 from ${sql(await tableRelation(fixture.table))}
          where ${sql(physicalRowKey(fixture.table))} = ${name}`
        if (have) continue
      }
      const saved = await saveDoc(fixture.table, { ...row }, 'Administrator', 'insert')
      created.push({ table: fixture.table, row_id: String(saved.row_id) })
    }
  }
  return created
}

// #465: a fixture never sets a Settings Table. A Settings Table is one object,
// so a fixture on it could only overwrite it on every install, never adopt it;
// and the System Settings are instance settings, kept in the instance's
// settings file (instance-settings.ts). Checked before anything is created.
async function isSettingsTable(table: string, manifest?: AppManifest): Promise<boolean> {
  const declared = (manifest?.tables ?? []).find((def) => (def as { name?: unknown })?.name === table) as { kind?: unknown } | undefined
  if (declared) return declared.kind === 'settings'
  try {
    return (await getMeta(table)).kind === 'settings'
  } catch {
    return false // an unknown Table fails at the fixture's own save
  }
}

async function assertNoSettingsFixtures(manifest: AppManifest): Promise<void> {
  for (const fixture of manifest.fixtures ?? [])
    if (await isSettingsTable(fixture.table, manifest))
      throw new AppError(
        'ValidationError',
        `App ${manifest.name}: a fixture cannot set ${fixture.table}. A Settings Table holds instance settings, which live in the ` +
          `instance settings file and are applied with cli settings:apply or POST /api/instance-settings/apply (docs/DEPLOY.md, "Instance settings")`,
        { fixtures: fixture.table },
      )
}

// Remove the fixture rows an install created, newest-first (reverse of
// declaration order, so dependents go before what they reference) and BEFORE
// the app's tables drop — a fixture may live on an app-owned table. Runs the
// real delete lifecycle (on_trash hooks, child-row cleanup). A row the user
// already deleted is skipped quietly — the goal state is "gone" either way.
async function teardownFixtures(fixtures: FixtureRef[]): Promise<void> {
  for (const ref of [...fixtures].reverse()) {
    // An install before #465 may have recorded a System Settings fixture. A
    // Settings Table has no rows to remove, and its values are the instance's,
    // so uninstall leaves them as they are.
    if (await isSettingsTable(ref.table)) continue
    try {
      await deleteDoc(ref.table, ref.row_id)
    } catch (err) {
      if (err instanceof AppError && err.type === 'NotFoundError') continue
      throw err
    }
  }
}

/** Whether an app of this name is installed, from the database record every
 *  process shares — enabled or not, pending activation or not, loaded by this
 *  process or not. One primary-key lookup, uncached, so it is never stale.
 *  Installing asks it, and so does an app address's routing (#671); serving
 *  the app is a separate question (activeApps). */
export async function isInstalled(name: string): Promise<boolean> {
  const [row] = await sql`select 1 from installed_app where name = ${name}`
  return Boolean(row)
}

/** The names of every installed app, by the same record. */
export async function installedAppNames(): Promise<string[]> {
  return (await sql`select name from installed_app order by name`).map((row) => String(row.name))
}

export async function listInstalledApps() {
  const rows = await sql`select * from installed_app order by installed_at asc`
  // #912: an install or enable made by another process shows as running (or
  // says plainly why not), never as a silent refusal.
  const notRunning = new Map<string, string>()
  for (const r of rows) {
    const name = r.name as string
    if (r.enabled === false || r.activation_pending || !available.get(name)) continue
    if (!(await activateInstalledApp(name))) notRunning.set(name, await whyAppNotRunning(name))
  }
  return rows.map((r) => ({
    name: r.name as string,
    tables: asNameList(r.tables),
    installed_at: r.installed_at as Date,
    enabled: r.enabled !== false,
    version: r.package_version as string | null,
    activationPending: r.activation_pending === true,
    recovery: r.runtime_package && !r.package_version
      ? 'Unversioned legacy installation: recover its reviewed package version and complete declaration; do not guess or reset data'
      : r.activation_pending ? 'Activate the committed version after restoring its exact artifact'
        : r.runtime_package && !available.get(r.name as string)?.runtime_package
          ? 'Restore the exact installed artifact in configured application paths and restart; do not downgrade or reset data'
          : notRunning.get(r.name as string) ?? null,
    available: !r.runtime_package || available.get(r.name as string)?.runtime_package === true,
    active: activeApps.has(r.name as string) && r.enabled !== false,
    ownPages: declaresOwnPages(r),
  }))
}

type InstallResult = {
  name: string
  tables: string[]
  roles: string[]
  perms: string[]
  fixtures: FixtureRef[]
  // Data Sources this install CREATED (adopted ones are not listed).
  sources: string[]
  // #1524: the Tables it took over from the instance, with their differences.
  adopted: Adoption[]
}

// Shared install path: create the app's Tables (each goes through the
// normal engine → table), then its roles and grants — in that order, since a
// Permission links to a Role and may target a Table the app just created —
// then its fixture documents, which may depend on all of the above.
// `stored` is the declarative manifest to persist, or null for a code app.
// Create the app's Data Sources and reflect what it declares. Runs BEFORE
// the app's own tables so a manifest table may be bound to a source it
// brings. An existing source of the same name is ADOPTED, not redefined and
// not recorded — the same discipline roles follow, so uninstall can never
// remove a source that predated the app.
async function provisionSources(
  manifest: AppManifest,
): Promise<{ sources: string[]; tables: string[] }> {
  const sources: string[] = []
  const tables: string[] = []
  for (const src of manifest.sources ?? []) {
    const [existing] = await sql`select 1 from data_source where row_id = ${src.name}`
    if (!existing) {
      await saveDoc('Data Source', {
        row_id: src.name,
        engine: src.engine,
        url_env: src.url_env ?? null,
        root_path: src.root_path ?? null,
        default_schema: src.default_schema ?? null,
        access: src.access ?? 'read_only',
        table_allowlist: src.table_allowlist ?? null,
      })
      sources.push(src.name)
    }
    if (!src.reflect?.tables?.length) continue
    // Reflection needs the source to answer — an unreachable source fails
    // the install loudly rather than leaving a half-configured app.
    const result = await reflectTables(src.name, {
      schema: src.reflect.schema,
      tables: src.reflect.tables,
      module: src.reflect.module,
      prefix: src.reflect.prefix,
    })
    for (const c of result.created) tables.push(c.name)
    // "Already reflected" is adoption, not failure; anything else is a
    // manifest that does not match the source and must not install silently.
    const bad = result.skipped.filter((s) => !/Already reflected/.test(s.reason))
    if (bad.length)
      throw new AppError(
        'ValidationError',
        `App ${manifest.name}: cannot reflect from ${src.name} — ` +
          bad.map((s) => `${s.table} (${s.reason})`).join('; '),
      )
  }
  return { sources, tables }
}

async function materialize(manifest: AppManifest, stored: unknown): Promise<InstallResult> {
  // Every caller answers a duplicate first, under the exclusive provisioning
  // operation, and installed_app's primary key refuses a second row anyway.
  await assertNoSettingsFixtures(manifest)
  const provisioned = await provisionSources(manifest)
  const runtimeManifest = manifest.runtime_manifest as { client?: unknown; records?: Record<string, unknown> } | undefined
  const ownsClientRoot = manifest.runtime_package && typeof runtimeManifest?.client === 'string'
  // Reflected Tables are the app's tables for teardown purposes.
  const created: string[] = [...provisioned.tables]
  const adopted: Adoption[] = []
  const alongside = (manifest.tables ?? []).flatMap((t) => {
    const name = (t as { name?: unknown } | null)?.name
    return typeof name === 'string' ? [name] : []
  })
  // #1524: Tables it takes over come after the ones it creates, so a column it
  // adds to one may link to a Table new with the app.
  for (const def of await existingLast(manifest.tables ?? [])) {
    // `system` marks tables created by the migration chain and is rejected on
    // POST /api/table_def — an app manifest gets the same refusal, not a
    // silent bypass.
    if ((def as { system?: unknown })?.system === true)
      throw new AppError(
        'ValidationError',
        `App table declares system: true — the system flag belongs to the migration chain, app tables are user-space`,
      )
    // An app's tables may link to each other in any order (#511).
    // #1524: a packaged app takes over a plainly named Table that belongs to
    // no app; a JSON-manifest app still only creates.
    const [meta, adoption] = manifest.runtime_package
      ? await declareAppTable(def as Parameters<typeof declareAppTable>[0], manifest.name, { alongside })
      : [await createTable(def, manifest.name, { alongside }), null]
    created.push(meta.name)
    if (adoption) {
      adopted.push(adoption)
      await logActivity('Administrator', adoptionLine(manifest.name, manifest.runtime_identity?.version ?? '', adoption))
    }
    // A runtime application with its own client owns normal navigation. Apps
    // without one retain the generated Table home page as their usable UI.
    // #1340: a Table such an app hands to Featherbase's own pages (its `records`) is listed on its module's home too.
    if (meta.kind !== 'sub_table' && (!ownsClientRoot || Object.hasOwn(runtimeManifest?.records ?? {}, meta.name)))
      await ensureHomePageForTable(meta.name, meta.module)
  }
  // #1418: its read-only copies come with its Tables, before its grants, so a
  // grant may name one; each is empty until someone loads it.
  if (manifest.runtime_package) {
    const { selectedDatasets } = await import('./runtime-packages')
    await (await import('./read-only-copy')).syncAppCopies(manifest.name, selectedDatasets(manifest.name))
  }
  const access = await provisionAccess(manifest)
  // Wire its doc_events, scheduler jobs, and method overrides BEFORE the
  // fixtures materialize, so fixture saves run under the app's own hooks the
  // same way any later save would. (A declarative manifest has none of these
  // — the loop bodies simply never run.) #700: its job names are claimed
  // first, so a refused one registers nothing.
  if (manifest.runtime_package)
    for (const ev of manifest.scheduler_events!) await assertJobClaimable(manifest.name, ev.method)
  wireHooks(manifest)
  let fixtures: FixtureRef[]
  try {
    fixtures = await provisionFixtures(manifest)
  } catch (err) {
    // A fixture that fails validation aborts the install; unwire the hooks so
    // a half-installed app leaves no live code behind. The caller's
    // transaction (installAtomically) takes back the tables and roles.
    unwireHooks(manifest.name)
    throw err
  }
  // Cast the JSON text to jsonb explicitly — passing a JS string to a jsonb
  // column would otherwise double-encode it as a JSON string.
  await sql`
    insert into installed_app (name, tables, roles, perms, fixtures, sources, manifest)
    values (${manifest.name}, ${sql.json(created)}, ${sql.json(access.roles)},
            ${sql.json(access.perms)}, ${sql.json(fixtures as never)},
            ${sql.json(provisioned.sources)},
            ${stored == null ? null : sql.json(stored as never)})`
  // After the ledger row: a runtime app's job runs only while its app is
  // installed and enabled, so its first run is queued once the app is.
  await ensureSchedulerJobs(manifest)
  return {
    name: manifest.name,
    tables: created,
    roles: access.roles,
    perms: access.perms,
    fixtures,
    sources: provisioned.sources,
    adopted,
  }
}

// An install is all or nothing: a table that fails late (a link to a table
// the app doesn't declare, #511) must not leave the app's earlier tables
// behind with no ledger row to uninstall them by. A rollback also undoes the
// hooks this attempt wired (never a live install's) and the cached metadata.
async function installAtomically<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const wiredBefore = wired.has(name)
  try {
    // #1505: what its saves set off (a declared row's email rule, webhook or hook) waits for the commit.
    return await afterCommitOf(() => withTransaction(fn))
  } catch (error) {
    if (!wiredBefore) unwireHooks(name)
    invalidateMeta()
    throw error
  }
}

export async function installApp(name: string): Promise<InstallResult> {
  const manifest = available.get(name)
  if (!manifest) throw new AppError('ValidationError', `Unknown app: ${name}`, { name: 'Not registered' })
  return provisionApp(name, async () => {
    // A duplicate is answered before any transaction starts, so the live
    // install's wiring is never in reach of a rollback.
    if (await isInstalled(name)) throw new AppError('ConflictError', `App ${name} is already installed`)
    if (!manifest.runtime_package) return installAtomically(name, () => materialize(manifest, null))
    // A selected runtime package's manifest comes from runtime-packages.ts,
    // which always gives it its jobs, identity and runtime manifest.
    await (await import('./runtime-packages')).verifySelectedRuntimePackage(name)
    return installAtomically(name, async () => {
      const result = await materialize(manifest, manifest.runtime_manifest)
      await sql`update installed_app set runtime_package = true where name = ${name}`
      const { version, digest, ledger } = manifest.runtime_identity!
      await sql`update installed_app set package_version = ${version}, artifact_digest = ${digest},
        migration_ledger = ${sql.json(ledger)} where name = ${name}`
      // #620 (D4): the app's role suggestions, written once, here.
      const { roleDefaults } = manifest.runtime_manifest as { roleDefaults?: Record<string, string[]> }
      await (await import('./app-role-bindings')).seedRoleBindings(name, roleDefaults, 'Administrator')
      // #1453: the roles the org chart gives, turned on at install (ships on)
      const { orgChartRoles } = manifest.runtime_manifest as { orgChartRoles?: string[] }
      if (orgChartRoles?.length) await (await import('./org-chart-roles')).seedOrgChartRules(name, orgChartRoles, 'Administrator')
      // #629: the app's glossary terms, under the app.
      const glossaryModule = await import('./glossary')
      const { glossary } = manifest.runtime_manifest as { glossary?: Parameters<typeof glossaryModule.syncAppGlossary>[1] }
      await glossaryModule.syncAppGlossary(name, glossary, 'Administrator')
      // #1505: the rows its code relies on, declared on its own Tables.
      const { tables } = manifest.runtime_manifest as { tables: import('./runtime-migrations').DeclaredTable[] }
      await (await import('./app-reference-rows')).syncDeclaredRows(name, version, tables)
      return result
    })
  })
}

// PLAT-005 (#55): install an app from a JSON manifest with no code in this
// process. Only data can survive JSON — Tables, roles, permissions.
const CODE_ONLY_KEYS = ['doc_events', 'scheduler_events'] as const

const columnSelection = z.union([z.literal('*'), z.literal('@basic'), z.array(z.string().min(1))])
export const appPermissionSchema = z.preprocess(readLegacyPermission, z
  .object({
    table: z.string().min(1),
    role: z.string().min(1),
    scope_mode: z.enum(['all', 'creator']).optional(),
    operations: z.object({
      read: columnSelection.optional(),
      create: columnSelection.optional(),
      update: columnSelection.optional(),
      delete: z.literal(true).optional(), submit: z.literal(true).optional(),
      cancel: z.literal(true).optional(), amend: z.literal(true).optional(),
    }).strict().refine((operations) => Object.keys(operations).length > 0, 'A permission needs an operation'),
  })
  .strict())

// Fixtures are pure data — they survive JSON, so a declarative manifest may
// carry them (PLAT-006, #78).
const appFixtureSchema = z
  .object({
    table: z.string().min(1),
    rows: z.array(z.record(z.string(), z.unknown())),
  })
  .strict()

const appSourceSchema = z
  .object({
    name: z.string().min(1),
    engine: z.enum(['postgres', 'duckdb', 'csv-folder']),
    // A manifest names an ENV VAR, never a connection string (BV7!).
    url_env: z.string().min(1).optional(),
    root_path: z.string().min(1).optional(),
    default_schema: z.string().optional(),
    access: z.enum(['read_only', 'read_write']).optional(),
    table_allowlist: z.string().optional(),
    reflect: z
      .object({
        schema: z.string().optional(),
        prefix: z.string().optional(),
        module: z.string().optional(),
        tables: z.array(z.string().min(1)).min(1),
      })
      .strict()
      .optional(),
  })
  .strict()

const declarativeManifestSchema = z
  .object({
    name: z.string().min(1),
    sources: z.array(appSourceSchema).optional(),
    tables: z.array(z.unknown()).optional(),
    roles: z.array(z.string().min(1)).optional(),
    permissions: z.array(appPermissionSchema).optional(),
    fixtures: z.array(appFixtureSchema).optional(),
  })
  .strict()

export async function installAppFromManifest(input: unknown): Promise<InstallResult> {
  // Functions cannot survive JSON. Silently installing an app with its
  // behaviour missing would be the worst outcome, so name the key and point
  // at the code path instead of letting .strict() swallow it generically.
  if (input && typeof input === 'object') {
    for (const key of CODE_ONLY_KEYS) {
      if (key in (input as Record<string, unknown>))
        throw new AppError(
          'ValidationError',
          `A declarative manifest cannot carry ${key} — hooks are code and do not survive JSON. ` +
            `Ship the app's code and register it with registerApp() instead`,
        )
    }
  }
  const parsed = declarativeManifestSchema.safeParse(input)
  if (!parsed.success) {
    const fields: Record<string, string> = {}
    for (const issue of parsed.error.issues) fields[issue.path.join('.') || 'manifest'] = issue.message
    throw new AppError('ValidationError', 'Invalid app manifest', fields)
  }
  // A name owned by a code-registered app must be installed by name, so the
  // declarative row can never shadow (or later tear down) the code app.
  if (available.has(parsed.data.name))
    throw new AppError(
      'ConflictError',
      `App ${parsed.data.name} is registered in code — install it with { name } instead`,
    )
  const manifest = parsed.data as AppManifest
  return provisionApp(manifest.name, async () => {
    if (await isInstalled(manifest.name)) throw new AppError('ConflictError', `App ${manifest.name} is already installed`)
    return installAtomically(manifest.name, () => materialize(manifest, parsed.data))
  })
}

export function uninstallApp(name: string): Promise<{ name: string; removed: string[] }> {
  return provisionApp(name, () => uninstallAppImpl(name))
}

async function uninstallAppImpl(name: string): Promise<{ name: string; removed: string[] }> {
  const [row] = await sql`
    select tables, roles, perms, fixtures, sources from installed_app where name = ${name}`
  if (!row) throw new AppError('ValidationError', `App ${name} is not installed`)
  const tables = asNameList(row.tables)

  // #1021: a view stands on its base. Refused here, before anything goes,
  // since the steps below are not one transaction.
  for (const t of tables) {
    const [view] = await viewsOf(t)
    if (view) throw new AppError('ValidationError', `Cannot uninstall ${name}: the view ${view.name} is based on ${t}. Delete that view first.`)
  }

  // Unwire hooks first so no lifecycle event fires against a half-dropped table.
  unwireHooks(name)
  const manifest = available.get(name)
  // #700, Codex standard review round 3: a runtime app removes only the
  // schedules it owns; a row of the same name someone else holds stays, with
  // its queued runs. Code apps keep their by-name removal.
  if (manifest && !manifest.runtime_package) await dropSchedulerJobs(manifest)
  await dropAppJobs(name)

  // Fixture rows go first — reverse declaration order, and before the app's
  // tables drop, since a fixture may live on (or reference) an app table.
  await teardownFixtures(asFixtureRefs(row.fixtures))

  for (const t of tables) {
    const tbl = quoteRelation(await tableRelation(t))
    await sql`delete from column_def where parent = ${t}`
    await sql`delete from table_def where name = ${t}`
    await sql.unsafe(`drop table if exists ${tbl} cascade`)
    invalidateMeta(t)
  }
  // Access teardown works from the install ledger, so it removes exactly what
  // this install created — adopted roles/grants were never recorded.
  await teardownAccess(asNameList(row.roles), asNameList(row.perms))
  // Data Sources go LAST: the Data Source controller refuses to delete one
  // that still has bound Tables, and this app's bound Tables were dropped
  // just above. Adopted sources were never recorded, so they survive.
  for (const src of asNameList(row.sources)) {
    await deleteDoc('Data Source', src).catch(() => {})
    invalidateSources(src)
  }
  // #620: its role bindings go in the same transaction as its ledger row.
  await withTransaction(async () => {
    await (await import('./app-role-bindings')).removeRoleBindings(name, 'Administrator')
    await sql`delete from installed_app where name = ${name}`
  })
  return { name, removed: tables }
}

// PLAT-001: on boot, re-wire the doc_events of already-installed apps (their
// Tables already exist in the DB). Declarative apps have no code and nothing
// to wire; unknown installed apps (code removed) are skipped the same way —
// their tables simply remain until re-registered or uninstalled.
export async function loadInstalledApps(): Promise<void> {
  const rows = await sql`select * from installed_app`
  for (const r of rows) {
    const manifest = available.get(r.name as string)
    if (r.enabled === false || r.activation_pending || (r.runtime_package && (!manifest?.runtime_package ||
      manifest.runtime_identity?.version !== r.package_version ||
      (r.artifact_digest && manifest.runtime_identity?.digest !== r.artifact_digest)))) {
      unwireHooks(r.name as string)
      continue
    }
    if (manifest && !wired.has(manifest.name)) {
      // #700: ownership is checked before any handler is registered; a job
      // row someone else now holds is skipped, and boot carries on.
      const claimed = await claimedJobs(manifest)
      wireHooks(manifest, claimed)
      await ensureSchedulerJobs(manifest, claimed)
    }
  }
}

/** #912: an app the database says is installed and enabled, but which this
 *  process has not wired, because another process (the CLI, another server)
 *  installed or enabled it while this one ran. Wire it now, exactly as boot
 *  would, when this server holds its exact package; answer whether it runs. */
export async function activateInstalledApp(name: string): Promise<boolean> {
  if (activeApps.has(name)) return true
  const [r] = await sql`select * from installed_app where name = ${name}`
  const manifest = available.get(name)
  if (!r || !manifest || r.enabled === false || r.activation_pending) return false
  if (r.runtime_package && (await import('./runtime-packages')).installedPackageDifference(r) !== null) return false
  const claimed = await claimedJobs(manifest)
  wireHooks(manifest, claimed)
  await ensureSchedulerJobs(manifest, claimed)
  return activeApps.has(name)
}

/** #912: the plain reason an installed, enabled app is not running here. */
export async function whyAppNotRunning(name: string): Promise<string> {
  const [r] = await sql`select * from installed_app where name = ${name}`
  return (await import('./runtime-packages')).notRunningReason(r ?? { name })
}

export function setAppEnabled(name: string, enabled: boolean) {
  return appOperation(async () => {
    const [row] = await sql`select runtime_package, activation_pending from installed_app where name = ${name}`
    if (!row?.runtime_package)
      throw new AppError('ValidationError', 'Enable/disable requires an installed runtime package')
    if (enabled && row.activation_pending)
      throw new AppError('ConflictError', 'Activate the committed upgrade before enabling the application')
    const manifest = available.get(name)
    if (enabled && !manifest?.runtime_package)
      throw new AppError('ValidationError', `Compatible package code for ${name} is unavailable`)
    if (enabled) await (await import('./runtime-packages')).verifySelectedRuntimePackage(name)
    await sql`update installed_app set enabled = ${enabled} where name = ${name}`
    // #700: enabling re-creates any of its job rows that are missing and
    // queues them again; disabling withdraws their queue entries. The rows'
    // own on/off switch stays the administrator's (or the settings file's).
    if (enabled) {
      const claimed = await claimedJobs(manifest!)
      wireHooks(manifest!, claimed)
      await ensureSchedulerJobs(manifest!, claimed)
    } else unwireHooks(name)
    await syncAppJobs(name)
    return { name, enabled }
  }, true)
}

export function forgetRuntimePackages(): void {
  for (const [name, manifest] of available) {
    if (!manifest.runtime_package) continue
    unwireHooks(name)
    available.delete(name)
  }
}
