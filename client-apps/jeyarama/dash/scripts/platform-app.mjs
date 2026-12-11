// The app folder the platform tests load: a disposable copy of what an image
// ships (package.json, featherbase.json, dist), so a test that installs an
// older version beside it, or a coverage build that rewrites dist/server.mjs,
// never touches the real folder. Removed when the run ends.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const app = fileURLToPath(new URL('../', import.meta.url))

/** The copy's folder. With `coverage`, its server bundle carries the original sources' counters. */
export function platformApp({ coverage = false } = {}) {
  // A worker inherits the coordinator's copy; only the coordinator makes one.
  if (process.env.DASH_DIR) return process.env.DASH_DIR
  if (!existsSync(resolve(app, 'dist/server.mjs'))) throw new Error('Build the app first: npm run build')
  const run = resolve(app, 'node_modules', `.dash-platform-${process.pid}`)
  const copy = resolve(run, 'app')
  mkdirSync(copy, { recursive: true })
  process.on('exit', () => rmSync(run, { recursive: true, force: true }))
  for (const file of ['package.json', 'featherbase.json', 'dist']) cpSync(resolve(app, file), resolve(copy, file), { recursive: true })
  // Instrument the original modules before bundling, only in the copy.
  if (coverage) execFileSync(process.execPath, [resolve(app, 'scripts/build-backend-coverage.mjs'), resolve(copy, 'dist/server.mjs')], { stdio: 'inherit' })
  process.env.DASH_DIR = copy
  return copy
}
