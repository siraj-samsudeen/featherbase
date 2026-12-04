// #1505: an app declares the fixed rows its code relies on, on its own Table.
// Install creates them; an upgrade adds, adopts, changes, retires and
// reactivates them through the normal save, as the app's own actor; Admin
// cannot change their declared fields; the declaration and its history replay
// both ways.
import { describe, expect, it } from 'vitest'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from './pg-test'
import { discoverPackages } from '../src/runtime-packages'
import { loadInstalledApps } from '../src/apps'
import { sql } from '../src/db'
import { retireDoc } from '../src/document'
import { registerController, unregisterController, type TableController } from '../src/controllers'
import { declaredTableSchema, replayForward, sameDeclaration, validateMigrations, type DeclaredTable, type PackageMigration } from '../src/runtime-migrations'
import { expectRefused } from './fixtures'
import { actorNames } from '../src/actor-names'
import { quoteRelation, storedRelation } from '../src/table-engine'
import { migrationSchema } from '../src/runtime-migrations'

const REASON = {
  name: 'other.reason', label: 'Reason', module: 'Other', id_pattern: 'prompt', title_column: 'label',
  columns: [
    { column_name: 'label', label: 'Reason', column_type: 'Data', reqd: true },
    { column_name: 'direction', label: 'Direction', column_type: 'Choice', choices: 'more\nfewer\nboth' },
    { column_name: 'sort_order', label: 'Order', column_type: 'Int' },
    { column_name: 'description', label: 'Description', column_type: 'Text' },
    { column_name: 'in_use', label: 'In use', column_type: 'Check' },
    { column_name: 'since', label: 'Since', column_type: 'Datetime' },
    { column_name: 'notes', label: 'Notes', column_type: 'JSON' },
  ],
}
type Row = { row_id: string } & Record<string, string | number | boolean | null>
const reason = (rows?: Row[], seeded?: string[]): DeclaredTable =>
  structuredClone({ ...REASON, ...(rows ? { rows } : {}), ...(seeded ? { seeded_columns: seeded } : {}) }) as DeclaredTable

// The `other` test app at `version`, holding other.reason with `rows`, after `migrations`.
async function otherAt(version: string, rows: Row[], migrations: unknown[] = [], seeded?: string[]) {
  const directory = await mkdtemp(resolve('test/.reference-rows-'))
  await cp(resolve('../..', 'test-apps/other'), directory, { recursive: true })
  const manifest = JSON.parse(await readFile(resolve(directory, 'featherbase.json'), 'utf8'))
  const pkg = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'))
  manifest.tables.push(reason(rows, seeded))
  manifest.migrations = migrations
  await writeFile(resolve(directory, 'package.json'), JSON.stringify({ ...pkg, version }))
  await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify(manifest))
  return directory
}

const stored = async (id: string) => (await sql`select * from other.reason where row_id = ${id}`)[0]
const activity = async (kind: string) =>
  (await sql`select operation from activity_log where operation like ${`${kind} %`} order by operation`).map(r => String(r.operation))

async function upgrade(admin: { post: <T>(path: string, body: unknown) => Promise<T> }, dirs: string[], version: string) {
  await discoverPackages(dirs)
  await loadInstalledApps()
  const plan = await admin.post<{ planId: string; rows: unknown[] }>('/api/preview_app_upgrade', { name: 'other', version })
  await admin.post('/api/upgrade_app', { name: 'other', version, planId: plan.planId })
  await discoverPackages(dirs)
  await loadInstalledApps()
  await admin.post('/api/activate_app_upgrade', { name: 'other', version })
  return plan
}

const A = { row_id: 'alpha', label: 'Alpha', direction: 'more', sort_order: 1 }
const B = { row_id: 'beta', label: 'Beta', direction: 'fewer', sort_order: 2 }
const D = { row_id: 'delta', label: 'Delta', direction: 'both', sort_order: 4 }

describe('declared reference rows: install and Admin (#1505)', () => {
  test('install creates them as the app; their declared fields are locked, the rest stay editable', async ({ admin }) => {
    const v1 = await otherAt('0.0.1', [A, B])
    try {
      await discoverPackages([v1])
      await admin.post('/api/install_app', { name: 'other' })
      expect(await stored('alpha')).toMatchObject({ label: 'Alpha', direction: 'more', sort_order: 1, created_by: 'app-declaration:other' })
      // Who made them reads as the app.
      expect(await actorNames(['app-declaration:other'])).toEqual(new Map([['app-declaration:other', 'Other tasks app']]))
      expect(await activity('app_row_added')).toEqual(['app_row_added other@0.0.1: other.reason alpha', 'app_row_added other@0.0.1: other.reason beta'])

      // The form learns which fields are the app's, and why.
      expect(await admin.get('/api/instance-settings/managed/other.reason/alpha')).toEqual({
        fields: ['label', 'direction', 'sort_order'], hint: 'The Other tasks app relies on this. It changes only with a new version of the app.' })
      const { updated_at } = await stored('alpha')
      await expectRefused(admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'alpha', updated_at, label: 'Renamed' } }),
        403, 'Reason on other.reason alpha is set by the other app, so it cannot be changed here')
      // A column the app does not declare is the instance's.
      await admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'alpha', updated_at, description: 'Stock on its way' } })
      expect(await stored('alpha')).toMatchObject({ label: 'Alpha', description: 'Stock on its way' })
      // Never retired by hand; a row the admin made is the admin's.
      await expect(retireDoc('other.reason', 'alpha', 'not needed')).rejects.toThrow('set by the other app')
      await admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'mine', label: 'Mine' } })
      await retireDoc('other.reason', 'mine', 'not needed')
    } finally { await rm(v1, { recursive: true, force: true }) }
  })
})

describe('declared reference rows: upgrade (#1505)', () => {
  test('adds, adopts, changes, retires and reactivates; overwrites a hand edit and says so; leaves the instance\'s rows', async ({ admin }) => {
    const v1 = await otherAt('0.0.1', [A, B, D])
    const C = { row_id: 'gamma', label: 'Gamma', direction: 'both', sort_order: 3 }
    const A2 = { ...A, label: 'Alpha two' }
    const v2 = await otherAt('2.0.0', [A2, C, D], [{ id: 'reasons_two', fromVersion: '0.0.1', toVersion: '2.0.0', operations: [
      { kind: 'addRow', table: 'other.reason', row: C },
      { kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { label: 'Alpha' }, to: { label: 'Alpha two' } },
      { kind: 'retireRow', table: 'other.reason', row: B },
    ] }])
    const v2steps = JSON.parse(await readFile(resolve(v2, 'featherbase.json'), 'utf8')).migrations
    const v3 = await otherAt('3.0.0', [A2, B, C, D], [...v2steps, { id: 'beta_back', fromVersion: '2.0.0', toVersion: '3.0.0',
      operations: [{ kind: 'addRow', table: 'other.reason', row: B }] }])
    try {
      await discoverPackages([v1])
      await admin.post('/api/install_app', { name: 'other' })
      // The instance's own rows: one it keeps, one under an id the next version declares.
      await admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'mine', label: 'Mine', sort_order: 9 } })
      await admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'gamma', label: 'Gamma by hand', description: 'kept' } })
      // A declared value changed outside the app (as the break-glass CLI could).
      await sql`update other.reason set label = 'Delta by hand' where row_id = 'delta'`

      const plan = await upgrade(admin, [v1, v2], '2.0.0')
      expect(plan.rows).toEqual([{ add: 'other.reason gamma' }, { change: 'other.reason alpha', columns: ['label'] }, { retire: 'other.reason beta' }])
      expect(await stored('alpha')).toMatchObject({ label: 'Alpha two', updated_by: 'app-declaration:other' })
      expect(await stored('beta')).toMatchObject({ label: 'Beta', retired_by: 'app-declaration:other', retired_reason: 'No longer declared by other 2.0.0' })
      // Adopted by id, never duplicated: the instance's row, now holding the declared values.
      expect(await stored('gamma')).toMatchObject({ label: 'Gamma', direction: 'both', sort_order: 3, description: 'kept', created_by: 'Administrator' })
      expect(await stored('delta')).toMatchObject({ label: 'Delta' })
      expect(await stored('mine')).toMatchObject({ label: 'Mine', sort_order: 9, retired_at: null })
      expect(await activity('app_row_overwritten')).toEqual([
        'app_row_overwritten other@2.0.0: other.reason delta (label)',
        // Its blank direction and order are only filled.
        'app_row_overwritten other@2.0.0: other.reason gamma (label)',
      ])
      expect(await activity('app_row_retired')).toEqual(['app_row_retired other@2.0.0: other.reason beta'])
      // The change is in the row's history, by the app.
      const [history] = await sql`select created_by from version where ref_table = 'other.reason' and ref_name = 'alpha' order by created_at desc limit 1`
      expect(history.created_by).toBe('app-declaration:other')

      await upgrade(admin, [v2, v3], '3.0.0')
      expect(await stored('beta')).toMatchObject({ label: 'Beta', retired_at: null })
      expect(await activity('app_row_reactivated')).toEqual(['app_row_reactivated other@3.0.0: other.reason beta'])
    } finally { for (const d of [v1, v2, v3]) await rm(d, { recursive: true, force: true }) }
  })

  test('seeded columns are filled once, where the instance holds none, and are then people\'s', async ({ admin }) => {
    const seeded = ['label', 'description', 'sort_order']
    const E = { row_id: 'epsilon', label: 'Epsilon', direction: 'more', description: 'The app\'s words', sort_order: 5 }
    const v1 = await otherAt('0.0.1', [{ ...A, description: 'Stock on its way' }], [], seeded)
    const A2 = { ...A, label: 'Alpha two', description: 'Stock on its way', direction: 'both' }
    const v2 = await otherAt('2.0.0', [A2, E], [{ id: 'more', fromVersion: '0.0.1', toVersion: '2.0.0', operations: [
      { kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { label: 'Alpha', direction: 'more' }, to: { label: 'Alpha two', direction: 'both' } },
      { kind: 'addRow', table: 'other.reason', row: E },
    ] }], seeded)
    try {
      await discoverPackages([v1])
      await admin.post('/api/install_app', { name: 'other' })
      expect(await stored('alpha')).toMatchObject({ label: 'Alpha', description: 'Stock on its way', sort_order: 1 })
      // Only what the code relies on is locked; the wording and order are the instance's.
      expect(await admin.get('/api/instance-settings/managed/other.reason/alpha')).toMatchObject({ fields: ['direction'] })
      const { updated_at } = await stored('alpha')
      await admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'alpha', updated_at, label: 'Our alpha', description: null } })
      await expectRefused(admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'alpha', updated_at: (await stored('alpha')).updated_at, direction: 'fewer' } }), 403, 'Direction')
      // The instance's row under a declared id, with no wording yet.
      await admin.post('/api/save_row', { table: 'other.reason', row: { row_id: 'epsilon', label: 'Our epsilon', direction: 'fewer' } })

      await upgrade(admin, [v1, v2], '2.0.0')
      // Edited wording kept, a blank one filled; the locked value enforced.
      expect(await stored('alpha')).toMatchObject({ label: 'Our alpha', description: 'Stock on its way', direction: 'both' })
      expect(await stored('epsilon')).toMatchObject({ label: 'Our epsilon', description: 'The app\'s words', sort_order: 5, direction: 'more' })
      expect(await activity('app_row_filled')).toEqual([
        'app_row_filled other@2.0.0: other.reason alpha (description)',
        'app_row_filled other@2.0.0: other.reason epsilon (description, sort_order)',
      ])
      expect(await activity('app_row_overwritten')).toEqual(['app_row_overwritten other@2.0.0: other.reason epsilon (direction)'])
    } finally { for (const d of [v1, v2]) await rm(d, { recursive: true, force: true }) }
  })

  test('a renamed Table keeps its rows; a retired row the instance no longer holds is skipped; yes/no and times compare as stored', async ({ admin }) => {
    const Z = { row_id: 'zeta', label: 'Zeta', in_use: true, since: '2026-12-01T10:00:00Z' }
    const v1 = await otherAt('0.0.1', [Z, B])
    const directory = await otherAt('2.0.0', [], [{ id: 'cause', fromVersion: '0.0.1', toVersion: '2.0.0', operations: [
      { kind: 'retireRow', table: 'other.reason', row: B },
      { kind: 'renameTable', from: 'other.reason', to: 'other.cause' },
    ] }])
    const manifest = JSON.parse(await readFile(resolve(directory, 'featherbase.json'), 'utf8'))
    manifest.tables = manifest.tables.filter((t: { name: string }) => t.name !== 'other.reason')
    manifest.tables.push({ ...reason([Z]), name: 'other.cause' })
    await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify(manifest))
    try {
      await discoverPackages([v1])
      await admin.post('/api/install_app', { name: 'other' })
      // Gone from the instance by other means (the break-glass purge, say).
      await sql`delete from other.reason where row_id = 'beta'`
      await upgrade(admin, [v1, directory], '2.0.0')
      const cause = quoteRelation(await storedRelation('other.cause'))
      expect(await sql.unsafe(`select row_id, in_use from ${cause} order by row_id`)).toEqual([{ row_id: 'zeta', in_use: true }])
      expect(await activity('app_row_retired')).toEqual([])
      // Held as declared: nothing written again.
      expect(await activity('app_row_changed')).toEqual([])
    } finally { for (const d of [v1, directory]) await rm(d, { recursive: true, force: true }) }
  })

  test('a preview sets nothing off for a row it would write; the upgrade does, once', async ({ admin }) => {
    const v1 = await otherAt('0.0.1', [A])
    const v2 = await otherAt('2.0.0', [A, B], [{ id: 'beta', fromVersion: '0.0.1', toVersion: '2.0.0',
      operations: [{ kind: 'addRow', table: 'other.reason', row: B }] }])
    const committed: string[] = []
    const controller: TableController = { table: 'other.reason', hooks: { after_commit: async ctx => { committed.push(String(ctx.row.row_id)) } } }
    try {
      await discoverPackages([v1])
      await admin.post('/api/install_app', { name: 'other' })
      registerController(controller)
      await discoverPackages([v1, v2])
      await loadInstalledApps()
      await admin.post('/api/preview_app_upgrade', { name: 'other', version: '2.0.0' })
      expect(committed).toEqual([])
      await upgrade(admin, [v1, v2], '2.0.0')
      expect(committed).toEqual(['beta'])
    } finally {
      unregisterController(controller)
      for (const d of [v1, v2]) await rm(d, { recursive: true, force: true })
    }
  })

  test('a declared row the save refuses stops the upgrade at its preview, with nothing changed', async ({ admin }) => {
    const v1 = await otherAt('0.0.1', [A])
    const bad = { row_id: 'odd', label: 'Odd', direction: 'sideways' }
    const v2 = await otherAt('2.0.0', [A, bad], [{ id: 'odd', fromVersion: '0.0.1', toVersion: '2.0.0',
      operations: [{ kind: 'addRow', table: 'other.reason', row: bad }] }])
    try {
      await discoverPackages([v1])
      await admin.post('/api/install_app', { name: 'other' })
      await discoverPackages([v1, v2])
      await loadInstalledApps()
      await expectRefused(admin.post('/api/preview_app_upgrade', { name: 'other', version: '2.0.0' }), 417, 'The declared row other.reason odd: Invalid values for other.reason')
      expect(await stored('odd')).toBeUndefined()
    } finally { for (const d of [v1, v2]) await rm(d, { recursive: true, force: true }) }
  })
})

describe('declared reference rows: the declaration (#1505)', () => {
  const step = (operations: unknown[]): PackageMigration[] => [{ id: 'step', fromVersion: '1.0.0', toVersion: '2.0.0', operations } as PackageMigration]
  const validate = (tables: DeclaredTable[], operations: unknown[] = []) =>
    validateMigrations('other', operations.length ? '2.0.0' : '1.0.0', tables, operations.length ? step(operations) : [])

  it('replays row steps both ways', () => {
    const history = step([
      { kind: 'addTable', table: reason() },
      { kind: 'addRow', table: 'other.reason', row: A },
      { kind: 'addRow', table: 'other.reason', row: B },
      { kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { label: 'Alpha', sort_order: 1 }, to: { label: 'Alpha two', sort_order: null } },
      { kind: 'retireRow', table: 'other.reason', row: B },
      { kind: 'renameColumn', table: 'other.reason', from: 'label', to: 'title' },
    ])
    const final = reason([{ row_id: 'alpha', title: 'Alpha two', direction: 'more' }])
    final.columns[0].column_name = 'title'
    final.title_column = 'title'
    expect(validateMigrations('other', '2.0.0', [final], history)).toEqual([])
    expect(replayForward('other', [], history[0].operations)).toEqual([final])
  })

  it('refuses an alterRow whose from and to name different columns', () => {
    const parsed = migrationSchema.safeParse({ id: 'x', fromVersion: '1.0.0', toVersion: '2.0.0',
      operations: [{ kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { label: 'Alpha' }, to: { sort_order: 2 } }] })
    expect(parsed.error?.issues.map(i => i.message)).toEqual(['alterRow names the same columns in from and to'])
  })

  it('refuses a row changed without a step, as it refuses a column', () => {
    const v1 = [reason([A])]
    // What an upgrade compares (checkUpgradeDeclarations): the installed rows, replayed, against the new version's.
    const steps = [{ kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { sort_order: 1 }, to: { sort_order: 2 } }] as PackageMigration['operations']
    expect(sameDeclaration(replayForward('other', v1, steps), [reason([{ ...A, sort_order: 2 }])])).toBe(true)
    expect(sameDeclaration(replayForward('other', v1, steps), [reason([{ ...A, sort_order: 2, label: 'Changed' }])])).toBe(false)
    expect(sameDeclaration(v1, [reason([{ ...A, direction: null }])])).toBe(false)
    expect(() => replayForward('other', v1, [{ kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { label: 'Other' }, to: { label: 'X' } }]))
      .toThrow('alterRow other.reason alpha does not hold label "Other"')
  })

  it('declares rows only on the app\'s own stored Table, which takes a given id and does not decide scope', () => {
    expect(() => validate([{ ...reason([A]), name: 'dash.reason' }])).toThrow("An app's migrations change only its own Tables (other.*); dash.reason is not one")
    expect(() => replayForward('other', [], [{ kind: 'addRow', table: 'Comment', row: { row_id: 'x' } }])).toThrow('Comment is not one of the app\'s Tables')
    expect(() => validate([{ ...reason([A]), decides_scope: true }])).toThrow('decides scope; its rows are the instance\'s to set')
    expect(() => validate([{ ...reason([A]), id_pattern: 'opaque:RSN' }])).toThrow('names its own rows')
    expect(() => validate([{ ...reason([A]), is_submittable: true }])).toThrow('is submittable')
    expect(() => validate([{ ...reason([A]), kind: 'sub_table' }])).toThrow("rows are declared only on one of the app's own stored Tables")
  })

  it('refuses a row naming an unknown, standard or many-valued column, a twice-declared id, or no required value', () => {
    expect(() => validate([reason([{ ...A, colour: 'red' }])])).toThrow('other.reason has no column colour')
    expect(() => validate([reason([{ ...A, created_by: 'someone' }])])).toThrow('created_by is a standard column')
    expect(() => validate([reason([A, { ...A }])])).toThrow('alpha is declared twice')
    expect(() => validate([reason([{ row_id: 'blank', sort_order: 1 }])])).toThrow('label is required, so the row names it')
    expect(declaredTableSchema.safeParse(reason([{ row_id: 'Bad Id', label: 'x' }])).success).toBe(false)
  })

  it('changes which columns are seeded only by a step, replayed both ways', () => {
    const history = step([{ kind: 'seedColumns', table: 'other.reason', from: [], to: ['sort_order', 'label'] }])
    expect(validateMigrations('other', '2.0.0', [reason([A], ['label', 'sort_order'])], history)).toEqual([reason([A])])
    expect(sameDeclaration(replayForward('other', [reason([A])], []), [reason([A], ['label'])])).toBe(false)
    expect(() => validate([reason([A], ['colour'])])).toThrow('other.reason has no column colour')
    expect(() => replayForward('other', [reason([A], ['sort_order'])], [{ kind: 'dropColumn', table: 'other.reason', column: { ...reason().columns[2] }, destructive: true }]))
      .toThrow('take it out with seedColumns first')
  })

  it('refuses each row step that does not meet the declaration it finds', () => {
    const v1 = [reason([A], ['label'])]
    const refused: [unknown, string][] = [
      [{ kind: 'alterRow', table: 'other.reason', row_id: 'nobody', from: { label: 'x' }, to: { label: 'y' } }, 'alterRow other.reason nobody: the row is not declared'],
      [{ kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { row_id: 'alpha' }, to: { row_id: 'omega' } }, 'a declared row keeps its id'],
      [{ kind: 'retireRow', table: 'other.reason', row: { row_id: 'nobody' } }, 'retireRow other.reason nobody: the row is not declared'],
      [{ kind: 'addRow', table: 'other.reason', row: A }, 'addRow other.reason alpha: the row is already declared'],
      [{ kind: 'addRow', table: 'other.reason', row: { row_id: 'n', label: 'N', notes: '{}' } }, 'notes is a JSON column, which a declared row does not set'],
      [{ kind: 'seedColumns', table: 'other.reason', from: [], to: ['label'] }, 'does not hold the seeded columns []'],
      [{ kind: 'seedColumns', table: 'other.reason', from: ['label'], to: ['label', 'label'] }, 'a seeded column is named twice'],
    ]
    for (const [op, message] of refused) expect(() => replayForward('other', v1, [op as PackageMigration['operations'][number]])).toThrow(message)
    // Backward: each step must meet the declaration after it.
    const after = (operations: unknown[]) => () => validateMigrations('other', '2.0.0', v1, step(operations))
    expect(after([{ kind: 'addRow', table: 'other.reason', row: { ...A, label: 'Other' } }])).toThrow('does not match the row as declared after it')
    expect(after([{ kind: 'alterRow', table: 'other.reason', row_id: 'nobody', from: { label: 'x' }, to: { label: 'y' } }])).toThrow('the row is not declared after it')
    expect(after([{ kind: 'retireRow', table: 'other.reason', row: A }])).toThrow('the row is declared after it was retired')
    expect(after([{ kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { label: 'Before' }, to: { label: 'Wrong' } }]))
      .toThrow('the row as declared after it does not hold label "Wrong"')
    // A column first declared by the step is undeclared before it.
    expect(validateMigrations('other', '2.0.0', [reason([{ ...A, description: 'Now declared' }])],
      step([{ kind: 'alterRow', table: 'other.reason', row_id: 'alpha', from: { description: null }, to: { description: 'Now declared' } }])))
      .toEqual([reason([A])])
    expect(after([{ kind: 'seedColumns', table: 'other.reason', from: [], to: ['sort_order'] }])).toThrow('does not hold the seeded columns ["sort_order"]')
    // A seeded column renamed with its Table's other columns.
    const renamed = replayForward('other', v1, [{ kind: 'renameColumn', table: 'other.reason', from: 'label', to: 'title' }])
    expect(renamed[0].seeded_columns).toEqual(['title'])
  })

  it('keeps the history honest around rows', () => {
    const v1 = [reason([A])]
    expect(() => replayForward('other', v1, [{ kind: 'dropColumn', table: 'other.reason', column: reason().columns[2], destructive: true }]))
      .toThrow('the declared rows alpha still set it; take it out of them with alterRow first')
    expect(() => replayForward('other', v1, [{ kind: 'markDecidesScope', table: 'other.reason' }])).toThrow('holds declared rows')
    expect(() => replayForward('other', [], [{ kind: 'addTable', table: reason([A]) }])).toThrow('a new Table declares no rows')
    expect(() => replayForward('other', v1, [{ kind: 'retireRow', table: 'other.reason', row: { ...A, label: 'Other' } }]))
      .toThrow('must declare the row as it stood before it was retired')
  })
})
