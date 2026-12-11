#!/usr/bin/env node
/**
 * Packs the packages an app depends on by name into tarballs, so an app in
 * another repository installs them without a platform checkout (#1538):
 *
 *   node tools/pack-app-packages.mjs <output folder>
 *
 *   <output>/featherbase-shop-floor.tgz   @featherbase/shop-floor   the UI
 *   <output>/featherbase-app-sdk.tgz      @featherbase/app-sdk      routes, shapes, server types
 *   <output>/featherbase-app-test-kit.tgz @featherbase/app-test-kit the real server for an app's platform tests
 *   <output>/tickets.tgz                  tickets                   Tickets' contract for other apps
 *
 * It needs only Node and npm: no install, no git, so it runs on the source of
 * one commit as downloaded. The tarball names carry no version, so an app's
 * package.json names the same file whatever commit the platform is pinned at.
 * A tarball's bytes depend only on the package's files: the same source packs
 * to the same checksum on any machine, so an app's lockfile changes when what
 * it depends on changed, and only then.
 *
 * The packages ship TypeScript source, as they do inside the repository: the
 * app's own compiler and bundler build them. `shared` and `server` are workspace
 * packages with no name of their own outside, so each tarball that uses one
 * carries it inside (bundleDependencies) and lists what it needs.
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
  { folder: 'packages/app-test-kit', tarball: 'featherbase-app-test-kit.tgz' },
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

/**
 * The workspace packages that have no name outside this repository. A packed
 * package that depends on one carries it inside. The test kit carries the
 * server itself: an app's platform tests run the platform's own code.
 */
export const WORKSPACE = {
  shared: { folder: 'packages/shared', ships: shipsFile },
  server: {
    folder: 'apps/server',
    // What runs the server, and its test harness; not its own tests or their fixtures.
    ships: (file) => (/^(src|migrations|seeds)\//.test(file) && shipsFile(file)) || (/^test\/[^/]+\.ts$/.test(file) && !/\.test\.ts$/.test(file)),
  },
}

const workspaceDeps = (pkg) => Object.entries(pkg.dependencies ?? {}).filter(([, spec]) => String(spec).startsWith('workspace:')).map(([name]) => name)

/** The workspace packages a package carries, itself excluded, deepest included. `workspace`: name -> package.json. */
export function carried(pkg, workspace) {
  const names = new Set()
  const visit = (from) => { for (const name of workspaceDeps(from)) if (!names.has(name)) { names.add(name); visit(workspace[name]) } }
  visit(pkg)
  return [...names].sort()
}

/** The package.json a tarball holds. `workspace`: the workspace packages' own package.json, by name. */
export function packedManifest(pkg, workspace) {
  const { private: _private, devDependencies: _dev, scripts: _scripts, files: _files, featherbase: _manifest, engines: _engines, ...kept } = pkg
  if (isApp(pkg)) {
    // Another app imports only what `exports` names, as source: nothing to install.
    delete kept.dependencies
    delete kept.peerDependencies
  } else {
    const inside = carried(pkg, workspace)
    if (inside.length) {
      // What the carried packages need from the registry is installed with this one.
      const needs = Object.assign({}, ...inside.map((name) => workspace[name].dependencies), kept.dependencies)
      kept.dependencies = sorted({ ...needs, ...Object.fromEntries(inside.map((name) => [name, '*'])) })
      kept.bundleDependencies = inside
    }
  }
  return kept
}

const sorted = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)))

const SKIPPED_FOLDERS = /^(node_modules|dist|coverage|storage)$/

function walk(folder, ships = shipsFile, prefix = '') {
  return readdirSync(path.join(folder, prefix), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(prefix, entry.name)
    if (entry.isDirectory()) return SKIPPED_FOLDERS.test(entry.name) ? [] : walk(folder, ships, file)
    return ships(file) ? [file] : []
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

export function pack(output) {
  mkdirSync(output, { recursive: true })
  const workspace = Object.fromEntries(Object.entries(WORKSPACE).map(([name, { folder }]) => [name, readJson(path.join(root, folder, 'package.json'))]))
  const staging = mkdtempSync(path.join(tmpdir(), 'featherbase-pack-'))
  const packed = []
  try {
    for (const { folder, tarball } of APP_PACKAGES) {
      const source = path.join(root, folder)
      const pkg = readJson(path.join(source, 'package.json'))
      const stage = path.join(staging, 'stage', tarball.replace(/\.tgz$/, ''))
      const manifest = packedManifest(pkg, workspace)
      copyFiles(source, stage, isApp(pkg) ? contractFiles(pkg) : walk(source).filter((file) => file !== 'package.json'))
      writeJson(path.join(stage, 'package.json'), manifest)
      for (const name of manifest.bundleDependencies ?? []) {
        const from = path.join(root, WORKSPACE[name].folder)
        const inside = path.join(stage, 'node_modules', name)
        const own = workspace[name]
        copyFiles(from, inside, walk(from, WORKSPACE[name].ships).filter((file) => file !== 'package.json'))
        // Its registry dependencies are the carrying package's; a carried sibling is found beside it.
        writeJson(path.join(inside, 'package.json'), { name: own.name, version: '0.0.0', type: own.type, main: own.main })
      }
      // npm writes the tarball the same way every time (fixed file times).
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
