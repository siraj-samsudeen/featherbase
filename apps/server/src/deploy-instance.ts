// #703: what a client instance's pre-deploy does after the release (migrations):
// on a dev instance only, re-pin an app whose files changed under the same
// version; then install its apps or upgrade them, and apply its settings.
// Anything that goes wrong throws, which fails the deploy, so the old deployment keeps serving.
// `pnpm dev` is the same path on a developer's machine.
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compareVersions } from './runtime-migrations'
import { grantWords } from './app-permission-format'
import type { CommandIO } from './command-io'
import { sql, withTransaction } from './db'
import { DEPLOY_LOCK_WAIT, instanceDeployOperation, type DeployLockWait } from './app-lifecycle'
import { storedEnvironment } from './db-environment'
import { currentEnvironment, readVariable } from './env'
import { describeAdoption } from './table-adoption'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const INSTANCE_NAME = /^[a-z0-9_-]+\/[a-z0-9_-]+$/

/** The settings file's section for each hosted environment: each hosted
 *  environment applies its own section, so one can differ from another (#1278:
 *  dev runs without the Microsoft secret that staging and production have). */
const SECTIONS: Record<string, string> = { dev: 'dev', staging: 'staging', production: 'prod' }

export function settingsSection(environment = currentEnvironment()): string {
  const section = SECTIONS[environment]
  if (!section)
    throw new Error(`FEATHERBASE_INSTANCE is set on a "${environment}" server. An instance deploys as dev, staging or production; on a developer's machine use pnpm dev.`)
  return section
}

/** The folder this image holds for the instance, and its settings file. */
export function instanceFolder(instance: string, root = REPO_ROOT) {
  const folder = INSTANCE_NAME.test(instance) ? join(root, 'client-apps', instance.split('/')[0], 'instances', instance.split('/')[1]) : ''
  const settingsFile = join(folder, 'instance-settings.json')
  if (!folder || !existsSync(settingsFile))
    throw new Error(`This image holds no instance "${instance}". Build it with the build argument FEATHERBASE_INSTANCE=${instance}, naming a folder under client-apps/<client>/instances/.`)
  return { folder, settingsFile }
}

/** A hosted instance follows its apps' files under the same version and
 *  declaration (#1178, D3): a code-only fix needs no new version. Both the
 *  server and the database must say which environment it is. */
export function followsAppFiles(environment: string, stamp: string | null): boolean {
  return Object.hasOwn(SECTIONS, environment) && stamp === environment
}

export function unshippedRefusal(name: string, version: string, reason: 'files' | 'manifest' | 'upgraded' | 'absent'): string {
  if (reason === 'manifest')
    return `App ${name} version ${version}: its manifest (featherbase.json) changed, but its version did not. Bump the version, with a migration from ${version}, and deploy again.`
  if (reason === 'files')
    return `App ${name} version ${version}: its files changed, but its version did not, and this server does not follow app files. Deploy it as dev, staging or production, or bump the version.`
  return `App ${name} version ${version} is installed and enabled, but this release does not ship it or a newer version. Add the app to the instance's instance.json, or disable it before releasing.`
}

/** Re-pin every installed, enabled app whose files changed under the same
 *  version and manifest. Throws, naming the app, for any other difference. */
export async function repinChangedApps(io: CommandIO): Promise<void> {
  const stamp = await storedEnvironment()
  const environment = currentEnvironment()
  if (stamp !== 'development' && !followsAppFiles(environment, stamp))
    throw new Error(`This is a "${environment}" server on a database labelled "${stamp ?? 'nothing'}". Re-pinning needs a server and database that agree on the environment.`)
  const { discoverPackages, repinToFolder, whyUnshipped } = await import('./runtime-packages')
  const { appLibraryPaths } = await import('./app-library')
  const paths = await appLibraryPaths(JSON.parse(readVariable('FEATHERBASE_APP_PATHS') ?? '[]') as string[])
  await discoverPackages(paths)
  const rows = await sql`select name, package_version, artifact_digest, manifest from installed_app
    where runtime_package and enabled and package_version is not null order by name`
  for (const row of rows) {
    const name = String(row.name)
    const outcome = await repinToFolder(name, true)
    if (outcome === 'different') {
      const reason = await whyUnshipped(row, paths)
      // #1178 (D4): a newer version replaces it; the upgrade step moves it on.
      if (reason !== 'upgraded') throw new Error(unshippedRefusal(name, String(row.package_version), reason))
    }
    if (outcome === 'repinned') io.out(`${name} ${String(row.package_version)}: its files changed; re-pinned to them`)
  }
}

/** Each app the image ships: installed if missing, upgraded if a newer version
 *  ships. Every step is safe to repeat after a failed deploy. */
async function installOrUpgradeApps(io: CommandIO) {
  const { availableRuntimeVersions, discoverPackages, previewAppUpgrade, upgradeApp, activateAppUpgrade } = await import('./runtime-packages')
  const { installApp } = await import('./apps')
  const failures = await discoverPackages(JSON.parse(readVariable('FEATHERBASE_APP_PATHS') ?? '[]') as string[])
  if (failures.length) throw new Error(failures.map((f) => `The app at ${f.path} was rejected: ${f.error}`).join('\n'))
  const shipped = availableRuntimeVersions()
  if (!shipped.length) throw new Error('This image ships no app. Check FEATHERBASE_APP_PATHS and instance.json.')
  for (const name of [...new Set(shipped.map((app) => app.name))]) {
    const [row] = await sql`select enabled, package_version, activation_pending from installed_app where name = ${name}`
    if (!row) {
      const { adopted } = await installApp(name)
      io.out(`installed ${name}`)
      // #1524: each Table it took over from the instance, as the activity log has it.
      for (const adoption of adopted) io.out(`  ${name} took over ${describeAdoption(adoption)}`)
      continue
    }
    if (!row.enabled) {
      io.out(`${name} is disabled; left as it is`)
      continue
    }
    const installed = String(row.package_version)
    if (row.activation_pending) {
      await activateAppUpgrade(name, installed)
      io.out(`activated ${name} ${installed}`)
    }
    const newest = shipped.filter((app) => app.name === name && compareVersions(app.version, installed) > 0).at(-1)
    if (!newest) {
      io.out(`${name} ${installed} is already installed`)
      continue
    }
    const plan = await previewAppUpgrade(name, newest.version)
    await upgradeApp(name, newest.version, plan.planId)
    await activateAppUpgrade(name, newest.version)
    io.out(`upgraded ${name} from ${installed} to ${newest.version}`)
    // #1169: access an upgrade gives is applied without review, so the deploy says what it gave.
    for (const change of plan.permissions)
      if ('grant' in change) io.out(`  ${name} gives ${grantWords(change.grant)}`)
  }
}

/** #1552: before the instance's apps and settings change, say what `featherbase
 *  validate` says of them: its errors, and what this deploy changes that needs
 *  an owner, measured from the apps as they are installed. Shown, never
 *  refused: installing has its own refusals, and a deploy is not where an
 *  owner is asked. Nothing here can fail the deploy. */
export async function showWhatNeedsAnOwner(instance: string, io: CommandIO,
  opts: { root?: string; installed?: Map<string, unknown> } = {}): Promise<void> {
  try {
    const { folder } = instanceFolder(instance, opts.root)
    const { readdirSync } = await import('node:fs')
    // `<folder>/*` is every app folder in it, as boot discovery takes it.
    const apps = (JSON.parse(readVariable('FEATHERBASE_APP_PATHS') ?? '[]') as string[]).flatMap((path) => path.endsWith('/*')
      ? readdirSync(path.slice(0, -2), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => join(path.slice(0, -2), e.name)).sort()
      : [path])
    const installed = opts.installed ?? new Map((await sql`select name, manifest from installed_app where runtime_package`).map((row) => [String(row.name), row.manifest as unknown]))
    const { ownerLines, validate } = await import('./validate')
    const report = await validate({
      paths: [folder, ...apps], cwd: opts.root ?? REPO_ROOT, instanceApps: apps,
      earlier: { label: 'what is installed', manifest: (app) => installed.get(app) },
    })
    for (const error of report.errors) io.out(`validate: ${error.where}: ${error.message}`)
    if (!report.needsOwner?.length) return io.out('validate: nothing in this deploy needs an owner')
    io.out(`validate: this deploy changes ${report.needsOwner.length === 1 ? 'one thing that needs' : `${report.needsOwner.length} things that need`} an owner (shown, not refused):`)
    for (const line of ownerLines(report)) io.out(line)
  } catch (err) {
    io.out(`validate: the instance could not be checked (${err instanceof Error ? err.message : String(err)}); the deploy goes on`)
  }
}

/** The instance's part of a deploy. Runs after the release, so the platform is
 *  migrated. All of it is one transaction: a failure anywhere leaves the apps and
 *  settings as they were, matching the deployment that is still serving. */
export async function deployInstance(instance: string, io: CommandIO, opts: { root?: string; lockWait?: DeployLockWait } = {}): Promise<void> {
  const section = settingsSection()
  const { settingsFile } = instanceFolder(instance, opts.root)
  // #943: the exclusive app lifecycle lock first, before the transaction holds
  // any row a live request may wait for. Taken mid-transaction instead (by
  // discovery or an install), it waited on a live job that waited on a row the
  // deploy had saved, and every /api request queued behind it.
  await instanceDeployOperation(() => withTransaction(async () => {
    // A lock wait, or a transaction left idle, fails the deploy instead of
    // holding locks the live server needs.
    await sql`set local lock_timeout = '60s'`
    await sql`set local idle_in_transaction_session_timeout = '5min'`
    // Held to the end, so two overlapping deploys take turns.
    await sql`select pg_advisory_xact_lock(hashtext('featherbase-instance-deploy'))`
    // Re-pin first (dev and production): an upgrade checks the installed version against
    // the files the image holds for it, which may have moved under it.
    if (followsAppFiles(currentEnvironment(), await storedEnvironment())) await repinChangedApps(io)
    await installOrUpgradeApps(io)
    const cli = await import('./cli')
    const code = await cli.main(['settings:apply', '--file', settingsFile, '--environment', section], io)
    if (code !== 0) throw new Error('the settings file was not applied; see above')
  }), opts.lockWait ?? DEPLOY_LOCK_WAIT, (line) => io.out(line))
}
