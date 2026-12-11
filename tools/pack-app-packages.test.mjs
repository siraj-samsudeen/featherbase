import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_PACKAGES, contractFiles, packedManifest, shipsFile } from './pack-app-packages.mjs'

const SCRIPT = fileURLToPath(new URL('./pack-app-packages.mjs', import.meta.url))
const root = path.resolve(path.dirname(SCRIPT), '..')
const shared = { name: 'shared', type: 'module', main: 'src/index.ts', dependencies: { zod: '^4.6.7' }, devDependencies: { vitest: '^5' } }

test('the packages an app may depend on are Shop Floor, the app SDK and the Tickets contract', () => {
  assert.deepEqual(APP_PACKAGES.map((p) => [p.folder, p.tarball]), [
    ['packages/shop-floor', 'featherbase-shop-floor.tgz'],
    ['packages/app-sdk', 'featherbase-app-sdk.tgz'],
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
  }, shared, 'abc1234')
  assert.deepEqual(packed, {
    name: '@featherbase/shop-floor', version: '0.1.0', type: 'module',
    exports: { '.': './src/index.ts' },
    peerDependencies: { react: '^19.0.0' },
    dependencies: { 'lucide-react': '1.50.0', shared: '*', zod: '^4.6.7' },
    bundleDependencies: ['shared'],
    featherbaseCommit: 'abc1234',
  })
})

test('a package that does not use `shared` carries nothing extra', () => {
  const packed = packedManifest({ name: 'x', version: '1.0.0', private: true, dependencies: { a: '1' } }, shared, null)
  assert.deepEqual(packed, { name: 'x', version: '1.0.0', dependencies: { a: '1' } })
})

test('an app is packed as its contract only: its exports, no dependencies, no scripts', () => {
  const packed = packedManifest({
    name: 'tickets', version: '0.2.26', private: true, type: 'module', featherbase: 'featherbase.json', files: ['dist'],
    exports: { './report-feedback': './src/report-feedback.ts' },
    scripts: { build: 'vite build' }, dependencies: { react: '^19' }, devDependencies: { vite: '^8' },
  }, shared, 'abc1234')
  assert.deepEqual(packed, {
    name: 'tickets', version: '0.2.26', type: 'module',
    exports: { './report-feedback': './src/report-feedback.ts' },
    featherbaseCommit: 'abc1234',
  })
  assert.deepEqual(contractFiles({ exports: { './report-feedback': './src/report-feedback.ts', './x': { default: './src/x.ts' } } }), ['src/report-feedback.ts', 'src/x.ts'])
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
    assert.deepEqual(readdirSync(first).sort(), ['featherbase-app-sdk.tgz', 'featherbase-shop-floor.tgz', 'tickets.tgz'])
    for (const name of readdirSync(first)) assert.ok(readFileSync(path.join(first, name)).equals(readFileSync(path.join(second, name))), `${name} differs between two runs`)
    const listed = execFileSync('tar', ['-tzf', path.join(first, 'featherbase-shop-floor.tgz')], { encoding: 'utf8' }).split('\n')
    assert.ok(listed.includes('package/src/index.ts'))
    assert.ok(listed.includes('package/node_modules/shared/src/index.ts'), 'shared is carried inside')
    assert.ok(!listed.some((f) => /\.stories\.|\.test\./.test(f)), 'no stories or tests')
    assert.deepEqual(execFileSync('tar', ['-tzf', path.join(first, 'tickets.tgz')], { encoding: 'utf8' }).split('\n').filter(Boolean).sort(), ['package/package.json', 'package/src/report-feedback.ts'])
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
