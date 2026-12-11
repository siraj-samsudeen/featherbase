// Instance health (#465, design D8; spec instance-health). Each check is a
// small function returning { ok, severity, message, fix }. The same list is
// printed by the release step, served to the health page and the banner, and
// run every 15 minutes by the `check_instance_health` scheduled job.
// health_check_event keeps only changes of state, so a check that stays the
// same writes nothing and the timeline costs almost nothing to keep.
import { fmtInstantIST } from 'shared'
import { sql, withTransaction } from './db'
import { serviceAccountName } from './service-account-name'
import { config } from './config'
import { verifyPassword } from './auth'
import { cadenceSeconds } from './jobs'
import { checkVariables, DEV_ENVIRONMENTS, readVariable } from './env'
import { lastApply } from './managed-settings'
import { systemManagerEmails } from './system-notice'
import { appSetupState } from './app-settings'
import { STANDARD_COLUMNS } from './table-engine'
import { appTableDrift, describeDrift, isPlainName } from './table-adoption'
import { unreadableLinkedTables } from './linked-readers'

export const HEALTH_CHECK_JOB = 'check_instance_health'

export type HealthSeverity = 'error' | 'warning'

export interface HealthCheck {
  /** Stable identity: the history is keyed on it. */
  key: string
  /** What is checked, in sentence case. */
  title: string
  ok: boolean
  /** Shared UI/CLI classification; history still records the underlying result. */
  state?: 'ready' | 'optional' | 'setup-needed' | 'fault'
  /** How bad it is while failing (the banner takes the worst). */
  severity: HealthSeverity
  /** What is true now. */
  message: string
  /** Why the check exists. */
  why: string
  /** How to make it pass; null while it passes. */
  fix: string | null
  /** An app-setup check: what the app lacks, so the app's own page can say so
   *  to whoever can manage it. Names only, never a value. */
  missing?: string[]
}

interface HealthCheckOptions {
  /** The environment to judge against (default: this process's). */
  environment?: string
  /** The time to judge a job's last run against (default: now). */
  now?: Date
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

// ---------------------------------------------------------------- the checks

/** A developer's machine sends no notices and has no warehouse or deployment
 *  variables, so what it lacks is not a problem to raise. Only `development`:
 *  a test run and every hosted environment judge these as they always did. */
const LOCAL = 'development'

async function systemManagerEmail(environment: string): Promise<HealthCheck> {
  const emails = await systemManagerEmails()
  const base = {
    key: 'system-manager-email',
    title: 'A System Manager with an email address',
    severity: 'error' as const,
    why: 'System notices (the leaver-check summary, waiting-for-access alerts) go to System Managers by email. With no address they reach nobody.',
  }
  if (emails.length)
    return {
      ...base,
      ok: true,
      message: `${emails.length} ${plural(emails.length, 'System Manager has an email address', 'System Managers have email addresses')} and ${plural(emails.length, 'receives', 'receive')} system notices.`,
      fix: null,
    }
  if (environment === LOCAL)
    return { ...base, ok: true, message: `No System Manager has an email address. That is expected on a ${LOCAL} server, which nobody relies on for notices.`, fix: null }
  return {
    ...base,
    ok: false,
    message: 'No System Manager has an email address, so system notices reach nobody.',
    fix: 'Give a System Manager an email address on their Person page, or give the System Manager role to a person who has one.',
  }
}

async function recommendedVariables(environment: string): Promise<HealthCheck> {
  const { settingsRequirements } = await import('./release-preflight')
  const report = checkVariables({ environment, ...(await settingsRequirements()) })
  // A refusal here is a variable the stored settings made required after the
  // server started (Google sign-in turned on in Admin without its secret):
  // the release would refuse it, so it is an error, not a warning (Codex review).
  // Only those the settings added: the server cannot be running without the
  // ones every server needs.
  const always = new Set(checkVariables({ environment }).refusals)
  const refused = report.refusals.filter((r) => !always.has(r))
  const missing = [...refused, ...report.warnings.map((w) => w.replace(/^WARNING:\s*/, ''))]
  const base = {
    key: 'recommended-variables',
    title: 'Recommended deployment variables',
    severity: (refused.length ? 'error' : 'warning') as HealthSeverity,
    why: 'A missing recommended variable does not stop the server, but the part that needs it falls back to a default that may not suit a hosted instance.',
  }
  if (!missing.length) return { ...base, ok: true, message: 'Every recommended variable is set.', fix: null }
  return {
    ...base,
    ok: false,
    message: missing.join(' '),
    fix: 'Set the variable on the host (on Railway, the service\'s Variables), then redeploy. docs/DEPLOY.md, "Configuration", lists each one.',
  }
}

async function principalName(id: string): Promise<string> {
  const [row] = await sql`
    select (select nullif(trim(full_name), '') from person where row_id = ${id}) as name`
  // #1224: a service account reads one way everywhere (serviceAccountName).
  const [account] = row.name ? [] : await sql`select label, display_name from service_account where row_id = ${id}`
  if (account) return serviceAccountName(account)
  return (row?.name as string | null) ?? 'an unnamed principal'
}

const APPLY_FIX =
  'Apply the instance\'s settings file: run the apply workflow in the instance repository, or run `cli settings:apply --file instance-settings.json --environment <name>` on this server. docs/DEPLOY.md, "Instance settings".'

async function settingsApplied(): Promise<HealthCheck> {
  const apply = await lastApply()
  const base = {
    key: 'settings-applied',
    title: 'Settings file applied',
    severity: 'error' as const,
    why: 'The settings file in the instance repository decides this instance\'s settings. Until it is applied, they are whatever was set by hand, and none of them is locked.',
  }
  if (!apply && !readVariable('FEATHERBASE_INSTANCE')?.trim()) return {
    ...base,
    ok: true,
    state: 'optional',
    message: 'Settings are managed in Featherbase. A managed settings file is optional.',
    fix: null,
  }
  if (!apply) return { ...base, ok: false, message: 'The settings were never applied.', fix: APPLY_FIX }
  const parts = [
    `Last applied ${fmtInstantIST(new Date(apply.applied_at))} by ${await principalName(apply.applied_by)}`,
    apply.environment ? `for ${apply.environment}` : null,
    apply.revision ? `from revision ${apply.revision}` : null,
  ].filter(Boolean)
  return { ...base, ok: true, message: `${parts.join(' ')}.`, fix: null }
}

async function settingsMatchFile(): Promise<HealthCheck> {
  const base = {
    key: 'settings-match-file',
    title: 'Settings match the file',
    severity: 'warning' as const,
    why: 'The file is the record of this instance\'s settings. A value changed outside it is lost at the next apply, and missing from the file\'s history.',
  }
  if (!(await lastApply())) return { ...base, ok: true, message: 'Nothing to compare until the settings file is applied.', fix: null }
  const { settingsDrift } = await import('./instance-settings')
  const drift = await settingsDrift()
  if (drift === null)
    return {
      ...base,
      ok: false,
      message: 'The last apply did not record the values it set, so a change since then cannot be detected.',
      fix: 'Apply the file again; from then on every change is compared.',
    }
  if (!drift.length) return { ...base, ok: true, message: 'Every setting the file manages has the value it set.', fix: null }
  const names = drift.map((d) => (d.row_id === d.table ? `${d.table} ${d.field}` : `${d.table} ${d.row_id} ${d.field}`))
  return {
    ...base,
    ok: false,
    message: `${drift.length} ${plural(drift.length, 'setting differs', 'settings differ')} from the file: ${names.join(', ')}.`,
    fix: `These were changed outside the file (\`cli settings:set\` is the break-glass way). Put the same values in the settings file and apply it, or apply the file again to put its values back.${
      drift.some((d) => d.from_variable) ? ' A value the file reads from a variable never goes in the file: change the variable, then apply.' : ''}`,
  }
}

/** #1524: per app with plainly named Tables, where they differ from what it
 *  declares: shown, never applied, since they are the instance's. */
async function appTablesMatch(): Promise<HealthCheck[]> {
  const rows = await sql`select name, manifest from installed_app where runtime_package order by name`
  const checks: HealthCheck[] = []
  for (const row of rows) {
    const tables = ((row.manifest as { tables?: { name: string }[] } | null)?.tables ?? []).filter((t) => isPlainName(t.name))
    if (!tables.length) continue
    const app = String(row.name)
    const base = {
      key: `app-tables-match:${app}`,
      title: `Tables match the app: ${app}`,
      severity: 'warning' as const,
      why: `${app} took over Tables this instance already had. What the instance gave them stays, so here is where they differ from the app.`,
    }
    const drift = await appTableDrift(app, tables as Parameters<typeof appTableDrift>[1])
    checks.push(drift.length
      ? { ...base, ok: false, message: drift.map(describeDrift).join(' '),
        fix: `Nothing is wrong: the instance's columns and values stay as they are. To make them the app's, declare them in ${app}'s next version; to take the app's, change the Table here.` }
      : { ...base, ok: true, message: `Every Table ${app} took over matches what it declares.`, fix: null })
  }
  return checks
}

/** #1566: every Table an app links can be read by it. A Table taken over,
 *  reshaped or removed since it was linked would otherwise fail the app's
 *  reads, or leave out what it reads only when available. */
async function linkedTablesReadable(): Promise<HealthCheck[]> {
  return (await unreadableLinkedTables()).map(({ app, problems }) => {
    const base = {
      key: `linked-tables-readable:${app}`,
      title: `Linked Tables can be read: ${app}`,
      severity: 'warning' as const,
      why: `${app} reads the Tables its linked Tables setting lists. One it cannot read fails its reads, or is left out of what it shows.`,
    }
    return problems.length
      ? { ...base, ok: false, message: `${problems.join('; ')}.`,
        fix: `Give the Table back what ${app} reads, or take it out of ${app}'s linked Tables setting.` }
      : { ...base, ok: true, message: `${app} can read every Table it links.`, fix: null }
  })
}

/** A job that has not run for twice its cadence, plus ten minutes for a
 *  restart, has stopped. */
const overdueAfterMs = (cadence: string) => (2 * cadenceSeconds(cadence) + 600) * 1000

async function scheduledJobs(now: Date): Promise<HealthCheck[]> {
  const rows = await sql`
    select j.method, j.title, j.cadence, j.enabled, j.last_run_at, j.last_outcome, j.last_result, j.updated_at,
      (select e.error from job_execution e where e.method = j.method and e.outcome = 'error'
        order by e.started_at desc nulls last, e.created_at desc limit 1) as last_error
    from scheduled_job j order by j.method`
  return rows.map((r) => {
    const method = String(r.method)
    const base = {
      key: `scheduled-job:${method}`,
      // #1330: the job by its title; its code only when it has none.
      title: `Scheduled Job: ${r.title || method}`,
      severity: 'error' as const,
      why: 'A scheduled job does its work only when it runs. A failed or stopped run means that work is not being done.',
    }
    if (!r.enabled) return { ...base, ok: true, message: 'Switched off.', fix: null }
    let limit: number
    try {
      limit = overdueAfterMs(String(r.cadence))
    } catch {
      return { ...base, ok: false, message: `Its cadence "${String(r.cadence)}" is not one the worker knows, so it never runs.`, fix: 'Open the job in Admin and choose one of the listed cadences.' }
    }
    const lastRun = r.last_run_at ? new Date(r.last_run_at as string) : null
    const since = lastRun ?? new Date(r.updated_at as string)
    if (now.getTime() - since.getTime() > limit)
      return {
        ...base,
        ok: false,
        message: lastRun
          ? `It runs ${String(r.cadence)} but has not run since ${fmtInstantIST(lastRun)}.`
          : `It runs ${String(r.cadence)} but has not run since it was switched on (${fmtInstantIST(since)}).`,
        fix: 'The background worker may have stopped. Check that the server is running and look at Jobs in Admin; the check passes after the next successful run.',
      }
    if (r.last_outcome === 'error') {
      const error = typeof r.last_error === 'string' && r.last_error.trim() ? `: ${r.last_error.trim().slice(0, 200)}` : '.'
      return {
        ...base,
        ok: false,
        message: `The last run failed${error}`,
        fix: 'Open Jobs in Admin to see the error, fix its cause, then run the job again. The check passes after a run succeeds.',
      }
    }
    // #464: a run that refused to act is treated like a failure.
    if (r.last_outcome === 'refused') {
      const reason = typeof r.last_result === 'string' && r.last_result.trim() ? `: ${r.last_result.trim().slice(0, 200)}` : '.'
      return {
        ...base,
        ok: false,
        message: `The last run refused to act${reason}`,
        fix: 'Open Jobs in Admin to see why, fix its cause, then run the job again. The check passes after a run succeeds.',
      }
    }
    if (!lastRun) return { ...base, ok: true, message: 'Has not run yet.', fix: null }
    return { ...base, ok: true, message: `The last run succeeded (${fmtInstantIST(lastRun)}).`, fix: null }
  })
}

async function administratorPassword(environment: string): Promise<HealthCheck> {
  const base = {
    key: 'administrator-password',
    title: 'Administrator default password',
    severity: 'error' as const,
    why: 'The built-in Administrator is the break-glass login with every right. With the default password, anyone who knows it can sign in as it.',
  }
  if (DEV_ENVIRONMENTS.includes(environment))
    return { ...base, ok: true, message: `Not checked on a ${environment} server, where the default password is expected.`, fix: null }
  const [admin] = await sql`select password_hash from person_credential where person_id = 'Administrator'`
  if (!admin?.password_hash) return { ...base, ok: true, message: 'The Administrator has no password, so it cannot sign in with one.', fix: null }
  if (verifyPassword('admin', String(admin.password_hash)))
    return {
      ...base,
      ok: false,
      message: 'The Administrator\'s known default password remains active.',
      fix: 'Sign in as Administrator and change its password from the account menu. ADMIN_PASSWORD and cli seed never overwrite an existing password. docs/DEPLOY.md, "First admin".',
    }
  return { ...base, ok: true, message: 'The Administrator does not use the default password.', fix: null }
}

/** #620 (E2): one check per enabled app that declares settings or secrets.
 *  Names what is missing, never a value. */
async function appsSetUp(environment: string): Promise<HealthCheck[]> {
  return (await appSetupState()).map(({ app, title, missing, optional }) => {
    const base = {
      key: `app-setup:${app}`,
      title: `App set up: ${title}`,
      severity: 'warning' as const,
      why: 'An app that lacks a required setting, secret, data source or identifier system answers "not set up yet" instead of working.',
    }
    // #666: a missing optional secret holds up only the reads and actions
    // that need it: still a warning, but the app is set up.
    const lacking = optional.length ? `lacks ${optional.join(', ')}. Only those answer "not set up yet".` : ''
    if (!missing.length && !optional.length) return { ...base, ok: true, message: `${title} has every setting and secret it requires.`, fix: null, missing }
    if (environment === LOCAL)
      return {
        ...base,
        ok: true,
        message: `${title} is not fully set up on this machine: ${[...missing, ...optional].join(', ')}. That is expected on a ${LOCAL} server, so it needs no attention.`,
        fix: null,
        missing,
      }
    return {
      ...base,
      ok: false,
      missing,
      message: missing.length
        ? `${title} answers "not set up yet": missing ${missing.join(', ')}.${lacking ? ` It also ${lacking}` : ''}`
        : `${title} is set up, but ${lacking}`,
      fix: 'Set each setting in the instance settings file (App Setting) and apply it, set each secret as a deployment variable, add each data source in Admin (Data Source), and add each identifier system in Admin (Identifier System), then restart.',
    }
  })
}

/** How long a dropped place stays named after reads last met it. */
const DROP_WINDOW = '7 days'

/** #667: one check per enabled app with datasets. A scope place naming a
 *  filter a dataset cannot apply adds nothing from it (fail closed); reads
 *  record the drop by its keys, and this names the provider, the dataset and
 *  the keys, never a person. A drop counts only while both apps still run the
 *  versions it was seen under, and for a week after reads last met it. */
async function placeDrops(): Promise<HealthCheck[]> {
  const apps = await sql`select name, package_version, manifest->>'title' as title from installed_app
    where runtime_package and enabled and jsonb_typeof(manifest->'datasets') = 'array' and jsonb_array_length(manifest->'datasets') > 0
    order by name`
  if (!apps.length) return []
  const providers = await sql`select name, package_version, manifest->>'title' as title from installed_app
    where runtime_package and enabled and not activation_pending and manifest ? 'scopeProvider'`
  const provider = providers.length === 1 ? providers[0] : undefined
  const drops = provider ? await sql`select d.app, d.dataset, d.filter_keys from dataset_place_drop d
    join installed_app a on a.name = d.app and a.package_version = d.app_version
    where d.provider = ${provider.name} and d.provider_version = ${provider.package_version}
      and d.last_seen > now() - ${DROP_WINDOW}::interval
    order by d.app, d.dataset, d.filter_keys` : []
  return apps.map((row) => {
    const app = String(row.name)
    const title = String(row.title ?? app)
    const base = {
      key: `scope-place-drops:${app}`,
      title: `Every place reaches the datasets: ${title}`,
      severity: 'warning' as const,
      why: 'A place that names a filter a dataset does not map adds nothing from that dataset, so the people it covers can see an empty report with no explanation.',
    }
    const mine = drops.filter((drop) => drop.app === app)
    if (!mine.length) return { ...base, ok: true, message: `No place has been dropped from ${title}'s datasets.`, fix: null }
    return {
      ...base,
      ok: false,
      message: mine.map((drop) => `${String(drop.dataset)} drops places from ${String(provider!.title ?? provider!.name)} that name ${(drop.filter_keys as string[]).join(', ')}, which it cannot apply, so those places add nothing from it.`).join(' '),
      fix: 'A place must use the dataset\'s filter keys: change the scope provider to name only filters each dataset maps, or map the filter in the dataset. A System Manager can see whose places are dropped with the person scope read (GET /api/people/<person>/scope?app=<app>).',
    }
  })
}

/** rama_dw #4588: the one enabled scope provider reads its Tables on every
 *  person_scope request, and a read of a Table or column the instance lacks
 *  fails, which refuses everyone. This names what is missing first: each Table
 *  the manifest's `scopeProvider.tables` lists, and each column it declares
 *  reading from them under `baseTables.read`. Names only, never a row. */
async function scopeProviderTables(environment: string): Promise<HealthCheck[]> {
  const providers = await sql`select name, manifest from installed_app
    where runtime_package and enabled and not activation_pending and manifest ? 'scopeProvider' order by name`
  if (providers.length !== 1) return []
  const [{ name, manifest }] = providers as unknown as { name: string; manifest: { title?: string; scopeProvider: { tables: string[]; optionalTables?: string[]; optionalColumns?: Record<string, string[]> }; baseTables?: { read?: Record<string, string[]> } } }[]
  const title = manifest.title ?? name
  // #1247: a Table the provider checks with documents.available() before reading may be missing.
  const optional = manifest.scopeProvider.optionalTables ?? []
  const installed = new Set(optional.length ? (await sql`select name from table_def where name in ${sql(optional)}`).map((r) => String(r.name)) : [])
  const notYet = optional.filter((t) => !installed.has(t))
  const tables = manifest.scopeProvider.tables.filter((t) => !notYet.includes(t))
  const read = manifest.baseTables?.read ?? {}
  const have = new Set((await sql`select name from table_def where name in ${sql(tables)}`).map((r) => String(r.name)))
  // #1277: a standard column (updated_at, created_by) is on every Table and never in column_def.
  // #1280: a column the provider reads only once it is there is named when missing, never a fault.
  const optionalColumns = manifest.scopeProvider.optionalColumns ?? {}
  const isOptional = (t: string, c: string) => (optionalColumns[t] ?? []).includes(c)
  const declared = tables.filter((t) => have.has(t)).flatMap((t) => (read[t] ?? []).filter((column) => !(STANDARD_COLUMNS as readonly string[]).includes(column)).map((column) => [t, column] as const))
  const wanted = declared.filter(([t, c]) => !isOptional(t, c))
  const maybe = declared.filter(([t, c]) => isOptional(t, c))
  const columns = declared.length
    ? new Set((await sql`select parent, column_name from column_def where parent in ${sql([...new Set(declared.map(([t]) => t))])}`).map((r) => `${r.parent}.${r.column_name}`))
    : new Set<string>()
  const columnsNotYet = maybe.filter(([t, c]) => !columns.has(`${t}.${c}`)).map(([t, c]) => `${t}.${c}`)
  const missing = [
    ...tables.filter((t) => !have.has(t)).map((t) => `Table ${t}`),
    ...wanted.filter(([t, c]) => !columns.has(`${t}.${c}`)).map(([t, c]) => `column ${t}.${c}`),
  ]
  const base = {
    key: `scope-provider-tables:${name}`,
    title: `Every Table ${title} reads for people's scope exists`,
    severity: 'error' as const,
    why: 'The scope provider reads these on every request for someone\'s scope; a Table or column the instance lacks makes that read fail, and then no one gets a scope.',
  }
  const later = (notYet.length ? ` ${notYet.join(', ')} ${notYet.length === 1 ? 'is' : 'are'} not installed yet; ${title} reads ${notYet.length === 1 ? 'it' : 'them'} only once ${notYet.length === 1 ? 'it exists' : 'they exist'}.` : '')
    + (columnsNotYet.length ? ` Column${columnsNotYet.length === 1 ? '' : 's'} ${columnsNotYet.join(', ')} ${columnsNotYet.length === 1 ? 'is' : 'are'} not there yet; ${title} reads ${columnsNotYet.length === 1 ? 'it' : 'them'} only once ${columnsNotYet.length === 1 ? 'it exists' : 'they exist'}.` : '')
  if (!missing.length) return [{ ...base, ok: true, message: `Every Table and column ${title} reads for people's scope exists.${later}`, fix: null }]
  // A developer's machine runs the app before any of a client's core Tables are loaded: named, not a fault.
  if (environment === LOCAL) return [{ ...base, ok: true, missing, fix: null,
    message: `${title} reads for people's scope what this development instance lacks: ${missing.join(', ')}. No one gets a scope from it here until they exist.` }]
  return [{ ...base, ok: false,
    message: `${title} reads for people's scope what this instance lacks: ${missing.join(', ')}. Until they exist, no one gets a scope from it.`,
    fix: `Create the missing Tables and columns on this instance with the definitions the app expects (empty is enough), or run a version of ${title} that does not read them.` }]
}

/** Every check, in the page's order. */
export async function runHealthChecks(opts: HealthCheckOptions = {}): Promise<HealthCheck[]> {
  const environment = opts.environment ?? config.environment
  const checks: HealthCheck[] = [
    await systemManagerEmail(environment),
    await recommendedVariables(environment),
    await settingsApplied(),
    await settingsMatchFile(),
    ...(await scheduledJobs(opts.now ?? new Date())),
    ...(await appsSetUp(environment)),
    ...(await appTablesMatch()),
    ...(await linkedTablesReadable()),
    ...(await placeDrops()),
    ...(await scopeProviderTables(environment)),
    await administratorPassword(environment),
  ]
  return checks.map((check) => ({ ...check, state: check.state ?? (
    check.ok ? (check.missing?.length ? 'optional' : 'ready')
      : check.key === 'system-manager-email' || check.key === 'settings-applied' ? 'setup-needed'
      : check.key === 'recommended-variables' ? (check.severity === 'error' ? 'setup-needed' : 'optional')
      : check.key.startsWith('app-setup:') ? (check.missing?.length ? 'setup-needed' : 'optional')
      : check.key.startsWith('app-tables-match:') || check.key.startsWith('linked-tables-readable:') ? 'optional'
      : 'fault'
  ) }))
}

/** The release step's lines: every check, failing ones flagged (printed as
 *  warnings, never refusing the release). */
export function formatHealthReport(checks: HealthCheck[]): { text: string; failing: boolean }[] {
  return checks.map((c) =>
    c.ok
      ? { text: `health: passing ${c.title}: ${c.message}`, failing: false }
      : { text: `health: FAILING (${c.severity}) ${c.title}: ${c.message} Fix: ${c.fix}`, failing: true })
}

// ---------------------------------------------------------------- history

const HISTORY_LOCK = 'featherbase.instance_health'

async function holdHistory(): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${HISTORY_LOCK}))`
}

/** Run the checks and record what changed, as one step under the history
 *  lock, timed after the lock is held: an observation that started earlier
 *  can never be recorded after a later one (Codex review). The scheduled job
 *  and the health page both observe through here. */
export async function observeHealth(opts: HealthCheckOptions = {}): Promise<{ checks: HealthCheck[]; recorded: number; at: Date }> {
  return withTransaction(async () => {
    await holdHistory()
    const at = opts.now ?? new Date()
    const checks = await runHealthChecks({ ...opts, now: at })
    const recorded = await recordHealthTransitions(checks, at)
    return { checks, recorded, at }
  })
}

/** Record each check whose state differs from its last recorded one (or that
 *  has none yet). Returns how many rows were written. */
export async function recordHealthTransitions(checks: HealthCheck[], at: Date = new Date()): Promise<number> {
  if (!checks.length) return 0
  return withTransaction(async () => {
    // One writer at a time, so two readers seeing the same flip write it once.
    await holdHistory()
    const keys = checks.map((c) => c.key)
    const last = await sql`
      select distinct on (check_key) check_key, ok from health_check_event
      where check_key in ${sql(keys)} order by check_key, at desc, id desc`
    const known = new Map(last.map((r) => [String(r.check_key), Boolean(r.ok)]))
    const changed = checks.filter((c) => known.get(c.key) !== c.ok)
    if (!changed.length) return 0
    await sql`insert into health_check_event ${sql(changed.map((c) => ({
      check_key: c.key, ok: c.ok, severity: c.severity, message: c.message.slice(0, 1000), at,
    })))}`
    return changed.length
  })
}

interface HealthHistoryEntry {
  ok: boolean
  severity: HealthSeverity
  message: string
  /** When this state began. */
  from: string
  /** When the next state began; null for the current one. */
  until: string | null
}

interface InstanceHealth {
  checks: (HealthCheck & { since: string | null; history: HealthHistoryEntry[] })[]
  /** How many checks are not passing. */
  failing: number
  setup_needed: number
  setup: { administrator_ready: boolean; installed_apps: number; environment: string; configuration: 'file' | 'ui' }
  /** The worst severity among them, or null when every check passes. */
  worst: HealthSeverity | null
  checked_at: string
}

/** How many past states each check shows. */
const HISTORY_LIMIT = 20

/** Run the checks, record what changed (unless `record` is false), and
 *  return them with their history: failing first, errors before warnings. */
export async function instanceHealth(opts: HealthCheckOptions & { record?: boolean } = {}): Promise<InstanceHealth> {
  if (opts.record === false) return describeHealth(opts)
  // The observation and the history it is shown with are one step under the
  // history lock, so a response never pairs these checks with a later
  // observation's history (Codex review). The lock is reentrant, so
  // observeHealth's own hold inside is free.
  return withTransaction(async () => {
    await holdHistory()
    return describeHealth(opts)
  })
}

async function describeHealth(opts: HealthCheckOptions & { record?: boolean }): Promise<InstanceHealth> {
  const observed = opts.record === false
    ? { checks: await runHealthChecks({ ...opts, now: opts.now ?? new Date() }), at: opts.now ?? new Date() }
    : await observeHealth(opts)
  const { checks } = observed
  const now = observed.at
  const rows = await sql`
    select check_key, ok, severity, message, at from (
      select *, row_number() over (partition by check_key order by at desc, id desc) as n
      from health_check_event where check_key in ${sql(checks.map((c) => c.key))}) h
    where n <= ${HISTORY_LIMIT + 1} order by check_key, at desc, id desc`
  const byKey = new Map<string, HealthHistoryEntry[]>()
  for (const r of rows) {
    const list = byKey.get(String(r.check_key)) ?? []
    const from = new Date(r.at as string).toISOString()
    list.push({ ok: Boolean(r.ok), severity: r.severity as HealthSeverity, message: String(r.message), from, until: list.length ? list[list.length - 1].from : null })
    byKey.set(String(r.check_key), list)
  }
  const rank = (c: HealthCheck) => (c.ok ? 2 : c.severity === 'error' ? 0 : 1)
  const ordered = checks.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(({ c }) => c)
  const failing = checks.filter((c) => c.state === 'fault')
  const [{ count }] = await sql`select count(*)::int as count from installed_app`
  return {
    checks: ordered.map((c) => {
      const history = (byKey.get(c.key) ?? []).slice(0, HISTORY_LIMIT)
      return { ...c, since: history[0]?.from ?? null, history }
    }),
    failing: failing.length,
    setup_needed: checks.filter((c) => c.state === 'setup-needed').length,
    setup: {
      administrator_ready: (await systemManagerEmails()).length > 0,
      installed_apps: Number(count),
      environment: opts.environment ?? config.environment,
      configuration: (await lastApply()) || readVariable('FEATHERBASE_INSTANCE')?.trim() ? 'file' : 'ui',
    },
    worst: failing.some((c) => c.severity === 'error') ? 'error' : failing.length ? 'warning' : null,
    checked_at: now.toISOString(),
  }
}
