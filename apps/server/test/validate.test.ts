// `featherbase validate` (#1537; spec running-an-instance): apps and
// instances are checked from their files alone, with the reader install uses.
// Every test works on a copy of the made-up repository in
// test-apps/fixtures/validate. No test here touches the database.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import { formatReport, validate } from '../src/validate'
import { main } from '../src/validate-cli'
import { runMain } from './command-io'

const fixture = join(dirname(fileURLToPath(import.meta.url)), '../../../test-apps/fixtures/validate')
const made: string[] = []
afterAll(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }) })

type Json = Record<string, any>
/** A copy of the made-up repository, with `change` applied to its files. */
function repo(change: (edit: (file: string, fn: (json: Json) => void) => void) => void = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'featherbase-validate-'))
  made.push(root)
  cpSync(fixture, root, { recursive: true })
  const edit = (file: string, fn: (json: Json) => void) => {
    const json = JSON.parse(readFileSync(join(root, file), 'utf8'))
    fn(json)
    writeFileSync(join(root, file), JSON.stringify(json, null, 2))
  }
  change(edit)
  return { root, edit }
}
const git = (root: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' })
function committed(change?: Parameters<typeof repo>[0]) {
  const made = repo(change)
  git(made.root, 'init', '-q', '-b', 'main')
  git(made.root, 'add', '-A')
  git(made.root, 'commit', '-q', '-m', 'start')
  return made
}
const SHELF = 'apps/shelf/featherbase.json'
const messages = (list: { message: string }[]) => list.map((entry) => entry.message).join('\n')

describe('what it finds and checks', () => {
  test('a valid repository: every app and instance is found, and nothing is wrong', async () => {
    const { root } = repo()
    const report = await validate({ paths: [root] })
    expect(report.ok).toBe(true)
    expect(report.errors).toEqual([])
    expect(report.apps.map((app) => [app.name, app.version, app.path, app.steps])).toEqual([
      ['shelf', '0.2.0', 'apps/shelf', 1],
      ['stock', '0.1.0', 'apps/stock', 0],
    ])
    expect(report.instances).toEqual([{ path: 'instances/main', apps: ['shelf', 'stock'], environments: ['local', 'prod'] }])
    expect(report.needsOwner).toBeNull()
  })

  test('a manifest the install reader refuses is an error naming its folder', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => { m.colour = 'plum' }))
    const report = await validate({ paths: [root] })
    expect(report.ok).toBe(false)
    expect(report.errors).toEqual([expect.objectContaining({ where: 'apps/shelf', message: expect.stringContaining('colour') })])
    // The other app is still checked and reported.
    expect(report.apps.map((app) => app.name)).toEqual(['stock'])
  })

  test('an upgrade chain that does not replay to the declaration is an error', async () => {
    // The step adds the column labelled Site; the declaration now says otherwise.
    const { root } = repo((edit) => edit(SHELF, (m) => { m.tables[0].columns[3].label = 'Place' }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([{ where: 'apps/shelf', message: 'addColumn shelf.item.site does not match column 4 as declared after it' }])
  })

  test('a version no step reaches is an error', async () => {
    const { root } = repo((edit) => edit('apps/shelf/package.json', (p) => { p.version = '0.3.0' }))
    const report = await validate({ paths: [root] })
    expect(messages(report.errors)).toContain('Migration history does not reach the package version')
  })

  test('only the folders under the given paths are checked', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => { m.colour = 'plum' }))
    const report = await validate({ paths: [join(root, 'apps/stock')] })
    expect(report.ok).toBe(true)
    expect(report.apps.map((app) => app.name)).toEqual(['stock'])
  })
})

describe('instances', () => {
  test('an app the instance lists that is not there is an error', async () => {
    const { root } = repo((edit) => edit('instances/main/instance.json', (i) => { i.apps.push('apps/ghost') }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([expect.objectContaining({ where: 'instances/main', message: expect.stringContaining('apps/ghost') })])
  })

  test('an instance names its apps by their place in a platform checkout: the ending is enough', async () => {
    const { root } = repo((edit) => edit('instances/main/instance.json', (i) => { i.apps = ['client-apps/made-up/apps/shelf', 'client-apps/made-up/apps/stock'] }))
    const report = await validate({ paths: [root] })
    expect(report.ok).toBe(true)
    expect(report.instances[0].apps).toEqual(['shelf', 'stock'])
  })

  test('a settings file the platform would refuse is an error', async () => {
    const { root } = repo((edit) => edit('instances/main/instance-settings.json', (s) => { s.surprise = true }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([expect.objectContaining({ where: 'instances/main', message: expect.stringContaining('instance-settings.json') })])
  })

  test('a settings table that is not a managed one is an error', async () => {
    const { root } = repo((edit) => edit('instances/main/instance-settings.json', (s) => { s.settings['Made Up Table'] = [] }))
    const report = await validate({ paths: [root] })
    expect(messages(report.errors)).toContain('Made Up Table')
  })

  test('a managed table given the wrong shape is an error naming its environment', async () => {
    const { root } = repo((edit) => edit('instances/main/instance-settings.json', (s) => { s.environments.prod.settings['Sign In Method'] = {} }))
    const report = await validate({ paths: [root] })
    expect(messages(report.errors)).toContain('prod: Sign In Method takes a list of rows, each with a row_id')
  })

  test('an instance file or a settings file that is not JSON is an error naming the file', async () => {
    const { root } = repo()
    writeFileSync(join(root, 'instances/main/instance.json'), '{ "apps": [')
    writeFileSync(join(root, 'instances/main/instance-settings.json'), 'not json')
    const report = await validate({ paths: [root] })
    expect(report.errors.map((e) => e.message.split(':')[0])).toEqual(['instance.json', 'instance-settings.json'])
  })

  test('a path that is not there is an error', async () => {
    const { root } = repo()
    const report = await validate({ paths: [join(root, 'nowhere')], cwd: root })
    expect(report.errors).toEqual([{ where: 'nowhere', message: 'No such folder' }])
  })

  test('an instance that lists no apps is an error; one with no settings file is listed', async () => {
    const { root } = repo((edit) => edit('instances/main/instance.json', (i) => { i.apps = [] }))
    rmSync(join(root, 'instances/main/instance-settings.json'))
    const report = await validate({ paths: [root] })
    expect(messages(report.errors)).toBe('instance.json lists no apps')
    expect(messages(report.listed)).toContain('has no instance-settings.json: its settings are made on the instance')
  })

  test('a link to a Table no app declares, in an override or a sign-in roster, is listed', async () => {
    const { root } = repo((edit) => edit('instances/main/instance-settings.json', (s) => {
      s.settings['Metadata Override'][0].table_name = 'Person'
      s.settings['Sign In Method'][0].settings = { roster: { table: 'Employee' } }
    }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([])
    expect(messages(report.listed)).toContain('instance-settings.json links Employee, Person: declared by none of its apps')
  })

  test('a settings file that names no environments is listed, not refused', async () => {
    const { root } = repo((edit) => edit('instances/main/instance-settings.json', (s) => { delete s.environments }))
    const report = await validate({ paths: [root] })
    expect(report.ok).toBe(true)
    expect(report.instances[0].environments).toEqual([])
    expect(messages(report.listed)).toContain('names no environments')
  })

  test('a Table the settings link that none of the instance\'s apps declares is an error', async () => {
    const { root } = repo((edit) => edit('instances/main/instance-settings.json', (s) => {
      s.settings['Metadata Override'][0].table_name = 'shelf.nothing'
      s.environments.prod.settings['Metadata Override'] = [{ row_id: 'x', table_name: 'stock.gone', property: 'label', value: 'X' }]
    }))
    const report = await validate({ paths: [root] })
    expect(messages(report.errors)).toContain('shelf.nothing')
    expect(messages(report.errors)).toContain('stock.gone')
  })

  test('an app\'s Table linked by an instance that does not list the app is an error', async () => {
    const { root } = repo((edit) => edit('instances/main/instance.json', (i) => { i.apps = ['apps/stock'] }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([expect.objectContaining({ where: 'instances/main', message: expect.stringContaining('shelf.item') })])
  })
})

describe('references between apps', () => {
  test('a Reference to a Table its app does not declare is an error', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => { m.tables[0].columns[2].reference_table = 'stock.nowhere' }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([expect.objectContaining({ where: 'apps/shelf', message: expect.stringContaining('stock.nowhere') })])
  })

  test('a grant and a glossary link on another app\'s missing Table are errors', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => {
      m.permissions[2].table = 'stock.shed'
      m.glossary.terms[0].describes[0].table = 'stock.shed'
    }))
    const report = await validate({ paths: [root] })
    expect(report.errors.filter((e) => e.message.includes('stock.shed'))).toHaveLength(2)
  })

  test('an app\'s read-only copy is one of its Tables: a grant on it is no error', async () => {
    const { root } = repo((edit) => {
      edit('apps/stock/featherbase.json', (m) => {
        m.datasets = [{ name: 'count', source: 'warehouse', query: 'select bin, counted from counts', keys: ['bin'], rowKey: ['bin'], unscoped: true,
          columns: [{ name: 'bin', type: 'text' }, { name: 'counted', type: 'integer' }] }]
      })
      edit(SHELF, (m) => { m.permissions.push({ table: 'stock.count', role: 'Shelf Clerk', operations: { read: '*' } }) })
    })
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([])
  })

  test('what cannot be known from the files is listed, not refused', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => { m.tables[0].columns[2].reference_table = 'faraway.bin' }))
    const report = await validate({ paths: [root] })
    expect(report.ok).toBe(true)
    const listed = messages(report.listed)
    // A role no app here declares, an app that is not here, a Table that is the platform's or the instance's own.
    expect(listed).toContain('Night Auditor')
    expect(listed).toContain('faraway.bin')
    expect(listed).toContain('Person')
    // A plain-named Table another app declares (#1524) is known.
    expect(listed).not.toContain('Site')
  })
})

describe('what loading an app checks of its declaration alone', () => {
  test('a record page for a Table that is not the app\'s own is an error', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => { m.recordPages = { 'stock.bin': '/shelf/?item={row}' } }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([{ where: 'apps/shelf', message: "The app's record page for stock.bin is for a Table that is not one of the app's" }])
  })

  test('an org chart role that is not the app\'s own is an error', async () => {
    const { root } = repo((edit) => edit(SHELF, (m) => { m.orgChartRoles = ['Stock Keeper'] }))
    const report = await validate({ paths: [root] })
    expect(report.errors).toEqual([{ where: 'apps/shelf', message: "orgChartRoles names Stock Keeper, which is not one of the app's own roles" }])
  })
})

describe('where no history is at hand: measured from each app as it was', () => {
  test('an installed app is compared with what is installed; one that is not is a new app', async () => {
    const { root } = repo()
    const shelf = JSON.parse(readFileSync(join(root, SHELF), 'utf8'))
    shelf.permissions.pop()
    const report = await validate({
      paths: [root],
      earlier: { label: 'what is installed', manifest: (app) => (app === 'shelf' ? shelf : undefined) },
    })
    expect(report.since).toBe('what is installed')
    expect(report.needsOwner).toEqual([
      expect.objectContaining({ kind: 'grant', app: 'shelf', change: 'added', role: 'Shelf Clerk', table: 'stock.bin' }),
      expect.objectContaining({ kind: 'new-app', app: 'stock', role: 'Stock Keeper' }),
    ])
  })

  test('an image holds its apps where it built them: the instance takes those folders', async () => {
    const { root } = repo((edit) => edit('instances/main/instance.json', (i) => { i.apps = ['client-apps/elsewhere/one', 'client-apps/elsewhere/two'] }))
    const report = await validate({ paths: [join(root, 'instances')], instanceApps: [join(root, 'apps/shelf'), join(root, 'apps/stock')] })
    expect(report.errors).toEqual([])
    expect(report.instances[0].apps).toEqual(['shelf', 'stock'])
  })
})

describe('what needs an owner, since a commit', () => {
  test('nothing changed: nothing needs an owner', async () => {
    const { root } = committed()
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.needsOwner).toEqual([])
  })

  test('an added, a changed and a removed grant are each listed', async () => {
    const { root, edit } = committed()
    edit(SHELF, (m) => {
      m.permissions[0].operations.delete = true
      m.permissions.splice(1, 1)
      m.permissions.push({ table: 'shelf.item', role: 'Stock Keeper', operations: { read: '*' } })
    })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.ok).toBe(true)
    expect(report.needsOwner).toEqual([
      expect.objectContaining({ kind: 'grant', app: 'shelf', change: 'changed', message: expect.stringContaining('Shelf Clerk') }),
      expect.objectContaining({ kind: 'grant', app: 'shelf', change: 'added', message: expect.stringContaining('Stock Keeper') }),
      expect.objectContaining({ kind: 'grant', app: 'shelf', change: 'removed', message: expect.stringContaining('Night Auditor') }),
    ])
  })

  test('a new step that drops a column, drops a Table or alters destructively is listed; an old one is not', async () => {
    const { root, edit } = committed()
    edit('apps/shelf/package.json', (p) => { p.version = '0.3.0' })
    edit(SHELF, (m) => {
      const [sku] = m.tables[0].columns.splice(1, 1)
      m.migrations.push({ id: 'drop_sku', fromVersion: '0.2.0', toVersion: '0.3.0', operations: [
        { kind: 'dropColumn', table: 'shelf.item', position: 2, column: sku, destructive: true },
        { kind: 'alterColumn', table: 'shelf.item', column: 'title', from: { label: 'Title' }, to: { label: 'Name' } },
      ] })
      m.tables[0].columns[0].label = 'Name'
    })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.errors).toEqual([])
    expect(report.needsOwner).toEqual([
      expect.objectContaining({ kind: 'destructive', app: 'shelf', step: 'drop_sku', message: expect.stringContaining('shelf.item.sku') }),
    ])
  })

  test('a new step that drops a Table, or alters a column destructively, is listed', async () => {
    const note = { name: 'shelf.note', label: 'Note', id_pattern: 'prompt', columns: [{ column_name: 'body', label: 'Body', column_type: 'Data' }] }
    const { root, edit } = committed((change) => change(SHELF, (m) => { m.tables.push(note); m.tables[0].columns[1] = { ...m.tables[0].columns[1], column_type: 'Choice', choices: 'A\nB\nC' } }))
    edit('apps/shelf/package.json', (p) => { p.version = '0.3.0' })
    edit(SHELF, (m) => {
      m.tables.pop()
      m.tables[0].columns[1].choices = 'A\nB'
      m.migrations.push({ id: 'tidy', fromVersion: '0.2.0', toVersion: '0.3.0', operations: [
        { kind: 'dropTable', table: note, destructive: true },
        { kind: 'alterColumn', table: 'shelf.item', column: 'sku', destructive: true, from: { choices: 'A\nB\nC' }, to: { choices: 'A\nB' } },
      ] })
    })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.errors).toEqual([])
    expect(report.needsOwner!.map((item) => item.message)).toEqual([
      expect.stringContaining('drops the Table shelf.note and its rows'),
      expect.stringContaining('alters shelf.item.sku destructively'),
    ])
  })

  test('a commit with no ancestor in common is compared as it stands', async () => {
    const { root, edit } = committed()
    git(root, 'checkout', '-q', '--orphan', 'apart')
    edit(SHELF, (m) => { m.permissions.pop() })
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'apart')
    git(root, 'checkout', '-q', 'main')
    const report = await validate({ paths: [root], since: 'apart' })
    expect(messages(report.needsOwner!)).toContain('stock.bin')
  })

  test('an earlier manifest the platform no longer reads is still compared', async () => {
    const { root, edit } = committed((change) => change(SHELF, (m) => { m.roles = 'Shelf Clerk' }))
    edit(SHELF, (m) => { m.roles = ['Shelf Clerk'] })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.errors).toEqual([])
    expect(report.needsOwner).toEqual([expect.objectContaining({ kind: 'access', app: 'shelf', message: expect.stringContaining('roles') })])
  })

  test('a folder that is in no repository cannot say what changed: an error, once', async () => {
    const { root } = repo()
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.errors).toEqual([expect.objectContaining({ message: expect.stringContaining('--since HEAD: not a commit of this repository') })])
  })

  test('a new step that changes who may reach a Table is listed', async () => {
    const { root, edit } = committed()
    edit('apps/shelf/package.json', (p) => { p.version = '0.3.0' })
    edit(SHELF, (m) => {
      m.migrations.push({ id: 'item_decides_scope', fromVersion: '0.2.0', toVersion: '0.3.0', operations: [{ kind: 'markDecidesScope', table: 'shelf.item' }] })
      m.tables[0].decides_scope = true
    })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.errors).toEqual([])
    expect(report.needsOwner).toEqual([expect.objectContaining({ kind: 'access', app: 'shelf', message: expect.stringContaining('changes who may reach shelf.item (markDecidesScope)') })])
  })

  test('other declarations of who may see or do what are listed by their key', async () => {
    const { root, edit } = committed()
    edit(SHELF, (m) => { m.roles.push('Shelf Lead') })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.needsOwner).toEqual([expect.objectContaining({ kind: 'access', app: 'shelf', message: expect.stringContaining('roles') })])
  })

  test('an app that is new since the commit has its grants summed up by role and operation', async () => {
    const { root, edit } = committed()
    cpSync(join(root, 'apps/stock'), join(root, 'apps/store'), { recursive: true })
    const made = JSON.parse(readFileSync(join(root, 'apps/store/featherbase.json'), 'utf8'))
    const renamed = JSON.parse(JSON.stringify(made).replaceAll('stock', 'store').replaceAll('Stock', 'Store'))
    renamed.tables = renamed.tables.filter((t: Json) => t.name !== 'Site')
    writeFileSync(join(root, 'apps/store/featherbase.json'), JSON.stringify(renamed))
    edit('apps/store/featherbase.json', (m) => {
      for (const name of ['aisle', 'shelf', 'rack', 'bay']) {
        m.tables.push({ name: `store.${name}`, label: name, id_pattern: 'prompt', columns: [{ column_name: 'title', label: 'Title', column_type: 'Data' }] })
        m.permissions.push({ table: `store.${name}`, role: 'Store Keeper', operations: { read: '*' } })
      }
    })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.errors).toEqual([])
    // Five grants, two lines: what the role may do, and on how many Tables.
    expect(report.needsOwner).toEqual([
      { kind: 'new-app', app: 'store', where: 'apps/store', role: 'Store Keeper', operations: 'read, create, update', tables: ['store.bin'],
        message: 'new app: Store Keeper may read, create, update on store.bin' },
      { kind: 'new-app', app: 'store', where: 'apps/store', role: 'Store Keeper', operations: 'read', tables: ['store.aisle', 'store.shelf', 'store.rack', 'store.bay'],
        message: 'new app: Store Keeper may read on 4 Tables (store.aisle, store.shelf, store.rack, …)' },
    ])
  })

  test('a changed way of signing in on an instance is listed', async () => {
    const { root, edit } = committed()
    edit('instances/main/instance-settings.json', (s) => { s.settings['Sign In Method'][0].enabled = false })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.needsOwner).toEqual([expect.objectContaining({ kind: 'sign-in', instance: 'instances/main' })])
  })

  test('a commit that is not there is an error, not an empty list', async () => {
    const { root } = committed()
    const report = await validate({ paths: [root], since: 'no-such-ref' })
    expect(report.ok).toBe(false)
    expect(messages(report.errors)).toContain('no-such-ref')
  })
})

describe('the report people read', () => {
  test('it names each app, each instance, what is listed, what needs an owner and the result', async () => {
    const { root, edit } = committed()
    edit(SHELF, (m) => { m.permissions.push({ table: 'shelf.item', role: 'Stock Keeper', operations: { read: '*' } }) })
    const text = formatReport(await validate({ paths: [root], since: 'HEAD' }))
    expect(text).toMatch(/✓ shelf 0\.2\.0 +apps\/shelf +1 upgrade step replays/)
    expect(text).toMatch(/✓ instances\/main +2 apps; environments: local, prod/)
    expect(text).toContain('Listed, not errors')
    expect(text).toContain('Needs an owner (changed since HEAD)')
    expect(text).toContain('grant added: Stock Keeper on shelf.item (read)')
    expect(text).toMatch(/Valid: 2 apps, 1 instance\. 1 change needs an owner\./)
  })

  test('a folder with many changes for an owner shows the first twelve and counts the rest', async () => {
    const { root, edit } = committed()
    edit(SHELF, (m) => { for (let i = 1; i <= 20; i++) m.permissions.push({ table: 'shelf.item', role: `Made-up Role ${i}`, operations: { read: '*' } }) })
    const report = await validate({ paths: [root], since: 'HEAD' })
    expect(report.needsOwner).toHaveLength(20)
    const text = formatReport(report)
    expect(text).toContain('Made-up Role 12 on')
    expect(text).not.toContain('Made-up Role 13 on')
    expect(text).toContain('apps/shelf: and 8 more (--json lists them all)')
    expect(text).toContain('20 changes need an owner.')
  })

  test('an app or an instance that was read and still has errors is marked, with each error under it', async () => {
    const { root } = repo((edit) => {
      edit(SHELF, (m) => { m.tables[0].columns[2].reference_table = 'stock.shelf' })
      edit('instances/main/instance-settings.json', (s) => { s.settings['Made Up Table'] = [] })
    })
    const text = formatReport(await validate({ paths: [root] }))
    expect(text).toMatch(/✗ apps\/shelf\n +.*stock\.shelf/)
    expect(text).toMatch(/✗ instances\/main\n +.*Made Up Table/)
    expect(text).toMatch(/✓ stock 0\.1\.0/)
  })

  test('errors are shown under the folder they are in, and the result counts them', async () => {
    const { root } = repo((edit) => edit('apps/shelf/package.json', (p) => { p.version = '0.3.0' }))
    const text = formatReport(await validate({ paths: [root] }))
    expect(text).toMatch(/✗ apps\/shelf\n +Migration history does not reach the package version/)
    expect(text).toContain('Not valid: 1 error.')
  })
})

describe('the command', () => {
  test('it prints the report and exits 0 when everything is valid, 1 when something is wrong', async () => {
    const valid = await runMain(main, [fixture, `--cwd=${dirname(fixture)}`])
    expect(valid).toMatchObject({ code: 0, stderr: '' })
    expect(valid.stdout).toMatch(/✓ shelf 0\.2\.0 +validate\/apps\/shelf/)
    expect(valid.stdout).toMatch(/Valid: 2 apps, 1 instance\. \(\d+(\.\d+)?s\)\n$/)

    const { root } = repo((edit) => edit('apps/shelf/package.json', (p) => { p.version = '9.9.9' }))
    const broken = await runMain(main, [root])
    expect(broken.code).toBe(1)
    expect(broken.stdout).toContain('✗')
  })

  test('--json prints the report as JSON with the seconds it took, and --since takes a commit either way', async () => {
    const { root } = committed()
    for (const since of [['--since', 'HEAD'], ['--since=HEAD']]) {
      const { code, stdout } = await runMain(main, [root, '--json', ...since])
      expect(code).toBe(0)
      expect(JSON.parse(stdout)).toMatchObject({ ok: true, needsOwner: [], seconds: expect.any(Number) })
    }
  })

  test('an option it does not know, or --since with no commit, exits 2 and says why', async () => {
    expect(await runMain(main, ['--frobnicate'])).toEqual({ code: 2, stdout: '', stderr: 'Featherbase: Unknown option --frobnicate. Run featherbase validate --help\n' })
    expect(await runMain(main, ['--since'])).toEqual({ code: 2, stdout: '', stderr: 'Featherbase: --since takes a commit, like --since origin/main\n' })
  })
})
