import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_PACKAGES, carried, contractFiles, packedManifest, shipsFile, WORKSPACE } from './pack-app-packages.mjs'

const SCRIPT = fileURLToPath(new URL('./pack-app-packages.mjs', import.meta.url))
const root = path.resolve(path.dirname(SCRIPT), '..')
const shared = { name: 'shared', type: 'module', main: 'src/index.ts', dependencies: { zod: '^4.6.7' }, devDependencies: { vitest: '^5' } }
const server = { name: 'server', type: 'module', dependencies: { hono: '^4', shared: 'workspace:*' }, devDependencies: { vitest: '^5' } }
const workspace = { shared, server }

test('the packages an app may depend on are Shop Floor, the app SDK, the test kit and the Tickets contract', () => {
  assert.deepEqual(APP_PACKAGES.map((p) => [p.folder, p.tarball]), [
    ['packages/shop-floor', 'featherbase-shop-floor.tgz'],
    ['packages/app-sdk', 'featherbase-app-sdk.tgz'],
    ['packages/app-test-kit', 'featherbase-app-test-kit.tgz'],
    ['example-apps/tickets', 'tickets.tgz'],
  ])
})

test('a platform package is packed public, with `shared` carried inside it and shared\'s own dependencies added', () => {
  const packed = packedManifest({
    name: '@featherbase/shop-floor', version: '0.1.0', private: true, type: 'module',
    exports: { '.': './src/index.ts' },
    peerDependencies: { react: '^19.0.0' },
    dependencies: { 'lucide-react': '1.50.0', shared: 'workspace:*' },
    devDependencies: { '@types/react': '^19.0.0' },
  }, workspace)
  assert.deepEqual(packed, {
    name: '@featherbase/shop-floor', version: '0.1.0', type: 'module',
    exports: { '.': './src/index.ts' },
    peerDependencies: { react: '^19.0.0' },
    dependencies: { 'lucide-react': '1.50.0', shared: '*', zod: '^4.6.7' },
    bundleDependencies: ['shared'],
  })
})

test('a package that does not use `shared` carries nothing extra', () => {
  const packed = packedManifest({ name: 'x', version: '1.0.0', private: true, dependencies: { a: '1' } }, workspace)
  assert.deepEqual(packed, { name: 'x', version: '1.0.0', dependencies: { a: '1' } })
})

test('an app is packed as its contract only: its exports, no dependencies, no scripts', () => {
  const packed = packedManifest({
    name: 'tickets', version: '0.2.26', private: true, type: 'module', featherbase: 'featherbase.json', files: ['dist'],
    exports: { './report-feedback': './src/report-feedback.ts' },
    scripts: { build: 'vite build' }, dependencies: { react: '^19' }, devDependencies: { vite: '^8' },
  }, workspace)
  assert.deepEqual(packed, {
    name: 'tickets', version: '0.2.26', type: 'module',
    exports: { './report-feedback': './src/report-feedback.ts' },
  })
  assert.deepEqual(contractFiles({ exports: { './report-feedback': './src/report-feedback.ts', './x': { default: './src/x.ts' } } }), ['src/report-feedback.ts', 'src/x.ts'])
})

test('the test kit carries the server and, through it, shared, with what both need to run', () => {
  const kit = { name: '@featherbase/app-test-kit', version: '0.1.0', private: true, dependencies: { 'feather-testing-postgres': '0.4.0', server: 'workspace:*' }, peerDependencies: { vitest: '^5' } }
  assert.deepEqual(carried(kit, workspace), ['server', 'shared'])
  assert.deepEqual(packedManifest(kit, workspace), {
    name: '@featherbase/app-test-kit', version: '0.1.0',
    dependencies: { 'feather-testing-postgres': '0.4.0', hono: '^4', server: '*', shared: '*', zod: '^4.6.7' },
    peerDependencies: { vitest: '^5' },
    bundleDependencies: ['server', 'shared'],
  })
})

test('the server ships what runs it and its test harness, not its own tests', () => {
  const ships = WORKSPACE.server.ships
  for (const f of ['src/index.ts', 'src/sources/registry.ts', 'migrations/0001_x.sql', 'seeds/a.json', 'test/pg-test-shared.ts', 'test/global-setup.ts', 'test/fixtures.ts']) assert.ok(ships(f), f)
  for (const f of ['test/api.test.ts', 'test/scenarios/a.test.ts', 'test/import/a.csv', 'scripts/x.ts', 'Dockerfile', 'vitest.config.ts', 'storage/x', 'node_modules/a/b.js']) assert.ok(!ships(f), f)
})

test('source ships; tests, stories, installed modules and build output do not', () => {
  for (const f of ['src/index.ts', 'src/Button.tsx', 'src/styles.css', 'hierarchy/index.ts', 'look-kit/README.md', 'package.json']) assert.ok(shipsFile(f), f)
  for (const f of ['src/Button.stories.tsx', 'src/a.test.ts', 'test/a.test.ts', 'node_modules/x/index.js', 'dist/a.js', 'coverage/x', 'vitest.config.ts', 'tsconfig.json']) assert.ok(!shipsFile(f), f)
})

test('packing writes one tarball per package, the same bytes each time', { timeout: 120_000 }, () => {
  const out = mkdtempSync(path.join(tmpdir(), 'pack-app-packages-'))
  try {
    const pack = (dir) => { execFileSync('node', [SCRIPT, path.join(out, dir)], { cwd: root, stdio: 'pipe' }); return path.join(out, dir) }
    const first = pack('a')
    const second = pack('b')
    assert.deepEqual(readdirSync(first).sort(), ['featherbase-app-sdk.tgz', 'featherbase-app-test-kit.tgz', 'featherbase-shop-floor.tgz', 'tickets.tgz'])
    for (const name of readdirSync(first)) assert.ok(readFileSync(path.join(first, name)).equals(readFileSync(path.join(second, name))), `${name} differs between two runs`)
    const listed = execFileSync('tar', ['-tzf', path.join(first, 'featherbase-shop-floor.tgz')], { encoding: 'utf8' }).split('\n')
    assert.ok(listed.includes('package/src/index.ts'))
    assert.ok(listed.includes('package/node_modules/shared/src/index.ts'), 'shared is carried inside')
    assert.ok(!listed.some((f) => /\.stories\.|\.test\./.test(f)), 'no stories or tests')
    const kit = execFileSync('tar', ['-tzf', path.join(first, 'featherbase-app-test-kit.tgz')], { encoding: 'utf8' }).split('\n')
    for (const f of ['package/vitest.mjs', 'package/node_modules/server/src/index.ts', 'package/node_modules/server/test/pg-test-shared.ts', 'package/node_modules/shared/src/index.ts']) assert.ok(kit.includes(f), f)
    assert.ok(kit.some((f) => f.startsWith('package/node_modules/server/migrations/')), 'migrations')
    assert.deepEqual(execFileSync('tar', ['-tzf', path.join(first, 'tickets.tgz')], { encoding: 'utf8' }).split('\n').filter(Boolean).sort(), ['package/package.json', 'package/src/report-feedback.ts'])
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
