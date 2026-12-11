// #1552: a deploy says what `featherbase validate` says of the instance it is
// about to deploy, measured from the apps as installed. Shown, never refused.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, vi } from 'vitest'
import { sql } from '../src/db'
import { showWhatNeedsAnOwner } from '../src/deploy-instance'
import { test } from './pg-test'

const fixture = join(dirname(fileURLToPath(import.meta.url)), '../../../test-apps/fixtures/validate')
// An image: the instance's folder under client-apps, its apps where the build put them.
const image = mkdtempSync(join(tmpdir(), 'featherbase-deploy-validate-'))
mkdirSync(join(image, 'client-apps/made-up/instances'), { recursive: true })
cpSync(join(fixture, 'instances/main'), join(image, 'client-apps/made-up/instances/main'), { recursive: true })
cpSync(join(fixture, 'apps'), join(image, 'instance-apps'), { recursive: true })
afterAll(() => rmSync(image, { recursive: true, force: true }))
afterEach(() => vi.unstubAllEnvs())

async function shown(opts: { installed?: Map<string, unknown> } = {}) {
  const lines: string[] = []
  await showWhatNeedsAnOwner('made-up/main', { out: (line: string) => { lines.push(line) }, err: (line: string) => { lines.push(line) } } as never, { root: image, ...opts })
  return lines.join('\n')
}

describe('what a deploy shows before it changes the instance', () => {
  test('apps that are not installed yet are new apps, summed up by role', async () => {
    vi.stubEnv('FEATHERBASE_APP_PATHS', JSON.stringify([`${join(image, 'instance-apps')}/*`]))
    const text = await shown()
    expect(text).toContain('validate: this deploy changes 4 things that need an owner (shown, not refused):')
    expect(text).toContain('instance-apps/stock: new app: Stock Keeper may read, create, update on stock.bin')
  })

  test('an installed app is measured from what is installed', async () => {
    vi.stubEnv('FEATHERBASE_APP_PATHS', JSON.stringify([join(image, 'instance-apps/shelf'), join(image, 'instance-apps/stock')]))
    const stock = JSON.parse(readFileSync(join(image, 'instance-apps/stock/featherbase.json'), 'utf8'))
    const shelf = JSON.parse(readFileSync(join(image, 'instance-apps/shelf/featherbase.json'), 'utf8'))
    expect(await shown({ installed: new Map([['stock', stock], ['shelf', shelf]]) })).toBe('validate: nothing in this deploy needs an owner')
    shelf.permissions.pop()
    expect(await shown({ installed: new Map([['stock', stock], ['shelf', shelf]]) })).toBe([
      'validate: this deploy changes one thing that needs an owner (shown, not refused):',
      '  - instance-apps/shelf: grant added: Shelf Clerk on stock.bin (read)',
    ].join('\n'))
  })

  test('with nothing passed in, the installed apps are read from the instance', async () => {
    vi.stubEnv('FEATHERBASE_APP_PATHS', JSON.stringify([join(image, 'instance-apps/shelf'), join(image, 'instance-apps/stock')]))
    for (const app of ['shelf', 'stock']) {
      const manifest = JSON.parse(readFileSync(join(image, `instance-apps/${app}/featherbase.json`), 'utf8'))
      await sql`insert into installed_app (name, manifest, enabled, runtime_package) values (${app}, ${sql.json(manifest)}, true, true)`
    }
    expect(await shown()).toBe('validate: nothing in this deploy needs an owner')
  })

  test('an error in the instance is shown too, and the deploy goes on', async () => {
    vi.stubEnv('FEATHERBASE_APP_PATHS', JSON.stringify([join(image, 'instance-apps/shelf'), join(image, 'instance-apps/stock'), join(image, 'instance-apps/gone')]))
    expect(await shown({ installed: new Map() })).toContain('validate: instance-apps/gone: No such folder')
  })

  test('what it cannot check never stops the deploy', async () => {
    vi.stubEnv('FEATHERBASE_APP_PATHS', 'not json')
    expect(await shown()).toMatch(/^validate: the instance could not be checked \(.*\); the deploy goes on$/)
  })
})
