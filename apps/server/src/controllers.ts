import { actingAs } from './view-as-context'
import { readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import type { sql } from './db'
import type { TableMeta } from './meta'

// DOC-003/DOC-004: per-Table controllers hook into the row lifecycle.
// Hook chain (all inside the save transaction), in this order:
//   insert: before_insert -> before_validate -> validate -> before_save
//           -> INSERT -> after_insert -> after_save -> on_update
//   update: before_validate -> validate -> before_save
//           -> UPDATE -> after_save -> on_update
// Hooks may mutate ctx.row; a thrown error aborts the whole transaction.
// (after_save and on_update both fire, one after the other; existing hooks
// use either name.)

export interface HookContext {
  row: Record<string, unknown>
  old?: Record<string, unknown>
  meta: TableMeta
  user: string
  isNew: boolean
  tx: typeof sql
  /** #1498: set when Act as Undo retires a row a tester made while acting: the platform taking back a tester's change. */
  undo?: { session: string }
  /** #1498: while acting, a row's grids as they were before this save replaced them (Act as's record of the change). */
  oldGrids?: Record<string, Record<string, unknown>[]> | null
}

export type Hook = (ctx: HookContext) => void | Promise<void>

export const HOOK_EVENTS = [
  // Inside the write's transaction, BEFORE the row is locked or read: the
  // place to take a lock that other paths take before touching this Table's
  // rows, so the two orders cannot deadlock (#693). `row` holds the values
  // being written, or just the row key for a delete or rename.
  'before_lock',
  'before_insert',
  'before_validate',
  'validate',
  'before_save',
  'after_insert',
  'after_save',
  'on_update',
  'before_submit',
  'on_submit',
  'before_cancel',
  'on_cancel',
  'on_trash',
  'before_rename',
  // Runs AFTER the control-DB transaction commits (insert, update and
  // delete alike). The only event where a cache may be invalidated: an
  // in-transaction invalidation can be repopulated from the pre-commit
  // state by a concurrent request, which left a source writable after it
  // was flipped to read-only (PR #103 review finding 6). `tx` here is the
  // plain pool, not a transaction — do not write through it expecting
  // rollback.
  'after_commit',
] as const
export type HookEvent = (typeof HOOK_EVENTS)[number]

// Hooks registered under this Table key run for
// EVERY Table's lifecycle (framework-wide extensions like audit trails).
const WILDCARD_TABLE = '*'

export interface TableController {
  table: string
  hooks: Partial<Record<HookEvent, Hook>>
}

const registry = new Map<string, TableController[]>()

export function registerController(controller: TableController) {
  const list = registry.get(controller.table) ?? []
  list.push(controller)
  registry.set(controller.table, list)
}

/** Does any controller hook run for this Table's rows (its own or a wildcard)? */
export function hasControllers(table: string): boolean {
  return registry.has(table) || registry.has(WILDCARD_TABLE)
}

export function clearControllers(table: string) {
  registry.delete(table)
}

// PLAT-001/002: remove a single controller by reference (an app's doc_events on
// uninstall) without disturbing other controllers registered for the same
// Table — e.g. the core controller must survive.
export function unregisterController(controller: TableController) {
  const list = registry.get(controller.table)
  if (!list) return
  const next = list.filter((c) => c !== controller)
  if (next.length) registry.set(controller.table, next)
  else registry.delete(controller.table)
}

export async function runHooks(event: HookEvent, ctx: HookContext) {
  for (const controller of registry.get(ctx.meta.name) ?? []) {
    const hook = controller.hooks[event]
    if (hook) await hook(ctx)
  }
  // Wildcard controllers run after the specific ones, for every Table.
  for (const controller of registry.get(WILDCARD_TABLE) ?? []) {
    const hook = controller.hooks[event]
    if (hook) await hook(ctx)
  }
  // #1469: every row changed while a tester acts as someone is recorded, whatever changed it (a
  // save, a list action, an app action, another trigger), inside the change's own transaction.
  // Not a wildcard controller: that would count as a controller on every Table (hasControllers).
  // Loaded when needed: act-as.ts reaches back to the save path.
  const kind = CHANGE_KINDS[event]
  if (kind && actingAs() && !(event === 'on_update' && ctx.isNew)) await (await import('./act-as')).recordActingChange(ctx, kind)
}

/** The triggers that mean a row was made, changed or removed. A new row fires on_update too; it is recorded once, as created. */
const CHANGE_KINDS: Partial<Record<HookEvent, 'created' | 'changed' | 'deleted'>> = { after_insert: 'created', on_update: 'changed', on_trash: 'deleted' }

// DOC-004: controller modules live in src/controllers/*.ts, each default-
// exporting a TableController. Loaded once at boot; a new file needs a
// restart (tsx watch restarts automatically in dev).
let loaded = false
export async function loadControllers() {
  if (loaded) return
  loaded = true
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'controllers')
  // The directory ships with the source (the server runs src/ through tsx).
  const files = readdirSync(dir).filter((f) => /\.(ts|js|mjs)$/.test(f))
  for (const file of files) {
    const mod = await import(pathToFileURL(join(dir, file)).href)
    const controller = mod.default as TableController | undefined
    if (controller?.table && controller.hooks) registerController(controller)
  }
}
