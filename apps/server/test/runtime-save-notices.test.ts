// #1510: an app's after-save hook tells people of a save with people.notify. The notice is queued during the save and
// sent only once the save's outermost transaction commits: a save that is refused or rolls back sends nothing. A notice
// made while acting names the tester with the platform's acting label, and one key per person keeps one notice per
// commit, however many rows it saves.
import { describe, expect } from 'vitest'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from './pg-test'
import { discoverPackages } from '../src/runtime-packages'
import { sql } from '../src/db'
import { saveDoc } from '../src/document'
import { actionTransaction } from '../src/action-transaction'
import { runViewingAs } from '../src/view-as-context'
import { tableRelation } from '../src/table-engine'
import { expectRefused, makePerson } from './fixtures'

/** The test app `other`, whose after-save hook on other.task runs `hook` (a function body over ctx). */
async function appWith(hook: string, { declared = true }: { declared?: boolean } = {}) {
  const directory = await mkdtemp(resolve('test/.save-notices-'))
  await cp(resolve('../..', 'test-apps/other'), directory, { recursive: true })
  const manifest = JSON.parse(await readFile(resolve(directory, 'featherbase.json'), 'utf8'))
  if (declared) manifest.notifiesOnSave = ['other.task']
  await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify(manifest))
  await writeFile(resolve(directory, 'server.mjs'), `
    export const platformVersion = '2026-10'
    export const afterSave = { 'other.task': async ctx => { ${hook} } }
  `)
  return directory
}
const notices = () => sql`select for_user, subject, created_by from notification_log order by created_at, row_id`

describe('an after-save hook notifies people', () => {
  test('the notice is sent once the save commits, from the app', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`
      await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Task ' + ctx.row.row_id + ' is ' + ctx.row.quantity, body: 'Saved by ' + ctx.user, email: false })
    `)
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await admin.post('/api/save_row', { table: 'other.task', row: { row_id: 'first', quantity: 37 } })
      expect(await notices()).toEqual([{ for_user: told, subject: 'Task first is 37', created_by: 'other' }])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('a save that rolls back after the hook notified sends nothing', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`
      await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Saved', body: '' })
      if (ctx.row.quantity > 100) throw new Error('Too many')
    `)
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await expect(admin.post('/api/save_row', { table: 'other.task', row: { row_id: 'big', quantity: 500 } })).rejects.toThrow()
      expect(await sql`select row_id from ${sql(await tableRelation('other.task'))}`).toEqual([])
      expect(await notices()).toEqual([])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('a save its own rules refuse never reaches the hook, and tells nobody', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Saved', body: '' })`)
    try {
      await writeFile(resolve(directory, 'server.mjs'), `
        export const platformVersion = '2026-10'
        export const validators = { 'other.task': ctx => { if (ctx.row.quantity < 0) ctx.reject('Not below zero') } }
        export const afterSave = { 'other.task': async ctx => { await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Saved', body: '' }) } }
      `)
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await expectRefused(admin.post('/api/save_row', { table: 'other.task', row: { row_id: 'neg', quantity: -1 } }), 417, 'Not below zero')
      expect(await notices()).toEqual([])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('nothing is sent until the outermost commit, and a nested save that rolls back takes its notice with it', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`
      await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Task ' + ctx.row.row_id, body: '' })
      if (ctx.row.quantity > 100) throw new Error('Too many')
    `)
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      let before: unknown[] = []
      await actionTransaction(async () => {
        await saveDoc('other.task', { row_id: 'one', quantity: 1 }, 'Administrator', 'insert')
        await saveDoc('other.task', { row_id: 'two', quantity: 500 }, 'Administrator', 'insert').catch(() => {})
        before = [...await sql`select subject from notification_log`]
      })
      expect(before).toEqual([])
      expect((await notices()).map(n => n.subject)).toEqual(['Task one'])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('one key per person keeps one notice per commit: the last one asked for', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const other = await makePerson({ full_name: 'Omar Head' })
    const directory = await appWith(`
      await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Batch now ends at ' + ctx.row.row_id, body: '' }, { key: 'batch-1' })
      await ctx.people.notify(${JSON.stringify(other)}, { subject: 'Batch now ends at ' + ctx.row.row_id, body: '' }, { key: 'batch-1' })
    `)
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await actionTransaction(async () => {
        for (const row_id of ['a', 'b', 'c']) await saveDoc('other.task', { row_id, quantity: 1 }, 'Administrator', 'insert')
      })
      const sent = (await notices()).map(n => [n.for_user, n.subject])
      expect(sent).toHaveLength(2)
      expect(sent).toEqual(expect.arrayContaining([[told, 'Batch now ends at c'], [other, 'Batch now ends at c']]))
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('a key keeps one notice across saves too: a later save\'s takes its place, unread again', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`
      await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Batch now ends at ' + ctx.row.row_id, body: '' }, { key: 'batch-1' })
    `)
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await admin.post('/api/save_row', { table: 'other.task', row: { row_id: 'a', quantity: 1 } })
      await sql`update notification_log set read = true`
      await admin.post('/api/save_row', { table: 'other.task', row: { row_id: 'b', quantity: 1 } })
      expect(await sql`select for_user, subject, read from notification_log`).toEqual([{ for_user: told, subject: 'Batch now ends at b', read: false }])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('the hook sees the row\'s sub-table rows, and lists the app\'s own rows, a Table with a sub-table included', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`
      const rows = await ctx.documents.list('other.task', { fields: ['row_id', 'quantity'], filters: [['quantity', '=', ctx.row.quantity]] })
      await ctx.people.notify(${JSON.stringify(told)}, { subject: rows.length + ' tasks of ' + ctx.row.quantity + ', noted ' + ctx.row.notes.map(n => n.note).join(), body: '' }, { key: 'q' + ctx.row.quantity })
    `)
    try {
      const manifest = JSON.parse(await readFile(resolve(directory, 'featherbase.json'), 'utf8'))
      manifest.tables[0].columns.push({ column_name: 'notes', column_type: 'Sub-table', row_table: 'other.task_note' })
      manifest.tables.unshift({ name: 'other.task_note', label: 'Task Note', module: 'Other', kind: 'sub_table', columns: [{ column_name: 'note', column_type: 'Data' }] })
      await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify(manifest))
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      for (const row_id of ['a', 'b']) await admin.post('/api/save_row', { table: 'other.task', row: { row_id, quantity: 7, notes: [{ note: 'hi' }] } })
      expect((await notices()).map(n => n.subject)).toEqual(['2 tasks of 7, noted hi'])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('a notice made while acting names the tester with the acting label', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const tester = await makePerson({ full_name: 'Sam Tester' })
    const person = await makePerson({ full_name: 'Meena Manager' })
    const directory = await appWith(`await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Meena changed Kurti', body: '' })`)
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await sql`insert into act_as_session (id, tester) values ('act_test', ${tester})`
      await runViewingAs({ tester, person, name: 'Meena Manager', acting: true, session: 'act_test' },
        () => saveDoc('other.task', { row_id: 'acted', quantity: 3 }, 'Administrator', 'insert'))
      expect((await notices()).map(n => n.subject)).toEqual(['Meena changed Kurti · by Sam Tester (acting)'])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('an app that has not declared notices from saving a Table is refused, and the save with it', async ({ admin }) => {
    const told = await makePerson({ full_name: 'Tara Head' })
    const directory = await appWith(`await ctx.people.notify(${JSON.stringify(told)}, { subject: 'Saved', body: '' })`, { declared: false })
    try {
      expect(await discoverPackages([directory])).toEqual([])
      await admin.post('/api/install_app', { name: 'other' })
      await expectRefused(admin.post('/api/save_row', { table: 'other.task', row: { row_id: 'x', quantity: 1 } }), 403, 'notifiesOnSave')
      expect(await notices()).toEqual([])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  test('notifiesOnSave and afterSave name the app\'s own Tables only', async () => {
    const directory = await appWith('')
    try {
      const manifest = JSON.parse(await readFile(resolve(directory, 'featherbase.json'), 'utf8'))
      await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify({ ...manifest, notifiesOnSave: ['ToDo'] }))
      expect(await discoverPackages([directory])).toEqual([expect.objectContaining({ error: 'notifiesOnSave names ToDo, which is not one of the app\'s own Tables' })])
      await writeFile(resolve(directory, 'featherbase.json'), JSON.stringify(manifest))
      await writeFile(resolve(directory, 'server.mjs'), `export const platformVersion = '2026-10'\nexport const afterSave = { ToDo: () => {} }`)
      expect(await discoverPackages([directory])).toEqual([expect.objectContaining({ error: 'After-save hooks must target owned Tables' })])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
