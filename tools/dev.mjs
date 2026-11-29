#!/usr/bin/env node
// `pnpm dev`: start only Featherbase after pnpm install. A named instance
// explicitly builds/installs its apps. Needs Node, pnpm and local Postgres;
// safe to repeat. ./init.sh remains the separate boot-and-smoke path.
//
//   pnpm dev jeyarama/dash [--made-up-data] [--check] [--environment <section>]
//
// --made-up-data fills the local instance with the made-up data its instance.json
// declares ("madeUpData": a script), and gives each app a made-up value for every
// secret it declares, so a report can be seen with no warehouse. Local only.
// --check stops after proving the server answers and the apps are installed.
// --environment picks the settings file's section (default: local).
//
// Database work happens before the servers start: an install or an apply from
// another process would not reach a running server's in-memory caches.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const isWindows = process.platform === 'win32'
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

export class DevError extends Error {}

/** Every `<client>/<instance>` folder under client-apps. */
export function listInstances(base = root) {
  const clients = join(base, 'client-apps')
  if (!existsSync(clients)) return []
  return readdirSync(clients, { withFileTypes: true }).filter((c) => c.isDirectory()).flatMap((c) => {
    const folder = join(clients, c.name, 'instances')
    return existsSync(folder)
      ? readdirSync(folder, { withFileTypes: true })
          .filter((i) => i.isDirectory() && existsSync(join(folder, i.name, 'instance.json')))
          .map((i) => `${c.name}/${i.name}`)
      : []
  }).sort()
}

/** The instance a command names: its folder, settings file and apps. */
export function resolveInstance(name, base = root) {
  if (!name) return { name: 'Featherbase', apps: [], settingsFile: undefined }
  const known = listInstances(base)
  const example = `pnpm dev ${known[0] ?? '<client>/<instance>'}`
  if (!known.includes(name)) throw new DevError(`No instance "${name}". Name one of: ${known.join(', ') || '(none)'}, as in: ${example}`)
  const [client, instance] = name.split('/')
  const folder = join(base, 'client-apps', client, 'instances', instance)
  const declared = JSON.parse(readFileSync(join(folder, 'instance.json'), 'utf8'))
  if (!Array.isArray(declared.apps) || !declared.apps.length) throw new DevError(`${name}: instance.json lists no apps`)
  const apps = declared.apps.map((path) => {
    const appRoot = join(base, ...path.split('/'))
    const manifest = join(appRoot, 'featherbase.json')
    if (!existsSync(manifest)) throw new DevError(`${name}: instance.json lists ${path}, which has no featherbase.json`)
    const { name: appName, title, secrets } = JSON.parse(readFileSync(manifest, 'utf8'))
    return { path, root: appRoot, name: appName, title: title ?? appName, secrets: secrets ?? [] }
  })
  // Inside this repository: the file is data, and what it names gets run.
  const madeUpData = declared.madeUpData === undefined ? undefined : resolve(base, String(declared.madeUpData))
  if (madeUpData !== undefined && (relative(base, madeUpData).startsWith('..') || isAbsolute(relative(base, madeUpData)) || !existsSync(madeUpData)))
    throw new DevError(`${name}: instance.json's madeUpData names ${declared.madeUpData}, which is not a file in this repository`)
  return { name, client, instance, settingsFile: join(folder, 'instance-settings.json'), apps, madeUpData }
}

/** --made-up-data: what must hold before anything is touched. */
export function assertMadeUpDataAllowed(command, instance) {
  if (!command.madeUpData) return
  if (command.environment !== 'local')
    throw new DevError(`--made-up-data is for the local settings only, not --environment ${command.environment}.`)
  if (!instance.madeUpData) throw new DevError(`${instance.name} declares no made-up data ("madeUpData" in its instance.json).`)
}

/** A made-up value for every secret the apps declare. Always made up, even over
 *  a real one in .env.local: made-up data must never dial anything real. */
export function madeUpSecrets(apps) {
  const names = apps.flatMap((app) => app.secrets.map((secret) => (typeof secret === 'string' ? secret : secret.name)))
  return Object.fromEntries(names.map((name) => [name, `made-up-local-${name.toLowerCase()}`]))
}

/** The closing lines: what this local instance has, what it lacks, what next.
 *  `checks` are the health checks of the instance's apps that declare any setup. */
export function localStatus({ instance, checks, madeUpOutput }) {
  const setup = new Map(checks.filter((c) => c.key.startsWith('app-setup:')).map((c) => [c.key.slice('app-setup:'.length), c]))
  const lacking = instance.apps.filter((app) => setup.get(app.name)?.missing?.length)
  const lines = ['What this local instance has:']
  for (const app of instance.apps) {
    const missing = setup.get(app.name)?.missing ?? []
    lines.push(missing.length ? `  ${app.title}: installed, but NOT set up. It lacks ${missing.join(', ')}.` : `  ${app.title}: installed and set up.`)
  }
  if (madeUpOutput !== undefined) {
    lines.push('  Made-up data: yes. Nothing here is real.', '', ...madeUpOutput.trim().split(/\r?\n/))
    return lines
  }
  lines.push('  Real data: none. There is no warehouse on this machine.', '')
  if (!lacking.length) return lines
  if (instance.madeUpData) lines.push(`Next, to see it working with made-up data: press Ctrl-C, then run`, `  pnpm dev ${instance.name} --made-up-data`, 'Made-up data from an earlier run stays in the database, but needs that flag each time to show.')
  else lines.push('Next: set each missing secret in .env.local, and each setting in the instance settings file, then run this again.')
  return lines
}

/** Flags and the instance name. */
export function parseCommand(argv) {
  const out = { instance: undefined, check: false, madeUpData: false, environment: 'local' }
  const args = argv.filter((a) => a !== '--')
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check') out.check = true
    else if (args[i] === '--made-up-data') out.madeUpData = true
    else if (args[i] === '--environment') {
      out.environment = args[++i]
      if (!out.environment) throw new DevError('--environment takes a section of the settings file, such as dev')
    } else if (args[i].startsWith('--')) throw new DevError(`Unknown option ${args[i]}`)
    else if (out.instance) throw new DevError(`Name one instance, not "${out.instance}" and "${args[i]}"`)
    else out.instance = args[i]
  }
  return out
}

/** This command only ever targets a developer's own database and server. */
export function assertLocal(env) {
  for (const name of ['FEATHERBASE_ENV', 'NODE_ENV'])
    if (env[name] && env[name] !== 'development')
      throw new DevError(`${name} is "${env[name]}". pnpm dev is for development only: unset it.`)
  const { hostname } = new URL(env.DATABASE_URL)
  if (!loopbackHosts.has(hostname))
    throw new DevError(`DATABASE_URL points at ${hostname}. pnpm dev migrates and rewrites its database, so it only uses one on this machine.`)
}

/** How to create the login this command expects, where a default install lacks it. */
function loginHelp(platform) {
  if (platform === 'darwin') return 'A Homebrew install has no "postgres" user. Create it with: createuser -s postgres'
  if (platform === 'win32') return 'Use the password you gave the PostgreSQL installer.'
  return `Give the "postgres" user that password with: sudo -u postgres psql -c "ALTER USER postgres PASSWORD 'postgres'"`
}

/** What to tell someone whose Postgres won't answer. Never holds the password. */
export function postgresHelp(error, url, platform = process.platform) {
  const u = new URL(url)
  const at = `${u.hostname}:${u.port || 5432}`
  if (error.code === '28P01' || error.code === '28000')
    return `Postgres at ${at} refused user "${decodeURIComponent(u.username)}" and that password. ${loginHelp(platform)} Or set DATABASE_URL in .env.local to a login that works, for example postgres://YOUR_USER:YOUR_PASSWORD@127.0.0.1:5432/${u.pathname.slice(1)}`
  const start = platform === 'win32'
    ? 'On Windows, open Services and start "postgresql-x64-<version>", or install PostgreSQL from https://www.postgresql.org/download/windows/ (use the password postgres, or put your own in DATABASE_URL in .env.local).'
    : platform === 'darwin'
      ? 'On macOS: brew services start postgresql@18 (or your version).'
      : 'On Linux: sudo systemctl start postgresql.'
  return `Can't reach Postgres at ${at} (${error.code ?? error.message}). ${start} Then run this again. To use another server on this machine, set DATABASE_URL in .env.local.`
}

// ------------------------------------------------------------- running things

// Node refuses to spawn a .cmd without a shell, and npm and pnpm are .cmd files
// on Windows. Every argument given to these is a plain word or a relative path.
function runTool(command, args, options) {
  // One string on Windows: Node warns about separate arguments with a shell.
  const result = isWindows
    ? spawnSync([command, ...args].join(' '), { stdio: 'inherit', shell: true, ...options })
    : spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw new DevError(`Could not run ${command}: ${result.error.message}`)
  if (result.status !== 0) throw new DevError(`${command} ${args.join(' ')} failed (exit ${result.status})`)
}

// node directly, with no shell, so an absolute path may hold spaces.
export function serverCommand(env, ...args) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: join(root, 'apps/server'), env, stdio: 'inherit' })
  if (result.error) throw new DevError(`Could not run the server's CLI: ${result.error.message}`)
  if (result.status !== 0) throw new DevError(`Featherbase ${args[0]} failed (exit ${result.status}); see above`)
}

function step(text) {
  console.log(`\n==> ${text}`)
}

export function loadEnvLocal() {
  const file = join(root, '.env.local')
  if (!existsSync(file)) return
  // process.loadEnvFile leaves a variable already set alone, so a real one wins.
  // A blank line in the file (`SERVICE_ACCOUNT=`) must not count as a value either way.
  const before = new Set(Object.keys(process.env))
  process.loadEnvFile(file)
  for (const key of Object.keys(process.env)) if (!before.has(key) && process.env[key] === '') delete process.env[key]
}

/** npm's own environment, as tools/prepare-apps.mjs explains. */
function npmEnvironment(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^npm_config_/i.test(key)))
}

export function buildApp(app, env) {
  const npmEnv = npmEnvironment(env)
  const lock = join(app.root, 'package-lock.json')
  const installed = join(app.root, 'node_modules', '.package-lock.json')
  // .bin too: an install killed partway leaves the marker and an empty folder.
  if (existsSync(lock) && (!existsSync(installed) || !existsSync(join(app.root, 'node_modules', '.bin')) || statSync(installed).mtimeMs < statSync(lock).mtimeMs))
    runTool('npm', ['ci', '--ignore-scripts'], { cwd: app.root, env: npmEnv })
  runTool('npm', ['run', 'build'], { cwd: app.root, env: npmEnv })
}

async function ensureDatabase(env) {
  const { default: postgres } = createRequire(join(root, 'apps/server/package.json'))('postgres')
  const target = new URL(env.DATABASE_URL)
  const name = decodeURIComponent(target.pathname.slice(1))
  const admin = new URL(target)
  admin.pathname = '/postgres'
  const sql = postgres(admin.toString(), { max: 1, connect_timeout: 5, onnotice: () => {} })
  try {
    const [found] = await sql`select 1 from pg_database where datname = ${name}`
    if (found) console.log(`database ${name} exists`)
    else {
      await sql`create database ${sql(name)}`
      console.log(`created database ${name}`)
    }
  } catch (error) {
    throw new DevError(postgresHelp(error, env.DATABASE_URL))
  } finally {
    await sql.end({ timeout: 1 }).catch(() => {})
  }
}

function assertPortFree(port, variable) {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', () => fail(new DevError(`Port ${port} is in use. Stop whatever holds it, or set ${variable} to another port.`)))
    probe.listen(port, () => probe.close(() => done()))
  })
}

function startChild(label, script, args, cwd, env) {
  // Its own process group on macOS and Linux, so stopping it stops what it
  // started (tsx watch runs the server as a child).
  const child = spawn(process.execPath, [script, ...args], { cwd, env, stdio: ['ignore', 'inherit', 'inherit'], detached: !isWindows })
  child.label = label
  return child
}

const hasExited = (child) => child.exitCode !== null || child.signalCode !== null

/** Stop one child and all it started; resolves once it has gone. On macOS and
 *  Linux the child is asked first and given time: signalling its whole group at
 *  once kills helpers it is still talking to (vite's esbuild, mid-transform),
 *  and it prints "The service is no longer running". */
async function stopChild(child) {
  if (hasExited(child) || !child.pid) return
  const gone = new Promise((done) => child.once('exit', done))
  const signal = (pid) => {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* already gone */
    }
  }
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    await gone
    return
  }
  signal(child.pid)
  await Promise.race([gone, new Promise((done) => setTimeout(done, 3000).unref())])
  // Whatever it left behind, and the child itself if it didn't listen.
  signal(-child.pid)
  await Promise.race([gone, new Promise((done) => setTimeout(done, 2000).unref())])
}

/** The instance's own script, against the running server. Its output is shown
 *  last, where the developer is looking: it says who to sign in as. */
function runMadeUpData(instance, env) {
  // Not spawnSync: blocking here leaves this process's idle connections unread,
  // and the next fetch can then reuse one the server has already closed.
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['--import', 'tsx', instance.madeUpData], {
      cwd: join(root, 'apps/server'),
      env: { ...env, FEATHERBASE_API_URL: `http://127.0.0.1:${env.API_PORT}` },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk))
    child.once('error', (error) => fail(new DevError(`Could not run the made-up data script: ${error.message}`)))
    child.once('close', (code) => (code === 0 ? done(output) : fail(new DevError(`The made-up data script failed (exit ${code}); see above`))))
  })
}

/** Administrator's view of the checks, or nothing if it can't be had: this only
 *  adds to the closing lines, so it never fails a run that otherwise worked. */
async function healthChecks(env) {
  try {
    const api = `http://127.0.0.1:${env.API_PORT}`
    const login = await fetch(`${api}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usr: 'Administrator', pwd: 'admin' }) })
    if (!login.ok) return []
    const { token } = await login.json()
    const health = await fetch(`${api}/api/instance-health`, { headers: { authorization: `Bearer ${token}` } })
    return health.ok ? (await health.json()).checks : []
  } catch {
    return []
  }
}

async function waitForAnswer(url, what, seconds = 90) {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new DevError(`${what} did not answer at ${url} within ${seconds}s; see its output above`)
}

/** Where the server sends an address the user cannot open (packages/shared/src/unavailable-address.ts). */
const UNAVAILABLE_PATH = '/featherbase/unavailable'

/** --check: apps are active; pages obey the signed-in user's catalog access. */
export async function verify(instance, env) {
  const api = `http://127.0.0.1:${env.API_PORT}`
  const web = `http://localhost:${env.WEB_PORT}`
  const login = await fetch(`${api}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usr: 'Administrator', pwd: 'admin' }) })
  if (!login.ok) throw new DevError(`Signing in as Administrator failed (HTTP ${login.status})`)
  const { token } = await login.json()
  const listing = await fetch(`${api}/api/apps`, { headers: { authorization: `Bearer ${token}` } })
  if (!listing.ok) throw new DevError(`Listing apps failed (HTTP ${listing.status})`)
  const { installed } = await listing.json()
  const catalogResponse = await fetch(`${api}/api/app_catalog`, { headers: { authorization: `Bearer ${token}` } })
  if (!catalogResponse.ok) throw new DevError(`Reading app access failed (HTTP ${catalogResponse.status})`)
  const catalog = await catalogResponse.json()
  for (const app of instance.apps) {
    const installation = installed.find((row) => row.name === app.name)
    if (!installation) throw new DevError(`${app.name} is not installed`)
    if (!installation.active) throw new DevError(`${app.name} is installed but not active`)
    // Installation does not admit Administrator to an app's member-only pages.
    const admitted = catalog.some((entry) => entry.name === app.name)
    // Not followed: a user without access is sent to the shared "not available" page (#1328), which serves;
    // an app that takes access requests answers 403 with its own page (#955).
    const page = await fetch(`${web}/${app.name}/`, { headers: { authorization: `Bearer ${token}` }, redirect: 'manual' })
    const toUnavailable = page.status >= 300 && page.status < 400 && (page.headers.get('location') ?? '').startsWith(UNAVAILABLE_PATH)
    if (admitted ? !page.ok : !(page.status === 404 || page.status === 403 || toUnavailable))
      throw new DevError(`${web}/${app.name}/ answered HTTP ${page.status}; expected ${admitted ? 'a serving page' : 'the not available page for a user without app access'}`)
    console.log(admitted
      ? `check: ${app.name} is installed and its page serves`
      : `check: ${app.name} is installed and active; Administrator needs app access to open its page`)
  }
}

export function instanceEnvironment(instance = resolveInstance()) {
  loadEnvLocal()
  const env = {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL || `postgres://postgres:postgres@127.0.0.1:5432/${instance.client ? `fb_${instance.client}_${instance.instance}` : 'featherbase'}`,
    API_PORT: process.env.API_PORT || '8000',
    WEB_PORT: process.env.WEB_PORT || '5173',
    ...(instance.client ? {
      FEATHERBASE_INSTANCE: instance.name,
      FEATHERBASE_APP_PATHS: JSON.stringify(instance.apps.map((app) => app.root)),
    } : {}),
  }
  // postgres falls back to PGPORT when a supplied URL omits the port. Make
  // that selection explicit so upload identity and printed targets agree.
  const target = new URL(env.DATABASE_URL)
  // The driver lets these query keys override the authority/path (database
  // is also a startup parameter). Refuse before ANY command assigns uploads,
  // not just reset: another target must never write into a resettable folder.
  if (['host', 'port', 'database'].some((key) => target.searchParams.has(key)))
    throw new DevError('Refusing local command: DATABASE_URL routing query options are ambiguous. Put the host, port and database in the URL authority/path instead.')
  if (!target.port) target.port = env.PGPORT || '5432'
  env.DATABASE_URL = target.toString()
  env.PORT = env.API_PORT
  env.FILE_STORAGE_DIR = process.env.FILE_STORAGE_DIR || localStorageDirectory(env)
  return env
}

/** Database overrides select uploads too; passwords never become path names.
 * Loopback aliases name the same local server. The legacy shared root stays. */
function localStorageDirectory(env) {
  const target = new URL(env.DATABASE_URL)
  const host = loopbackHosts.has(target.hostname) ? 'local' : target.hostname
  const identity = JSON.stringify([host, target.port || '5432', decodeURIComponent(target.pathname.slice(1))])
  return join(root, 'apps/server/storage/instances', createHash('sha256').update(identity).digest('hex'))
}

/** Count without following links; neither a directory alias nor a nested
 * symlink establishes exclusive ownership of files outside this target. */
function resetFileCount(folder) {
  let parent = folder
  while (true) {
    if (existsSync(parent) && lstatSync(parent).isSymbolicLink()) throw new DevError(`Refusing reset: storage path is a symbolic link: ${parent}`)
    const next = dirname(parent)
    if (next === parent) break
    parent = next
  }
  if (!existsSync(folder)) return 0
  if (!lstatSync(folder).isDirectory()) throw new DevError(`Refusing reset: storage is not a directory: ${folder}`)
  return readdirSync(folder, { withFileTypes: true }).reduce((count, entry) => {
    if (entry.isSymbolicLink()) throw new DevError(`Refusing reset: storage contains a symbolic link: ${join(folder, entry.name)}`)
    return count + (entry.isDirectory() ? resetFileCount(join(folder, entry.name)) : 1)
  }, 0)
}

export async function resetInstance(instance, env, yes) {
  assertLocal(env)
  const target = new URL(env.DATABASE_URL)
  // postgres accepts routing options in URL query parameters; checking only
  // URL.hostname would not prove which server or database receives the DROP.
  if (target.search) throw new DevError('Refusing reset: DATABASE_URL query options can override the selected target. Use a plain local URL.')
  if (!['postgres:', 'postgresql:'].includes(target.protocol)) throw new DevError('Refusing reset: use a PostgreSQL DATABASE_URL.')
  const name = decodeURIComponent(target.pathname.slice(1))
  if (!name || ['postgres', 'template0', 'template1'].includes(name)) throw new DevError('Refusing reset: select a Featherbase development database, not a maintenance database.')
  const storage = localStorageDirectory(env)
  if (resolve(env.FILE_STORAGE_DIR) !== storage) throw new DevError(`Refusing reset: custom storage ownership is unknown. Expected isolated storage: ${storage}. Legacy/shared uploads are never deleted.`)
  const files = resetFileCount(storage)
  console.log(`Reset ${instance.name}: database ${name} on ${target.hostname}:${target.port || 5432}`)
  console.log(`Storage: ${storage} (${files} file${files === 1 ? '' : 's'})`)
  if (!yes) throw new DevError('Dry-run only; nothing changed. Repeat with --yes to delete this database and its isolated uploads.')

  const { default: postgres } = createRequire(join(root, 'apps/server/package.json'))('postgres')
  const adminUrl = new URL(target)
  adminUrl.pathname = '/postgres'
  const options = { max: 1, connect_timeout: 5, onnotice: () => {}, connection: { statement_timeout: 5000 } }
  const admin = postgres(adminUrl.toString(), options)
  const inspect = postgres(target.toString(), options)
  try {
    const [present] = await inspect`select to_regclass('featherbase.internal_metadata') is not null as present`
    const [stamp] = present.present ? await inspect`select value from featherbase.internal_metadata where key = 'environment'` : []
    if (stamp?.value !== 'development') throw new DevError(`Refusing reset: database ${name} must be recorded as development (found ${stamp?.value ?? 'no environment stamp'}).`)
    await inspect.end({ timeout: 1 })
    const connections = await admin`select pid, application_name from pg_stat_activity where datname = ${name}`
    if (connections.length) throw new DevError(`Refusing reset: stop the connected Featherbase server or other database process first: ${connections.map((c) => `PostgreSQL PID ${c.pid} (${c.application_name || 'unnamed client'})`).join(', ')}. Nothing was killed.`)
    // No FORCE: a new connection after inspection must prevent the drop too.
    await admin`drop database ${admin(name)}`
    rmSync(storage, { recursive: true, force: true })
  } catch (error) {
    if (error instanceof DevError) throw error
    throw new DevError(`Reset stopped for database ${name}: ${error.code ?? 'storage error'}. ${error.code === '55006' ? 'Stop connected processes and retry; uploads were not removed.' : 'Check the selected database and storage permissions; no setup was run.'}`)
  } finally {
    await inspect.end({ timeout: 1 }).catch(() => {})
    await admin.end({ timeout: 1 }).catch(() => {})
  }
  console.log('Selected database and isolated uploads removed. Legacy/shared uploads were left untouched.')
  console.log('Next: featherbase setup')
}

export async function prepareInstance(instance, env, environment = 'local') {
  assertLocal(env)
  const target = new URL(env.DATABASE_URL)
  step(`Preparing ${instance.name}: database ${decodeURIComponent(target.pathname.slice(1))} on ${target.hostname}:${target.port || 5432}`)
  console.log(`Uploads: ${env.FILE_STORAGE_DIR}. Legacy shared uploads are not moved or deleted; see README before reusing an existing database.`)
  for (const app of instance.apps) buildApp(app, env)
  await ensureDatabase(env)
  serverCommand(env, 'migrate')
  for (const app of instance.apps) serverCommand(env, 'install-app', app.name)
  if (instance.settingsFile) serverCommand(env, 'settings:apply', '--file', instance.settingsFile, '--environment', environment)
  console.log('Platform schema is up to date. Existing data and installed apps are preserved.')
  console.log('Next: featherbase start (or pnpm featherbase start from the checkout)')
}

export async function main(argv) {
  const command = parseCommand(argv)
  const instance = resolveInstance(command.instance)
  assertMadeUpDataAllowed(command, instance)
  // Never add the development sign-in provider to health or hosted operations.
  const env = { ...instanceEnvironment(instance), ALLOW_MOCK_OAUTH: '1' }
  if (command.madeUpData) Object.assign(env, madeUpSecrets(instance.apps))
  assertLocal(env)
  await assertPortFree(env.API_PORT, 'API_PORT')
  await assertPortFree(env.WEB_PORT, 'WEB_PORT')

  if (instance.client) {
    step('Installing checkout dependencies for the named instance')
    runTool('pnpm', ['install'], { cwd: root, env })
  }
  await prepareInstance(instance, env, command.environment)

  step('Starting the API and the web app')
  const server = join(root, 'apps/server')
  const web = join(root, 'apps/web')
  const children = [
    startChild('API', join(server, 'node_modules/tsx/dist/cli.mjs'), ['watch', 'src/index.ts'], server, env),
    startChild('web', join(web, 'node_modules/vite/bin/vite.js'), [], web, env),
  ]
  let stopping = false
  const stop = (code) => {
    if (stopping) return
    stopping = true
    // The web app first: it is what asks the API, and the page --check just
    // fetched can leave it transforming. Nothing is left running when this exits.
    const [api, webApp] = children
    stopChild(webApp).then(() => stopChild(api)).then(() => process.exit(code))
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(isWindows ? ['SIGBREAK'] : [])]) process.on(signal, () => stop(0))
  for (const child of children)
    child.once('exit', (code) => {
      if (stopping) return
      console.error(`!! the ${child.label} stopped (exit ${code}); stopping everything`)
      stop(1)
    })

  let madeUpOutput
  try {
    await waitForAnswer(`http://127.0.0.1:${env.API_PORT}/api/ping`, 'The API')
    await waitForAnswer(`http://localhost:${env.WEB_PORT}/`, 'The web app')
    if (command.madeUpData) {
      step('Filling it with made-up data')
      madeUpOutput = await runMadeUpData(instance, env)
    }
    if (command.check) {
      await verify(instance, env)
      console.log(`\n==> ${instance.name} check passed`)
      stop(0)
      return
    }
  } catch (error) {
    console.error(`!! ${error.message}${error.cause ? ` (${error.cause.code ?? error.cause.message})` : ''}`)
    stop(1)
    return
  }
  const checks = await healthChecks(env)
  const first = instance.apps[0]?.name
  console.log(`\n==> ${instance.name} is running. Ctrl-C stops it.`)
  console.log(`    Sign in:  http://localhost:${env.WEB_PORT}/featherbase/login  as Administrator / admin (development only)`)
  for (const app of instance.apps) console.log(`    ${app.name === first ? 'Open:    ' : 'Also:    '} http://localhost:${env.WEB_PORT}/${app.name}/`)
  if (checks.length) console.log(`\n${localStatus({ instance, checks, madeUpOutput }).map((line) => (line ? `    ${line}` : '')).join('\n')}`)
  else if (madeUpOutput) console.log(`\n${madeUpOutput.trim()}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`\n!! ${error instanceof DevError ? error.message : error.stack ?? error}`)
    process.exit(1)
  })
}
