import { AsyncLocalStorage } from 'node:async_hooks'
import { withTransaction } from './db'

type Effect = () => Promise<void>
/** The outermost commit every nested one belongs to: what runs once all of its effects have run (#1510). */
interface Root { last: Map<string, Effect> }
interface Scope { effects: Effect[]; root: Root }

const effects = new AsyncLocalStorage<Scope>()

export async function afterDocumentCommit(effect: Effect): Promise<void> {
  const pending = effects.getStore()
  if (pending) pending.effects.push(effect)
  else await effect()
}

/** #1510: the outermost commit the code in hand runs inside, as a key to keep what it gathers under; undefined outside any. */
export function commitRoot(): object | undefined {
  return effects.getStore()?.root
}

/**
 * #1510: `effect` runs once, after every effect of the outermost commit has
 * run, however many times it is asked for under `name` inside it. The effects
 * that ran first gather what it sends, so a write that rolled back (its effects
 * dropped with it) adds nothing. Outside any commit it runs at once.
 */
export async function afterEveryCommitEffect(name: string, effect: Effect): Promise<void> {
  const scope = effects.getStore()
  if (!scope) return effect()
  if (!scope.root.last.has(name)) scope.root.last.set(name, effect)
}

export async function actionTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return await afterCommitOf(() => withTransaction(fn))
}

/**
 * Run `commit` — a call that opens AND commits a transaction — so that every
 * effect registered inside it waits for that commit (#426). Inside an action
 * transaction the effects keep waiting for the outer commit instead, and are
 * dropped if their own nested commit fails.
 *
 * Without this, a document hook's afterDocumentCommit ran at once, inside the
 * still-open transaction: a mention's realtime event reached the recipient
 * before the Notification Log row was committed, so the unread count the
 * event triggered could read 0 and the badge never came.
 */
export async function afterCommitOf<T>(commit: () => Promise<T>): Promise<T> {
  const outer = effects.getStore()
  if (outer) {
    // A nested commit is a savepoint. If it rolls back while the outer
    // transaction carries on (#686: one refused import row), its effects
    // describe writes that never happened, so they are dropped with it.
    const inner: Scope = { effects: [], root: outer.root }
    const result = await effects.run(inner, commit)
    outer.effects.push(...inner.effects)
    return result
  }
  const pending: Scope = { effects: [], root: { last: new Map() } }
  const result = await effects.run(pending, commit)
  // Deliberately outside both async-local scopes: nested effect writes use
  // fresh transactions and their normal post-commit semantics.
  for (const effect of [...pending.effects, ...pending.root.last.values()]) {
    try { await effect() }
    catch (error) { console.error('Runtime action post-commit effect failed', error) }
  }
  return result
}
