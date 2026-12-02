// #1510: an app's after-save hook tells people of a save (`people.notify`). The notice is queued during the save and
// sent only once the save's outermost transaction commits, so a save that is refused or rolls back tells nobody: each
// notice is gathered by an effect that runs only if its own write committed (action-transaction.ts), and one flush
// after every such effect sends what was gathered. A key keeps one notice per person, the last one asked for: within a
// commit only the last is sent, and across commits it takes the earlier one's place in the Notification Log, unread
// again (notifyPerson), so a batch tells each person once however its lines are saved. Recorded as from the app.
import { AppError } from './errors'
import { logAccess } from './audit'
import { actingNames } from './acting-note'
import { afterDocumentCommit, afterEveryCommitEffect, commitRoot } from './action-transaction'
import { notifyPerson, snapshotNote, validNote, type Note } from './app-jobs'
import { ACTING_WORD } from 'shared'

interface Queued { app: string; person: string; note: Readonly<Note>; key?: string }
const gathered = new WeakMap<object, Map<string, Queued>>()
let unkeyed = 0

/** `ctx.people.notify` in an app's after-save hook on `table`. `declared`: the app names the Table in notifiesOnSave. */
export async function queueSaveNotice(app: string, table: string, declared: boolean, person: unknown, message: unknown, options?: unknown): Promise<void> {
  // Read once, as a job's notice is: what is checked is what is sent.
  const note = snapshotNote(message)
  const key = options && typeof options === 'object' ? (options as { key?: unknown }).key : undefined
  if (!declared) {
    await logAccess(app, 'app_access_denied', { method: `${app}:notifies_on_save`.slice(0, 140), required: true })
    throw new AppError('PermissionError', `The app ${app} does not declare notices from saving ${table} (notifiesOnSave)`)
  }
  if (typeof person !== 'string' || !person.trim()) throw new AppError('ValidationError', 'notify needs a person')
  if (key !== undefined && (typeof key !== 'string' || !key || key.length > 140)) throw new AppError('ValidationError', 'A notice\'s key is a short text')
  const checked = validNote(app, note)
  const root = commitRoot()
  if (!root) throw new AppError('ValidationError', 'A notice from a save is sent once the save commits, and this write has none')
  // #1496: a notice of a change made while acting names the tester after the person, as every screen does.
  const acting = await actingNames()
  const sent = acting ? Object.freeze({ ...checked, subject: `${checked.subject} · by ${acting.tester} ${ACTING_WORD}` }) : checked
  const slot = `${app}\u0000${person}\u0000${key ?? `#${++unkeyed}`}`
  await afterDocumentCommit(async () => {
    const mine = gathered.get(root) ?? new Map<string, Queued>()
    gathered.set(root, mine)
    mine.delete(slot) // the last one asked for takes the place of an earlier one
    mine.set(slot, { app, person, note: sent, ...(key !== undefined ? { key: key as string } : {}) })
  })
  await afterEveryCommitEffect('app-save-notices', async () => {
    const mine = gathered.get(root)
    gathered.delete(root)
    for (const { app, person, note, key } of mine?.values() ?? []) {
      try { await notifyPerson(app, app, person, note, key) }
      catch (error) { console.error(`The app ${app}'s notice to ${person} was not sent`, error) }
    }
  })
}
