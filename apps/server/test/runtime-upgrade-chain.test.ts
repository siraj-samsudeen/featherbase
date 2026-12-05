// #1465: every Jeyarama app upgrades from the version production is promoted from (release/jeyarama-dash-prod) to
// this branch's, through the checks an instance's upgrade makes on the two declarations (checkUpgradeDeclarations):
// the version moves forward, the migration history continues from the released version, the steps replay the
// released Tables into this branch's, and every new grant is one an upgrade may apply. Forecasting 0.17.0 declared
// a grant on Comment, a platform Table, and production refused it (#1467); this fails here first.
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkUpgradeDeclarations, parseManifest, type DeclaredVersion } from '../src/runtime-packages'
import { migrationLedger } from '../src/runtime-migrations'

const ROOT = resolve(__dirname, '../../..')
const RELEASE = 'release/jeyarama-dash-prod'
const REF = `refs/remotes/origin/${RELEASE}`
const APPS = readdirSync(resolve(ROOT, 'client-apps/jeyarama'), { withFileTypes: true })
  .filter(d => d.isDirectory() && existsSync(resolve(ROOT, 'client-apps/jeyarama', d.name, 'featherbase.json'))).map(d => d.name).sort()

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
/** The release branch as origin has it now; CI's checkout carries only the branch under test, so it is fetched. */
function releaseRef() {
  try { git('fetch', '--quiet', '--depth=1', 'origin', `+refs/heads/${RELEASE}:${REF}`) } catch { /* offline: the last fetched copy */ }
  git('rev-parse', '--verify', '--quiet', REF)
  return REF
}
const declared = (pkg: { name: string; version: string }, manifest: unknown): DeclaredVersion =>
  ({ version: pkg.version, manifest: parseManifest(manifest), packageName: pkg.name })
const here = (app: string) => declared(JSON.parse(readFileSync(resolve(ROOT, 'client-apps/jeyarama', app, 'package.json'), 'utf8')),
  JSON.parse(readFileSync(resolve(ROOT, 'client-apps/jeyarama', app, 'featherbase.json'), 'utf8')))

describe('every Jeyarama app upgrades from its released version (#1465)', () => {
  const ref = releaseRef()
  it('finds the apps', () => expect(APPS).toEqual(expect.arrayContaining(['dash', 'equipment', 'forecasting'])))
  for (const app of APPS) {
    it(`${app}: from ${RELEASE} to this branch, as an instance's upgrade checks it`, () => {
      let released: DeclaredVersion
      try {
        released = declared(JSON.parse(git('show', `${ref}:client-apps/jeyarama/${app}/package.json`)), JSON.parse(git('show', `${ref}:client-apps/jeyarama/${app}/featherbase.json`)))
      } catch {
        return // not released yet: an instance installs it, never upgrades
      }
      const target = here(app)
      // the same version must be the same declaration: an instance running it would find the files changed
      if (target.version === released.version) return expect(target.manifest).toEqual(released.manifest)
      expect(() => checkUpgradeDeclarations(released.manifest.name, released, target, migrationLedger(released.manifest.migrations))).not.toThrow()
    })
  }
})

// #1523: an upgrade applies a grant on a platform Table too (production refused Forecasting 0.17.0 for one).
describe('an upgrade grants what its version declares', () => {
  it('applies a grant on a platform Table', () => {
    const prior = here('forecasting')
    const manifest = { ...prior.manifest, migrations: [...prior.manifest.migrations, { id: 'comment_grant', fromVersion: prior.version, toVersion: '99.0.0', operations: [] }],
      permissions: [...prior.manifest.permissions, { table: 'Comment', role: 'Forecasting Member', can_read: true, can_create: true }] }
    const target = { ...prior, version: '99.0.0', manifest: parseManifest(manifest) }
    expect(() => checkUpgradeDeclarations('forecasting', prior, target, migrationLedger(prior.manifest.migrations))).not.toThrow()
  })

  it('still refuses a version from another package', () => {
    const prior = here('forecasting')
    const manifest = { ...prior.manifest, migrations: [...prior.manifest.migrations, { id: 'same_code', fromVersion: prior.version, toVersion: '99.0.0', operations: [] }] }
    const target = { ...prior, packageName: '@someone-else/forecasting', version: '99.0.0', manifest: parseManifest(manifest) }
    expect(() => checkUpgradeDeclarations('forecasting', prior, target, migrationLedger(prior.manifest.migrations))).toThrow('Package identity changes are unsupported')
  })
})

// #1505: an app's declared rows ride the same checks. From the version production runs, a version that declares
// rows on its own Table through a step upgrades; one whose rows appear without a step is refused, as an undeclared
// column is. Forecasting's reason list (#1500) is the first such declaration.
describe('declared reference rows upgrade from the released version (#1505)', () => {
  const ref = releaseRef()
  const released = () => declared(JSON.parse(git('show', `${ref}:client-apps/jeyarama/forecasting/package.json`)),
    JSON.parse(git('show', `${ref}:client-apps/jeyarama/forecasting/featherbase.json`)))
  const withRows = (stepped: boolean) => {
    const prior = here('forecasting')
    const row = { row_id: 'weather', label: 'Weather', direction: 'both', used_in: 'both', status: 'official' }
    const manifest = structuredClone(prior.manifest) as unknown as { tables: { name: string; rows?: unknown[] }[]; migrations: unknown[] }
    manifest.tables.find(t => t.name === 'forecasting.reason')!.rows!.push(row)
    manifest.migrations.push({ id: 'weather_declared', fromVersion: prior.version, toVersion: '99.0.0',
      operations: stepped ? [{ kind: 'addRow', table: 'forecasting.reason', row }] : [] })
    return { ...prior, version: '99.0.0', manifest: parseManifest(manifest) }
  }
  it('upgrades when a step adds them', () => {
    const from = released()
    expect(() => checkUpgradeDeclarations('forecasting', from, withRows(true), migrationLedger(from.manifest.migrations))).not.toThrow()
  })
  it('refuses rows that appear without a step', () => {
    const from = released()
    expect(() => checkUpgradeDeclarations('forecasting', from, withRows(false), migrationLedger(from.manifest.migrations)))
      .toThrow('Unsupported destructive or undeclared schema change')
  })
})
