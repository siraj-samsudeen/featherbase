// PLAT-004: developer CLI over the row API. One process = one command.
//   cli migrate                       run pending migrations
//   cli migrate:rehearse [--database-url <dsn>] [--allow-live]
//                                     run every pending migration in ONE transaction that is always
//                                     rolled back, printing what each reported; --database-url
//                                     rehearses against another database (a restored snapshot).
//                                     Refuses a database other sessions are connected to (it looks
//                                     live) unless --allow-live
//   cli seed                          (re)apply idempotent core seed data
//   cli create-table --name "X" --field title:Data --field status:Select:Open|Closed [--single]
//   cli create-person <username-or-email> <password> [--full-name "Name"] [--roles "System Manager,All"]
//   cli create-person <email> [--full-name "Name"] [--roles "..."] --expects-google-sign-in
//                                     #473: no password; their first Google sign-in with this address
//                                     links to them (when Google sign-in admits its domain)
//   cli set-password <person-id> --stdin
//                                     break-glass reset (#391): the password is read from stdin, never argv;
//                                     ends the person's sessions and logs the actor `cli`
//   cli create-service-account <name> [--roles "System Manager"]
//   cli issue-token <principal> [--label "..."] [--expires <days>]
//   cli list-tokens [<principal>]
//   cli revoke-token <token-id>
//   cli mail:test <to>                send one test message through the configured transport (SMTP when
//                                     SMTP_HOST is set, otherwise the Email Sink); exits 1 if delivery fails
//   cli settings:set <field> --stdin [--table <Table> --row <row id>]
//                                     set one text field of System Settings (or, with --table and --row,
//                                     of a sign-in method or scheduled job) to the whole of stdin, e.g.
//                                     `cli settings:set privacy_notice --stdin < notice.md`. Break glass
//                                     (#465 D5): it may change a field the instance settings file locked,
//                                     and is logged with actor `cli`
//   cli settings:apply --file <instance-settings.json> [--environment <name>] [--dry-run]
//                     [--revision <sha>] [--run <id>]
//                                     apply an instance settings file (#465): one transaction, actor
//                                     `instance-settings`; --dry-run previews and writes nothing. A
//                                     { "file": "x.md" } value is read from next to the settings file; a
//                                     { "env": "NAME" } value is read from this process's environment,
//                                     saved, and never printed
//   cli settings:export [--dir <folder>]
//                                     print this environment's managed settings in the file's shape
//                                     (never a secret); --dir writes instance-settings.json and
//                                     privacy-notice.md there instead
//   cli settings:variables --stdin  print this environment's variable report (#465 D10) for the key read
//                                     from stdin: which declared variables are set, and a keyed
//                                     fingerprint of each secret with a cross-environment rule; no value
//   cli settings:compare <label>=<report.json> <label>=<report.json> [...]
//                                     put environments' variable reports (one key, one run) side by
//                                     side; exits 1 while a rule is broken or a required variable is
//                                     set on some environments only
//   cli repin-apps                    on a development, dev or staging database, re-pin each installed app
//                                     whose files changed under the same version and manifest; never on production
//   cli install-app <name>            install an app this server ships (a registered app or a package on
//                                     FEATHERBASE_APP_PATHS). Already installed: says so and succeeds; on a
//                                     development database its files are re-pinned if they changed but its
//                                     version and manifest did not
//   cli seed-pack apply <name>        apply an organisation's identifier systems (e.g. jeyarama); idempotent
//   cli boot-check                    run the server's start-up refusal and the release preflight with this
//                                     process's environment (rehearse a target's real variables); read-only
//   cli roster:link <method> [--apply]
//                                     link every current staff-roster row before they sign in, and end
//                                     leavers' links (roster-link.ts, #1157): with no flag a dry run that
//                                     changes nothing and prints counts only; --apply acts on it
//   cli motherduck:umbrella [--apply]
//                                     file the open MotherDuck review tickets that sit under no parent under
//                                     the one umbrella ticket (motherduck-accounts.ts, #1397): with no flag a
//                                     dry run that lists them and changes nothing; --apply files them
//   cli leavers:check [--apply [--accept <n>]]
//                                     the daily warehouse exit-date check (leaver-check.ts): with no flag a
//                                     dry run that changes nothing and prints counts only; --apply acts on
//                                     it; --accept <n> lifts the size limit for exactly n people (a large but
//                                     genuine batch), never a stale feed
//   cli console                       REPL with the row API in scope
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format } from 'node:util'
import { sql } from './db'
import { processIO, type CommandIO } from './command-io'
import { createTable } from './table-engine'
import { getDoc, saveDoc } from './document'
import { getList } from './query'
import { getMeta } from './meta'
import { issueAccessToken, listAccessTokens, revokeAccessToken, setPasswordFromShell, setUserPassword } from './auth'
import { MIN_PASSWORD_LENGTH } from './password-reset'
import { createServiceAccount } from './service-accounts'
import { logActivity } from './audit'
import { runMigrations } from './migrate'
import { readNamedVariable, readVariable } from './env'

// --- tiny flag parser: collects --key value, repeatable keys become arrays,
// bare --flags become boolean true, everything else is a positional. --------
function parseArgs(argv: string[]) {
  const flags: Record<string, string | string[] | boolean> = {}
  const positional: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true
      } else {
        const prev = flags[key]
        if (prev === undefined) flags[key] = next
        else if (Array.isArray(prev)) prev.push(next)
        else flags[key] = [prev as string, next]
        i++
      }
    } else positional.push(a)
  }
  return { flags, positional }
}

function asArray(v: string | string[] | boolean | undefined): string[] {
  if (v === undefined || typeof v === 'boolean') return []
  return Array.isArray(v) ? v : [v]
}

async function cmdCreateTable(io: CommandIO, flags: Record<string, string | string[] | boolean>) {
  const name = flags.name
  if (typeof name !== 'string') throw new Error('create-table requires --name')
  const columns = asArray(flags.field).map((spec) => {
    // column_name:ColumnType[:Opt1|Opt2]
    const [columnName, columnType, choices] = spec.split(':')
    if (!columnName || !columnType) throw new Error(`bad --field "${spec}" (want column_name:ColumnType)`)
    return {
      column_name: columnName,
      column_type: columnType,
      ...(choices ? { choices: choices.split('|').join('\n') } : {}),
    }
  })
  const meta = await createTable({ name, kind: flags.single === true ? 'settings' : 'table', columns })
  io.out(`created Table ${meta.name} with ${meta.columns.length} column(s)`)
}

async function cmdCreatePerson(
  io: CommandIO,
  positional: string[],
  flags: Record<string, string | string[] | boolean>,
) {
  const [name, password] = positional
  const expectsGoogle = flags['expects-google-sign-in']
  // A bare flag: written before the password it would swallow it as its value.
  if (typeof expectsGoogle === 'string')
    throw new Error('--expects-google-sign-in takes no value; put it after the other arguments')
  if (!name || (!password && expectsGoogle !== true)) throw new Error('create-person requires <username-or-email> <password>')
  if (expectsGoogle === true && !name.includes('@')) throw new Error('--expects-google-sign-in needs an email address')
  const roles = asArray(flags.roles).flatMap((r) => r.split(',')).map((r) => r.trim()).filter(Boolean)
  const fullName = typeof flags['full-name'] === 'string' ? (flags['full-name'] as string) : name
  // #135: say plainly that the person exists. Case-insensitive on id,
  // username AND email: `administrator` must not shadow `Administrator`.
  const [existing] = await sql`
    select row_id from person
    where lower(row_id) = lower(${name}) or lower(username) = lower(${name}) or lower(email) = lower(${name})`
  if (existing) throw new Error(`Person ${existing.row_id as string} already exists`)
  // person-rename: the id is minted (`psn_…`); an address is kept as the
  // email, anything else as the username.
  const isEmail = name.includes('@')
  const created = await saveDoc(
    'Person',
    {
      ...(isEmail ? { email: name } : { username: name.toLowerCase() }),
      full_name: fullName,
      enabled: true,
      ...(roles.length ? { roles: roles.map((role) => ({ role })) } : {}),
      ...(expectsGoogle === true ? { expects_google_sign_in: true } : {}),
    },
    'Administrator',
    'insert',
  )
  if (password) await setUserPassword(String(created.row_id), password)
  const marked = expectsGoogle === true ? '; expects Google sign-in' : ''
  io.out(`created person ${String(created.row_id)} (${name})${roles.length ? ` with roles: ${roles.join(', ')}` : ''}${marked}`)
}

// #391: argv lands in shell history and the process list, so a password is
// taken from stdin only, and a second positional is refused unread.
async function cmdSetPassword(io: CommandIO, argv: string[]) {
  const positional = argv.filter((a) => !a.startsWith('--'))
  if (positional.length > 1)
    throw new Error('set-password never takes the password as an argument; pipe it in with --stdin')
  const [person] = positional
  if (!person || !argv.includes('--stdin')) throw new Error('usage: cli set-password <person-id> --stdin  (password piped on stdin)')
  // A terminal would echo what is typed; ask for a pipe instead.
  if (io.stdinIsTTY()) throw new Error('set-password --stdin wants the password piped in, not typed')
  // One trailing newline is the pipe's (`echo`, a heredoc), not the password's.
  const password = (await io.readStdin()).replace(/\r?\n$/, '')
  // The sign-up and reset minimum (index.ts, password-reset.ts).
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  await setPasswordFromShell(person, password)
  io.out(`password set for ${person}; their sessions are ended`)
  // Access tokens are a separate credential and survive by design.
  io.out(`access tokens still work — on a suspected compromise: cli list-tokens ${person}, then cli revoke-token <id>`)
}

/** Spawn the rehearsal as its own process, so --database-url can point
 *  DATABASE_URL at another database before any connection exists. */
async function cmdMigrateRehearse(argv: string[]): Promise<number> {
  const { parseRehearseOptions } = await import('./migrate-rehearse')
  const { databaseUrl, allowLive } = parseRehearseOptions(argv)
  const { spawnSync } = await import('node:child_process')
  const script = fileURLToPath(new URL('./migrate-rehearse.ts', import.meta.url))
  const { childEnvironment } = await import('./env')
  const env = childEnvironment(databaseUrl ? { DATABASE_URL: databaseUrl } : {})
  const result = spawnSync(process.execPath, ['--import', 'tsx', script, ...(allowLive ? ['--allow-live'] : [])], { stdio: 'inherit', env })
  return result.status ?? 1
}

// #131: automation credentials, shell-access-is-auth (like create-person).
async function cmdCreateServiceAccount(
  io: CommandIO,
  positional: string[],
  flags: Record<string, string | string[] | boolean>,
) {
  const [name] = positional
  if (!name) throw new Error('create-service-account requires <name>')
  // person-rename: <name> is the account's label; its id is minted (`svc_…`).
  const roles = asArray(flags.roles).flatMap((r) => r.split(',')).map((r) => r.trim()).filter(Boolean)
  const account = await createServiceAccount(name, roles, 'Administrator')
  io.out(
    `created service account ${account.row_id} ("${account.label}")${account.roles.length ? ` with roles: ${account.roles.join(', ')}` : ''}`,
  )
}

async function cmdIssueToken(
  io: CommandIO,
  positional: string[],
  flags: Record<string, string | string[] | boolean>,
) {
  const [principal] = positional
  if (!principal) throw new Error('issue-token requires <principal> (a person id or a service account id)')
  const label = typeof flags.label === 'string' ? flags.label : `cli ${new Date().toISOString().slice(0, 10)}`
  let expiresAt: Date | null = null
  if (typeof flags.expires === 'string') {
    const days = Number(flags.expires)
    if (!Number.isFinite(days) || days <= 0) throw new Error('--expires wants a positive number of days')
    expiresAt = new Date(Date.now() + days * 86_400_000)
  }
  const issued = await issueAccessToken(principal, label, expiresAt)
  io.out(`issued token ${issued.id} ("${issued.label}") for ${issued.owner}`)
  if (issued.expires_at) io.out(`expires ${new Date(issued.expires_at).toISOString()}`)
  io.out('the secret below is shown ONCE — store it now:')
  io.out(issued.token)
}

async function cmdListTokens(io: CommandIO, positional: string[]) {
  const tokens = await listAccessTokens(positional[0])
  if (!tokens.length) {
    io.out('no tokens')
    return
  }
  for (const t of tokens) {
    const state = t.revoked_at
      ? 'revoked'
      : t.expires_at && new Date(t.expires_at).getTime() <= Date.now()
        ? 'expired'
        : 'active'
    const lastUsed = t.last_used_at ? new Date(t.last_used_at).toISOString() : 'never used'
    const expiry = t.expires_at ? `expires ${new Date(t.expires_at).toISOString()}` : 'no expiry'
    io.out(`${t.id}  ${state.padEnd(7)}  ${t.owner}  "${t.label}"  ${expiry}  ${lastUsed}`)
  }
}

async function cmdRevokeToken(io: CommandIO, positional: string[]) {
  const [id] = positional
  if (!id) throw new Error('revoke-token requires <token-id>')
  await revokeAccessToken(id)
  io.out(`revoked ${id}`)
}

/** person-rename: after 0101 the shipped 0005 seed would recreate a `User`
 *  Table, so the repair seeds today's shape instead — the three core roles
 *  and the two built-in persons, which keep their ids. */
async function seedBuiltInPersons() {
  for (const role of ['System Manager', 'All', 'Guest']) {
    const [have] = await sql`select 1 from role where row_id = ${role}`
    if (!have) await saveDoc('Role', { row_id: role }, 'Administrator', 'insert')
  }
  for (const [rowId, roles] of [['Administrator', ['System Manager']], ['Guest', []]] as const) {
    const [have] = await sql`select 1 from person where row_id = ${rowId}`
    if (have) continue
    await sql`insert into person ${sql({ row_id: rowId, full_name: rowId, enabled: true, built_in: true } as unknown as Record<string, never>)}`
    for (const [i, role] of roles.entries())
      await sql`insert into has_role ${sql({
        row_id: `${rowId.toLowerCase()}-${i}`, parent: rowId, parenttype: 'Person', parentfield: 'roles', role, position: i + 1,
      } as unknown as Record<string, never>)}`
  }
}

async function cmdSeed(io: CommandIO) {
  await seedBuiltInPersons()
  const { bootstrapAdministrator, diagnoseAdminBootstrap } = await import('./admin-bootstrap')
  await bootstrapAdministrator()
  await diagnoseAdminBootstrap()
  io.out('seed complete')
}

const AsyncFunction = Object.getPrototypeOf(cmdConsole).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>

// stdin is text, taken unchanged: typed fields (Check, Int, Choice …) and
// layout or child-table columns are set in the System Settings form instead.
const TEXT_TYPES = new Set(['Data', 'Text', 'Long Text'])
// #465 D5: the managed switches and choices, so break glass reaches every
// field a settings file can lock that a line of stdin can carry.
const TYPED_TYPES = new Set(['Check', 'Choice'])

// #401: a text field of System Settings, or (#465 D5) of a sign-in method or
// scheduled job row with --table and --row, through saveDoc (validation).
// This is the break-glass path: it runs as the actor `cli`, which may change
// a field the instance settings file locked, and is recorded in the Activity
// Log with actor `cli`. The value is the whole of stdin, unchanged, so a
// reviewed file applies as is.
async function cmdSettingsSet(io: CommandIO, positional: string[], flags: Record<string, string | string[] | boolean>) {
  const [field] = positional
  if (!field || flags.stdin !== true || positional.length !== 1)
    throw new Error('usage: cli settings:set <field> --stdin [--table <Table> --row <row id>]')
  for (const key of ['table', 'row'] as const)
    if (flags[key] !== undefined && typeof flags[key] !== 'string') throw new Error(`--${key} takes a value`)
  const { INSTANCE_SETTINGS_TABLES } = await import('shared')
  const table = (flags.table as string | undefined) ?? 'System Settings'
  // #1345: a Metadata Override is set by the settings file alone, through its allowlist of properties;
  // break glass writes a row directly, so it would skip that list.
  if (table === 'Metadata Override')
    throw new Error('settings:set does not write Metadata Override: set it in the settings file, which allows only some properties')
  const writable = INSTANCE_SETTINGS_TABLES.filter((t) => t !== 'Metadata Override')
  if (!(writable as readonly string[]).includes(table))
    throw new Error(`settings:set writes ${writable.slice(0, -1).join(', ')} or ${writable[writable.length - 1]}, not ${table}`)
  const meta = await getMeta(table)
  const row = flags.row as string | undefined
  if (meta.kind === 'settings' && row !== undefined) throw new Error(`${table} has one row; leave out --row`)
  if (meta.kind !== 'settings' && row === undefined) throw new Error(`${table} has rows: name one with --row`)
  const column = meta.columns.find((c) => c.column_name === field)
  if (!column) throw new Error(`${table} has no field ${field}`)
  if (!TEXT_TYPES.has(column.column_type) && !TYPED_TYPES.has(column.column_type))
    throw new Error(`${table} field ${field} is ${column.column_type}; settings:set writes text, Check and Choice fields only`)
  const raw = await io.readStdin()
  // Text is taken unchanged; a switch is exactly true or false, and a choice
  // is one of the field's choices (the save checks it), each without the
  // trailing newline a shell adds.
  let value: string | boolean = raw
  if (column.column_type === 'Check') {
    if (!['true', 'false'].includes(raw.trim())) throw new Error(`${table} field ${field} is a switch: send true or false`)
    value = raw.trim() === 'true'
  } else if (column.column_type === 'Choice') value = raw.trim()
  const { BREAK_GLASS_ACTOR } = await import('./managed-settings')
  const { runAsSystemActor } = await import('./system-actor')
  await runAsSystemActor(BREAK_GLASS_ACTOR, async () => {
    if (row === undefined) {
      await saveDoc(table, { [field]: value }, BREAK_GLASS_ACTOR)
    } else {
      const current = await getDoc(table, row, BREAK_GLASS_ACTOR)
      await saveDoc(table, { row_id: row, [field]: value, updated_at: current.updated_at }, BREAK_GLASS_ACTOR)
    }
  })
  // Of the settings file's Tables only System Settings has one row (the
  // checks above refuse --row on it and require one elsewhere).
  const where = row === undefined ? '' : `${table} ${row} `
  await logActivity(BREAK_GLASS_ACTOR, `settings_set ${where}${field}`)
  io.out(`${row === undefined ? table : `${table} ${row}`} ${field} set (${typeof value === 'boolean' ? value : `${value.length} characters`})`)
}

/** Every { "file": name } value in a settings file, read from the folder
 *  the settings file is in. A name that leaves that folder is refused. */
async function referencedFiles(value: unknown, folder: string, out: Record<string, string> = {}): Promise<Record<string, string>> {
  const { readFile } = await import('node:fs/promises')
  const path = await import('node:path')
  if (Array.isArray(value)) {
    for (const v of value) await referencedFiles(v, folder, out)
  } else if (value && typeof value === 'object') {
    const keys = Object.keys(value)
    const name = (value as { file?: unknown }).file
    if (keys.length === 1 && typeof name === 'string') {
      const full = path.resolve(folder, name)
      if (path.relative(folder, full).startsWith('..') || path.isAbsolute(name))
        throw new Error(`${name} is outside the settings file's folder`)
      out[name] = await readFile(full, 'utf8').catch(() => {
        throw new Error(`the settings file names ${name}, which does not exist next to it`)
      })
    } else for (const v of Object.values(value)) await referencedFiles(v, folder, out)
  }
  return out
}

/** Every variable a settings file names with { "env": name } that is set.
 *  One that is not is left out, and the apply lists it. */
function referencedVariables(value: unknown, out: Record<string, string> = {}): Record<string, string> {
  if (Array.isArray(value)) for (const v of value) referencedVariables(v, out)
  else if (value && typeof value === 'object') {
    const name = (value as { env?: unknown }).env
    if (Object.keys(value).length === 1 && typeof name === 'string') {
      const text = readNamedVariable(name)
      if (text !== undefined) out[name] = text
    } else for (const v of Object.values(value)) referencedVariables(v, out)
  }
  return out
}

/** #703: the install the API offers, from a shell, so a fresh database can be
 *  set up with no server running. Safe to repeat. */
async function cmdInstallApp(io: CommandIO, positional: string[]) {
  const [name] = positional
  if (!name || positional.length !== 1) throw new Error('usage: cli install-app <name>')
  const { registerApp, installApp, isInstalled, getAvailableApps } = await import('./apps')
  const { discoverPackages, repinToFolder } = await import('./runtime-packages')
  const { appLibraryPaths } = await import('./app-library')
  const { default: checklists } = await import('./sample-apps/checklists')
  registerApp(checklists)
  await discoverPackages(await appLibraryPaths(JSON.parse(readVariable('FEATHERBASE_APP_PATHS') ?? '[]') as string[]))
  if (await isInstalled(name)) {
    const [stamp] = await sql`select value from internal_metadata where key = 'environment'`
    const outcome = await repinToFolder(name, stamp?.value === 'development')
    if (outcome === 'different')
      throw new Error(`${name} on this database is not the ${name} in its folder. Upgrade it, or on a development database recreate the database`)
    io.out(outcome === 'repinned' ? `${name} is already installed; re-pinned to its folder as it is now` : `${name} is already installed`)
    return
  }
  if (!getAvailableApps().includes(name))
    throw new Error(`no app ${name} on this server (it has: ${getAvailableApps().join(', ')}); add its folder to FEATHERBASE_APP_PATHS`)
  const { adopted } = await installApp(name)
  io.out(`installed ${name}`)
  // #1524: each Table it took over from the instance.
  const { describeAdoption } = await import('./table-adoption')
  for (const adoption of adopted) io.out(`  ${name} took over ${describeAdoption(adoption)}`)
}

async function cmdSettingsApply(io: CommandIO, flags: Record<string, string | string[] | boolean>) {
  const file = flags.file
  if (typeof file !== 'string') throw new Error('usage: cli settings:apply --file <instance-settings.json> [--environment <name>] [--dry-run]')
  for (const key of ['environment', 'revision', 'run'] as const)
    if (flags[key] !== undefined && typeof flags[key] !== 'string') throw new Error(`--${key} takes a value`)
  const { readFile } = await import('node:fs/promises')
  const path = await import('node:path')
  let settings: unknown
  try {
    settings = JSON.parse(await readFile(file, 'utf8'))
  } catch (err) {
    throw new Error(`cannot read ${file} as JSON: ${(err as Error).message}`)
  }
  const { applyInstanceSettings } = await import('./instance-settings')
  const result = await applyInstanceSettings(settings, {
    by: 'cli',
    environment: flags.environment as string | undefined,
    dryRun: flags['dry-run'] === true,
    source: { revision: flags.revision as string | undefined, run: flags.run as string | undefined },
    files: await referencedFiles(settings, path.dirname(path.resolve(file))),
    env: referencedVariables(settings),
  })
  for (const c of result.changes)
    io.out(`${c.table}${c.table === c.row_id ? '' : ` ${c.row_id}`} ${c.field}: ${c.from_variable ? `from ${c.from_variable} (value not shown)` : `${JSON.stringify(c.old)} -> ${JSON.stringify(c.new)}`}${c.created ? ' (new row)' : ''}${c.was_default ? ' (was the default)' : ''}`)
  for (const w of result.warnings) io.out(w)
  io.out(`settings:apply: ${result.summary}${result.dry_run ? ' (dry run; nothing was written)' : ''}`)
}

async function cmdSettingsExport(io: CommandIO, flags: Record<string, string | string[] | boolean>) {
  if (flags.dir !== undefined && typeof flags.dir !== 'string') throw new Error('--dir takes a folder')
  const { exportInstanceSettings } = await import('./instance-settings')
  const { file, withheld } = await exportInstanceSettings()
  // Never on stdout, which may be redirected into the settings file.
  for (const w of withheld) io.err(`settings:export: left out ${w}`)
  if (typeof flags.dir !== 'string') {
    io.out(JSON.stringify(file, null, 2))
    return
  }
  const { mkdir, writeFile } = await import('node:fs/promises')
  const path = await import('node:path')
  await mkdir(flags.dir, { recursive: true })
  const system = file.settings['System Settings'] as Record<string, unknown> | undefined
  if (typeof system?.privacy_notice === 'string') {
    await writeFile(path.join(flags.dir, 'privacy-notice.md'), system.privacy_notice)
    system.privacy_notice = { file: 'privacy-notice.md' }
  }
  await writeFile(path.join(flags.dir, 'instance-settings.json'), `${JSON.stringify(file, null, 2)}\n`)
  io.out(`settings:export: wrote ${path.join(flags.dir, 'instance-settings.json')}`)
}

async function cmdSettingsVariables(io: CommandIO, positional: string[], flags: Record<string, string | string[] | boolean>) {
  if (flags.stdin !== true || positional.length) throw new Error('usage: cli settings:variables --stdin   (the key on stdin, e.g. `openssl rand -hex 32`)')
  const { variableReport } = await import('./environment-comparison')
  io.out(JSON.stringify(await variableReport((await io.readStdin()).trim()), null, 2))
}

async function cmdSettingsCompare(io: CommandIO, positional: string[]): Promise<number> {
  const pairs = positional.map((p) => /^([^=]+)=(.+)$/.exec(p))
  if (pairs.length < 2 || pairs.some((m) => !m)) throw new Error('usage: cli settings:compare <label>=<report.json> <label>=<report.json> [...]')
  const { readFile } = await import('node:fs/promises')
  const { compareEnvironments, formatComparison, parseVariableReport } = await import('./environment-comparison')
  const environments = []
  for (const [, label, file] of pairs as RegExpExecArray[]) {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch {
      throw new Error(`cannot read ${file}`)
    }
    try {
      environments.push({ label, report: parseVariableReport(text) })
    } catch (err) {
      throw new Error(`cannot read ${file} as a variable report: ${(err as Error).message}`)
    }
  }
  const comparison = compareEnvironments(environments)
  io.out(formatComparison(comparison))
  return comparison.problems ? 1 : 0
}

async function cmdConsole(io: CommandIO) {
  const context = { sql, getDoc, saveDoc, getList, getMeta, createTable }
  // Non-interactive (piped/redirected): run the whole stdin script with the
  // row API in scope and AWAIT it, so async work finishes before the
  // connection closes. Interactive: a normal REPL.
  if (!io.stdinIsTTY()) {
    const code = await io.readStdin()
    if (code.trim()) {
      const fn = new AsyncFunction(...Object.keys(context), code)
      await fn(...Object.values(context))
    }
    return
  }
  const repl = await import('node:repl')
  io.out('featherbase console — row API in scope: sql, getDoc, saveDoc, getList, getMeta, createTable')
  const server = repl.start({ prompt: 'fc> ', useGlobal: true, input: io.input(), output: io.output() })
  Object.assign(server.context, context)
  await new Promise<void>((resolve) => server.on('exit', resolve))
}

/** Run one command; resolves to the process's exit code. Errors are printed
 *  (`error: <message>`) and give 1. The caller owns the database connection:
 *  the entry point below ends it. */
export async function main(argv: string[], io: CommandIO = processIO): Promise<number> {
  try {
    return await runCommand(argv, io)
  } catch (err) {
    io.err(format('error:', err instanceof Error ? err.message : err))
    return 1
  }
}

async function runCommand(argv: string[], io: CommandIO): Promise<number> {
  const [cmd, ...rest] = argv
  const { flags, positional } = parseArgs(rest)
  // #534: the same per-Table controllers the server registers at start
  // (index.ts), for every command, so a row saved here runs the full save
  // chain: the Person rules, the sign-in lockout guard, a scheduled job's
  // queue re-timing.
  const { loadControllers } = await import('./controllers')
  await loadControllers()

  switch (cmd) {
    case 'health': {
      const { instanceHealth } = await import('./instance-health')
      const report = await instanceHealth({ record: false })
      if (flags.json) io.out(JSON.stringify(report))
      else {
        io.out(report.failing ? 'Featherbase needs attention.' : report.setup_needed ? 'Complete the required setup before shared use.' : 'Featherbase is ready to explore.')
        for (const check of report.checks) {
          io.out(`${check.state}: ${check.title} — ${check.message}`)
          if (check.fix && check.state !== 'ready') io.out(`  Next: ${check.fix}`)
        }
      }
      return report.failing || report.setup_needed ? 1 : 0
    }
    case 'migrate':
      await runMigrations((line) => io.out(line))
      break
    case 'seed':
      await cmdSeed(io)
      break
    case 'create-table':
      await cmdCreateTable(io, flags)
      break
    case 'create-person':
      await cmdCreatePerson(io, positional, flags)
      break
    case 'set-password':
      await cmdSetPassword(io, rest)
      break
    case 'create-service-account':
      await cmdCreateServiceAccount(io, positional, flags)
      break
    case 'issue-token':
      await cmdIssueToken(io, positional, flags)
      break
    case 'list-tokens':
      await cmdListTokens(io, positional)
      break
    case 'revoke-token':
      await cmdRevokeToken(io, positional)
      break
    case 'migrate:rehearse':
      return cmdMigrateRehearse(rest)
    case 'boot-check': {
      // Read-only. Exactly these, with the target's real variables:
      //  1. the server's start-up refusal (index.ts): the variable registry
      //     (env.ts) — a missing required variable, or a switch on that only
      //     development, test, dev or staging may have;
      //  2. the release preflight (release-preflight.ts): the same registry
      //     with the settings-dependent variables, the database's environment
      //     stamp, its label for test mode, and the access configuration;
      //  3. (both) every installed, enabled app ships in this image (#642).
      const { assertServerStart } = await import('./env')
      const { delegatedTestMode } = await import('./delegated-login')
      const { config } = await import('./config')
      const { installedAppsAtStart, settingsRequirements } = await import('./release-preflight')
      for (const line of assertServerStart(undefined, await settingsRequirements())) if (line.startsWith('WARNING')) io.out(`boot-check: ${line}`)
      // #642 (E7): the server's start refuses without an installed app's version.
      for (const line of await installedAppsAtStart()) io.out(`boot-check: ${line}`)
      io.out(`boot-check: environment ${config.environment}; test mode ${delegatedTestMode() ? 'on' : 'off'}; the server will start`)
      const { preflightRelease } = await import('./release-preflight')
      for (const line of await preflightRelease()) io.out(`boot-check: release preflight — ${line}`)
      break
    }
    case 'mail:test': {
      const [to] = positional
      if (!to) throw new Error('usage: cli mail:test <to>')
      const { readSmtpConfig, sendTestEmail, MailDeliveryError } = await import('./email')
      const smtp = readSmtpConfig()
      try {
        await sendTestEmail(to)
      } catch (err) {
        // The server's own reply says why (a 421 names the command it
        // refused). Every address in it is masked (a relay may echo any
        // envelope address, however the recipient was written), and so are
        // the credentials.
        if (err instanceof MailDeliveryError && err.serverReply) {
          let reply = err.serverReply
          if (smtp?.password) reply = reply.split(smtp.password).join('[password]')
          reply = reply.replace(/[^\s<>()\[\],;:"']+@[^\s<>()\[\],;:"']+/g, '[address]')
          io.err(`mail:test: server reply: ${reply}`)
        }
        throw err
      }
      // The recipient is not echoed: the operator typed it, and output may be
      // captured in deploy logs.
      io.out(smtp ? `mail:test: sent a test message via SMTP ${smtp.host}:${smtp.port}` : 'mail:test: SMTP_HOST is unset; the test message went to the Email Sink')
      break
    }
    case 'install-app':
      await cmdInstallApp(io, positional)
      break
    case 'repin-apps':
      await (await import('./deploy-instance')).repinChangedApps(io)
      break
    case 'settings:set':
      await cmdSettingsSet(io, positional, flags)
      break
    case 'settings:apply':
      await cmdSettingsApply(io, flags)
      break
    case 'settings:variables':
      await cmdSettingsVariables(io, positional, flags)
      break
    case 'settings:compare':
      return cmdSettingsCompare(io, positional)
    case 'settings:export':
      await cmdSettingsExport(io, flags)
      break
    case 'seed-pack': {
      const [verb, name] = positional
      if (verb !== 'apply' || !name) throw new Error('usage: cli seed-pack apply <name>')
      const { applySeedPack } = await import('./seed-packs')
      const r = await applySeedPack(name)
      io.out(`seed pack ${name}: added ${r.added.join(', ') || 'none'}; kept ${r.kept.join(', ') || 'none'}; sign-in methods linked ${r.methodsLinked.join(', ') || 'none'}; people_review ${r.peopleReview}`)
      break
    }
    case 'roster:link': {
      const [method] = positional
      if (!method) throw new Error('usage: cli roster:link <method> [--apply]')
      const { formatRosterLink, planRosterLink, runRosterLink } = await import('./roster-link')
      if (!rest.includes('--apply')) {
        io.out(formatRosterLink(await planRosterLink(method)))
        io.out('roster link: dry run; nothing was changed')
        break
      }
      const { assertDatabaseEnvironment } = await import('./db-environment')
      await assertDatabaseEnvironment()
      const run = await runRosterLink(method)
      io.out(formatRosterLink(run.plan, run))
      break
    }
    case 'motherduck:umbrella': {
      const { fileReviewTicketsUnderUmbrella, formatUmbrellaFiling } = await import('./motherduck-accounts')
      // Tickets' actions run in this process: load the apps as the server's boot does, delivered copies included.
      const { discoverAppLibrary } = await import('./app-library')
      const { appPathsFromEnvironment } = await import('./app-delivery')
      const { loadInstalledApps } = await import('./apps')
      await discoverAppLibrary(appPathsFromEnvironment())
      await loadInstalledApps()
      const apply = rest.includes('--apply')
      if (apply) {
        const { assertDatabaseEnvironment } = await import('./db-environment')
        await assertDatabaseEnvironment()
      }
      io.out(formatUmbrellaFiling(await fileReviewTicketsUnderUmbrella(apply), apply))
      break
    }
    case 'leavers:check': {
      const { formatLeaverPlan, formatSummaryDelivery, planLeaverCheck, runLeaverCheck } = await import('./leaver-check')
      if (!rest.includes('--apply')) {
        if (flags.accept !== undefined) throw new Error('--accept only means something with --apply')
        io.out(formatLeaverPlan(await planLeaverCheck()))
        io.out('leaver check: dry run; nothing was changed')
        break
      }
      // A bare --accept parses as `true`; Number(true) is 1, so demand digits.
      if (flags.accept !== undefined && !(typeof flags.accept === 'string' && /^[1-9]\d*$/.test(flags.accept)))
        throw new Error('--accept takes the number of people the dry run reported')
      const accept = flags.accept === undefined ? undefined : Number(flags.accept)
      const { assertDatabaseEnvironment } = await import('./db-environment')
      await assertDatabaseEnvironment()
      const run = await runLeaverCheck({ acceptCount: accept })
      io.out(formatLeaverPlan(run.plan, { applied: run.disabled }))
      io.out(formatSummaryDelivery(run))
      break
    }
    case 'console':
      await cmdConsole(io)
      break
    default:
      io.out('usage: cli <migrate|seed|install-app|repin-apps|create-table|create-person|set-password|create-service-account|issue-token|list-tokens|revoke-token|migrate:rehearse|leavers:check|roster:link|motherduck:umbrella|settings:set|settings:apply|settings:export|settings:variables|settings:compare|mail:test|seed-pack|boot-check|console> [...]')
      return cmd ? 1 : 0
  }
  return 0
}

// Run as a process (`tsx src/cli.ts …`), not when imported by a test.
/* v8 ignore next 6 -- entry-point guard; proven by the subprocess test in test/cli.test.ts */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await main(process.argv.slice(2))
  await sql.end().catch(() => {})
  process.exitCode = code
  if (code !== 0) process.exit(code)
}
