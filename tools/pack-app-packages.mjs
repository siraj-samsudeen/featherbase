#!/usr/bin/env node
/**
 * Packs the packages an app depends on by name into tarballs, so an app in
 * another repository installs them without a platform checkout (#1538):
 *
 *   node tools/pack-app-packages.mjs <output folder>
 *
 *   <output>/featherbase-shop-floor.tgz   @featherbase/shop-floor   the UI
 *   <output>/featherbase-app-sdk.tgz      @featherbase/app-sdk      routes, shapes, server types
 *   <output>/tickets.tgz                  tickets                   Tickets' contract for other apps
 *
 * It needs only Node and npm: no install, no git, so it runs on the source of
 * one commit as downloaded. The tarball names carry no version, so an app's
 * package.json names the same file whatever commit the platform is pinned at;
 * the commit is recorded inside, as `featherbaseCommit`.
 *
 * The packages ship TypeScript source, as they do inside the repository: the
 * app's own compiler and bundler build them. `shared` is a workspace package
 * with no name of its own outside, so each tarball that uses it carries it
 * inside (bundleDependencies) and lists what it needs (zod).
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** The whole surface: adding a package an app may depend on means adding it here. */
export const APP_PACKAGES = [
  { folder: 'packages/shop-floor', tarball: 'featherbase-shop-floor.tgz' },
  { folder: 'packages/app-sdk', tarball: 'featherbase-app-sdk.tgz' },
  { folder: 'example-apps/tickets', tarball: 'tickets.tgz' },
]

const NOT_SHIPPED = [/(^|\/)(node_modules|dist|coverage|test|e2e)\//, /\.(stories|test)\.[cm]?[jt]sx?$/, /(^|\/)(vitest|vite)\.[^/]*config\.[cm]?[jt]s$/, /(^|\/)tsconfig[^/]*\.json$/, /(^|\/)package-lock\.json$/]

/** Whether a file of a package, by its path inside the package, goes in the tarball. */
export function shipsFile(file) {
  return !NOT_SHIPPED.some((re) => re.test(file))
}

/** The files an app's `exports` name: its contract for other apps. */
export function contractFiles(pkg) {
  const targets = Object.values(pkg.exports ?? {}).flatMap((target) => (typeof target === 'string' ? [target] : Object.values(target)))
  return [...new Set(targets.map((target) => path.posix.normalize(target)))].sort()
}

const isApp = (pkg) => 'featherbase' in pkg

/** The package.json a tarball holds. `shared` is the workspace package's own package.json. */
export function packedManifest(pkg, shared, commit) {
  const { private: _private, devDependencies: _dev, scripts: _scripts, files: _files, featherbase: _manifest, engines: _engines, ...kept } = pkg
  if (isApp(pkg)) {
    // Another app imports only what `exports` names, as source: nothing to install.
    delete kept.dependencies
    delete kept.peerDependencies
  } else if (kept.dependencies?.shared) {
    kept.dependencies = sorted({ ...kept.dependencies, ...shared.dependencies, shared: '*' })
    kept.bundleDependencies = ['shared']
  }
  if (commit) kept.featherbaseCommit = commit
  return kept
}

const sorted = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

function walk(folder, prefix = '') {
  return readdirSync(path.join(folder, prefix), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) return shipsFile(`${file}/`) ? walk(folder, file) : []
    return shipsFile(file) ? [file] : []
  })
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

function copyFiles(from, to, files) {
  for (const file of files) {
    mkdirSync(path.dirname(path.join(to, file)), { recursive: true })
    cpSync(path.join(from, file), path.join(to, file))
  }
}

/** The commit being packed: the checkout's HEAD, or FEATHERBASE_SHA for a downloaded source tree. */
function commitOf() {
  if (process.env.FEATHERBASE_SHA) return process.env.FEATHERBASE_SHA
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return null }
}

export function pack(output, commit = commitOf()) {
  mkdirSync(output, { recursive: true })
  const sharedFolder = path.join(root, 'packages/shared')
  const shared = readJson(path.join(sharedFolder, 'package.json'))
  const staging = mkdtempSync(path.join(tmpdir(), 'featherbase-pack-'))
  const packed = []
  try {
    for (const { folder, tarball } of APP_PACKAGES) {
      const source = path.join(root, folder)
      const pkg = readJson(path.join(source, 'package.json'))
      const stage = path.join(staging, 'stage', tarball.replace(/\.tgz$/, ''))
      const manifest = packedManifest(pkg, shared, commit)
      copyFiles(source, stage, isApp(pkg) ? contractFiles(pkg) : walk(source).filter((file) => file !== 'package.json'))
      writeJson(path.join(stage, 'package.json'), manifest)
      if (manifest.bundleDependencies) {
        const inside = path.join(stage, 'node_modules/shared')
        copyFiles(sharedFolder, inside, walk(sharedFolder).filter((file) => file !== 'package.json'))
        writeJson(path.join(inside, 'package.json'), { name: shared.name, version: '0.0.0', type: shared.type, main: shared.main, dependencies: shared.dependencies })
      }
      // npm writes the tarball the same way every time (fixed file times), so an
      // app's lockfile keeps one checksum per platform commit.
      const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', staging], {
        cwd: stage, encoding: 'utf8', env: npmEnvironment(), shell: process.platform === 'win32',
      }))
      renameSync(path.join(staging, filename), path.join(output, tarball))
      packed.push({ name: manifest.name, tarball })
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return packed
}

// pnpm hands its settings to scripts as npm_config_* variables; npm warns about each (#692).
const npmEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)))

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [output] = process.argv.slice(2)
  if (!output) {
    console.error('usage: pack-app-packages.mjs <output folder>')
    process.exit(1)
  }
  if (!existsSync(path.join(root, 'packages/shared/package.json'))) throw new Error(`not a platform source tree: ${root}`)
  for (const { name, tarball } of pack(path.resolve(output))) console.log(`packed ${name} -> ${path.join(output, tarball)}`)
}
