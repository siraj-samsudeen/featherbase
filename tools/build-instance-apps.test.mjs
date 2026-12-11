import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { copyShipped, instanceInClientFolder } from './build-instance-apps.mjs'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'instance-apps-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('an image holds only what an app ships, in a folder per version', (t) => {
  const dir = scratch(t)
  const app = join(dir, 'app')
  mkdirSync(join(app, 'dist'), { recursive: true })
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: '@x/board', version: '1.2.3' }))
  writeFileSync(join(app, 'featherbase.json'), JSON.stringify({ name: 'board' }))
  writeFileSync(join(app, 'dist/server.mjs'), '')
  writeFileSync(join(app, 'README.md'), 'not shipped')
  mkdirSync(join(app, 'src'))
  const { name, version, target } = copyShipped(app, join(dir, 'out'))
  assert.deepEqual([name, version], ['board', '1.2.3'])
  assert.equal(target, join(dir, 'out/instance-apps/board-1.2.3'))
  assert.ok(existsSync(join(target, 'dist/server.mjs')))
  assert.ok(!existsSync(join(target, 'README.md')))
  assert.ok(!existsSync(join(target, 'src')))
})


test('in a client\'s own repository, its apps are found there and the platform\'s example apps in the platform', (t) => {
  const dir = scratch(t)
  const repo = join(dir, 'acme-apps')
  const platform = join(dir, 'platform')
  for (const app of [join(repo, 'board'), join(platform, 'example-apps/tickets')]) {
    mkdirSync(app, { recursive: true })
    writeFileSync(join(app, 'featherbase.json'), JSON.stringify({ name: app.split('/').at(-1) }))
  }
  mkdirSync(join(repo, 'instances/main'), { recursive: true })
  writeFileSync(join(repo, 'instances/main/instance.json'), JSON.stringify({ apps: ['client-apps/acme/board', 'example-apps/tickets'] }))
  const instance = instanceInClientFolder('acme/main', repo, platform)
  assert.deepEqual(instance.apps.map((app) => [app.name, app.root]), [['board', join(repo, 'board')], ['tickets', join(platform, 'example-apps/tickets')]])
  assert.equal(instance.folder, join(repo, 'instances/main'))
  assert.equal(instance.shippedAs, join('client-apps', 'acme', 'instances', 'main'))
})

test('an instance or an app that is not there is named', (t) => {
  const dir = scratch(t)
  mkdirSync(join(dir, 'instances/main'), { recursive: true })
  writeFileSync(join(dir, 'instances/main/instance.json'), JSON.stringify({ apps: ['client-apps/acme/board'] }))
  assert.throws(() => instanceInClientFolder('acme/other', dir, dir), /No instance "acme\/other" in/)
  assert.throws(() => instanceInClientFolder('acme/main', dir, dir), /lists client-apps\/acme\/board, which has no featherbase.json/)
})
