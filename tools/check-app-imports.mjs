#!/usr/bin/env node
/**
 * CI check: an app reaches nothing outside its own folder by a relative path
 * (#1538). What it uses from the platform, or from another app, it names as a
 * package: @featherbase/shop-floor, @featherbase/app-sdk, tickets
 * (tools/pack-app-packages.mjs lists them). That is what lets an app be built
 * in a repository of its own.
 *
 * An app is a folder under example-apps/, client-apps/ or test-apps/ holding a
 * package.json. In each of its tracked files this reads
 *   - source: every module specifier check-platform-imports reads, plus
 *     `vi.mock('…')` and its kin, `new URL('…', import.meta.url)` and
 *     `resolve(import.meta.dirname, '…')`;
 *   - stylesheets: `@import`, `@source`, `@reference`, `@config`, `@plugin`;
 *   - package.json: `file:` dependencies, which may name only a packed
 *     package's folder, and paths in scripts.
 * A reference fails when it is relative and resolves outside the app.
 *
 * It cannot see a path built from a variable (`resolve(checkout, 'apps/server/…')`).
 *
 * The references that still leave an app are its platform tests, which run
 * inside apps/server. tools/check-app-imports.baseline.json counts them per
 * file. A count may only go down: a new reference fails, and so does a count
 * left higher than the file now has, so the file is lowered in the same commit
 * that removes the reference.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_FOLDERS, specifiers } from './check-platform-imports.mjs'
import { APP_PACKAGES } from './pack-app-packages.mjs'

const BASELINE = 'tools/check-app-imports.baseline.json'
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const STYLE_FILE = /\.css$/

const posix = path.posix
const within = (folder, target) => target === folder || target.startsWith(`${folder}/`)

/** The app folders among tracked files: each outermost folder under APP_FOLDERS with a package.json. */
export function appRoots(files) {
  const roots = files
    .filter((f) => posix.basename(f) === 'package.json' && !f.includes('/node_modules/') && APP_FOLDERS.some((folder) => f.startsWith(`${folder}/`)))
    .map((f) => posix.dirname(f))
    .filter((dir) => !APP_FOLDERS.includes(dir))
    .sort()
  return roots.filter((dir) => !roots.some((other) => other !== dir && within(other, dir)))
}

export function ownerOf(file, roots) {
  return roots.find((root) => within(root, file))
}

const EXTRA_LOADERS = [
  // vi.mock('…'), vi.doMock, vi.unmock, vi.importActual, vi.importMock, vi.hoisted aside
  /\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*(?:<[^>]*>)?\(\s*(['"`])([^'"`\n]+)\1/g,
  // new URL('…', import.meta.url)
  /\bnew\s+URL\(\s*(['"`])([^'"`\n]+)\1\s*,\s*import\.meta\.url/g,
  // resolve(import.meta.dirname, '…'), join(__dirname, '…'): a path from the file's own folder
  /\b(?:resolve|join)\(\s*(?:import\.meta\.dirname|__dirname)\s*,\s*(['"`])([^'"`\n]+)\1/g,
]
const STYLE_LOADERS = [/@(?:import|source(?:\s+not)?|reference|config|plugin)\s+(?:url\(\s*)?(['"])([^'"\n]+)\1/g]

const lineAt = (text, index) => text.slice(0, index).split('\n').length

function matches(text, patterns) {
  const out = []
  for (const re of patterns) for (const m of text.matchAll(re)) out.push({ line: lineAt(text, m.index + m[0].lastIndexOf(m[2])), specifier: m[2] })
  return out
}

/** Every literal reference to another file or module in a file's text: [{ line, specifier }]. */
export function references(file, text) {
  const found = STYLE_FILE.test(file) ? matches(text, STYLE_LOADERS) : [...specifiers(text), ...matches(text, EXTRA_LOADERS)]
  const unique = new Map(found.map((r) => [`${r.line}:${r.specifier}`, r]))
  return [...unique.values()].sort((a, b) => a.line - b.line)
}

const PACKED_FOLDERS = new Set(APP_PACKAGES.map((p) => p.folder))

function manifestReferences(file, text) {
  const pkg = JSON.parse(text)
  const at = (needle) => { const i = text.indexOf(needle); return i < 0 ? 1 : lineAt(text, i) }
  const out = []
  for (const script of Object.values(pkg.scripts ?? {}))
    for (const m of String(script).matchAll(/(?:^|[\s='"])(\.\.?\/[^\s'"]+)/g)) out.push({ line: at(m[1]), specifier: m[1], target: m[1] })
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const spec of Object.values(pkg[field] ?? {})) {
      if (typeof spec !== 'string' || !/^(file|link):/.test(spec)) continue
      const target = spec.replace(/^(file|link):/, '')
      // The one path an app in this repository may hold: the folder of a packed package.
      if (PACKED_FOLDERS.has(posix.normalize(posix.join(posix.dirname(file), target)))) continue
      out.push({ line: at(spec), specifier: spec, target })
    }
  }
  return out
}

/** The references in one app file that leave the app: [{ line, specifier, target }]. */
export function leaks(file, text, app) {
  const refs = posix.basename(file) === 'package.json'
    ? manifestReferences(file, text)
    : references(file, text).filter((r) => r.specifier.startsWith('.')).map((r) => ({ ...r, target: r.specifier }))
  return refs
    .map((r) => ({ line: r.line, specifier: r.specifier, target: posix.normalize(posix.join(posix.dirname(file), r.target)) }))
    .filter((r) => !within(app, r.target))
}

/** What differs between the leaks counted now and the recorded ones: [{ file, kind, now, recorded }]. */
/** The recorded files whose client folder is in this checkout: a client's apps may have left for their own repository (#1570). */
export function recordedHere(baseline, root) {
  const clientGone = (file) => file.startsWith('client-apps/') && !fs.existsSync(path.join(root, ...file.split('/').slice(0, 2)))
  return Object.fromEntries(Object.entries(baseline).filter(([file]) => !clientGone(file)))
}

export function compare(counts, baseline) {
  const problems = []
  for (const file of [...new Set([...Object.keys(counts), ...Object.keys(baseline)])].sort()) {
    const now = counts[file] ?? 0
    const recorded = baseline[file] ?? 0
    if (now > recorded) problems.push({ file, kind: 'new', now, recorded })
    else if (now < recorded) problems.push({ file, kind: 'lower', now, recorded })
  }
  return problems
}

const scanned = (file) => (SOURCE_FILE.test(file) || STYLE_FILE.test(file) || posix.basename(file) === 'package.json') && !file.includes('/node_modules/')

function main() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean)
  const roots = appRoots(files)
  const found = {}
  let read = 0
  for (const file of files) {
    const app = ownerOf(file, roots)
    if (!app || !scanned(file)) continue
    let text
    try { text = fs.readFileSync(path.join(root, file), 'utf8') } catch { continue }
    read++
    let hits
    try { hits = leaks(file, text, app) } catch { continue /* a fixture package.json that does not parse names nothing */ }
    if (hits.length) found[file] = hits
  }
  const counts = Object.fromEntries(Object.entries(found).map(([file, hits]) => [file, hits.length]))
  if (process.argv.includes('--list')) {
    for (const [file, hits] of Object.entries(found)) for (const h of hits) console.log(`${file}:${h.line}  '${h.specifier}' -> ${h.target}`)
    return
  }
  const baseline = JSON.parse(fs.readFileSync(path.join(root, BASELINE), 'utf8')).files
  const problems = compare(counts, recordedHere(baseline, root))
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  if (problems.length) {
    console.error(`check-app-imports: ${problems.length} file(s) differ from ${BASELINE}:`)
    for (const p of problems) {
      if (p.kind === 'lower') console.error(`  ${p.file}: now ${p.now}, recorded ${p.recorded}. Lower it in ${BASELINE}${p.now ? '' : ' (remove the line)'}.`)
      else {
        console.error(`  ${p.file}: ${p.now} reference(s) leave the app, ${p.recorded} recorded:`)
        for (const h of found[p.file]) console.error(`    line ${h.line}  '${h.specifier}' -> ${h.target}`)
      }
    }
    console.error('\nAn app names what it uses from the platform or another app as a package')
    console.error(`(${APP_PACKAGES.map((p) => p.folder).join(', ')}). If the name it needs is missing, add it to`)
    console.error('packages/app-sdk/src/index.ts or to the owning package\'s exports. Do not raise a count.')
    process.exit(1)
  }
  console.log(`check-app-imports: ${read} files in ${roots.length} apps; ${total} recorded reference(s) in ${Object.keys(counts).length} test-harness file(s) still leave their app`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main()
