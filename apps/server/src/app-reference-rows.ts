// #1505: the fixed rows an app's code relies on, declared on its own Table
// (`rows` on the Table's entry in featherbase.json). Install creates them, and
// every upgrade brings the instance to its version's declaration: a missing row
// is created (or, when the instance already holds a row with that id, adopted),
// a declared value that differs is set, a retired one is reactivated, and a row
// the version stops declaring is retired, never deleted, so links to it keep
// working. Columns the Table lists as seeded are filled once (when the row is
// made, or while the instance's row holds none) and are then people's. Every write is the normal save (checks, hooks, version history), as
// the app's own actor, and each one is a line in the Activity Log. Rows the
// app does not declare are the instance's: never touched.
import { sql } from './db'
import { AppError } from './errors'
import { logActivity } from './audit'
import { reactivateDoc, retireDoc, saveDoc } from './document'
import { declarationActor } from './managed-settings'
import { getMeta, physicalRowKey } from './meta'
import { quoteIdent } from './sql-identifier'
import { quoteRelation, storedRelation } from './table-engine'
import { runAsSystemActor } from './system-actor'
import type { DeclaredRow, DeclaredTable, Operation } from './runtime-migrations'

type Stored = { updated_at: unknown; values: Record<string, unknown> }

async function storedRow(table: string, rowId: string): Promise<Stored | null> {
  const relation = quoteRelation(await storedRelation(table))
  const [row] = await sql.unsafe(`select t.updated_at, to_jsonb(t) as values from ${relation} t where ${quoteIdent(physicalRowKey(table))} = $1`, [rowId])
  return row ? { updated_at: row.updated_at, values: row.values as Record<string, unknown> } : null
}

// A stored value (as Postgres writes it in JSON) against a declared one.
function sameValue(columnType: string, stored: unknown, declared: unknown): boolean {
  const blank = (v: unknown) => v === undefined || v === null || v === ''
  if (blank(declared) || blank(stored)) return blank(declared) && blank(stored)
  if (['Int', 'Float', 'Currency'].includes(columnType)) return Number(stored) === Number(declared)
  if (columnType === 'Check') return Boolean(stored) === (declared === true || declared === 1 || declared === '1' || declared === 'true')
  if (columnType === 'Datetime') return Date.parse(String(stored)) === Date.parse(String(declared))
  return String(stored) === String(declared)
}

const log = (actor: string, what: string) => logActivity(actor, what.slice(0, 140))

/** The Table a name held before `operations` renamed it, by its name after them. */
function priorByName(prior: DeclaredTable[], operations: Operation[]) {
  const now = new Map(prior.map(t => [t.name, t]))
  for (const op of operations) if (op.kind === 'renameTable' && now.has(op.from)) {
    now.set(op.to, now.get(op.from)!)
    now.delete(op.from)
  }
  return (name: string) => now.get(name)
}

/** Write `target`'s declared rows for `app` at `version`. `prior` is the
 *  declaration installed before (none on a fresh install) and `operations`
 *  the steps between them: a declared value the instance holds differently
 *  from what `prior` said was changed outside the app, and its overwrite is
 *  recorded. */
export async function syncDeclaredRows(app: string, version: string, target: DeclaredTable[],
  opts: { prior?: DeclaredTable[]; operations?: Operation[]; actor?: string } = {}) {
  const actor = opts.actor ?? 'Administrator'
  const writer = declarationActor(app)
  const priorOf = priorByName(opts.prior ?? [], opts.operations ?? [])
  for (const table of target) for (const row of table.rows ?? []) {
    try {
      await runAsSystemActor(writer, () => syncRow(app, version, table.name, row, new Set(table.seeded_columns ?? []),
        priorOf(table.name)?.rows?.find(r => r.row_id === row.row_id), writer, actor))
    } catch (error) {
      // Which row, for whoever reads the refused install or upgrade.
      if (error instanceof AppError) throw new AppError(error.type, `The declared row ${table.name} ${row.row_id}: ${error.message}`, error.fields)
      throw error
    }
  }
}

async function syncRow(app: string, version: string, table: string, row: DeclaredRow, seeded: Set<string>, before: DeclaredRow | undefined, writer: string, actor: string) {
  const where = `${app}@${version}: ${table} ${row.row_id}`
  const { row_id: rowId, ...declared } = row
  let stored = await storedRow(table, rowId)
  if (!stored) {
    await saveDoc(table, { ...row }, writer, 'insert', { skipPermissions: true })
    await log(actor, `app_row_added ${where}`)
    return
  }
  if (stored.values.retired_at != null) {
    await reactivateDoc(table, rowId, writer, { skipPermissions: true })
    await log(actor, `app_row_reactivated ${where}`)
    stored = (await storedRow(table, rowId))!
  }
  const meta = await getMeta(table)
  const type = (column: string) => meta.columns.find(c => c.column_name === column)?.column_type ?? 'Data'
  const blank = (k: string) => sameValue(type(k), stored!.values[k], null)
  // A locked value is enforced; a seeded one is filled only where the instance holds none.
  const changed = Object.keys(declared).filter(k => !seeded.has(k) && !sameValue(type(k), stored!.values[k], declared[k]))
  const filled = Object.keys(declared).filter(k => seeded.has(k) && blank(k) && !sameValue(type(k), null, declared[k]))
  if (!changed.length && !filled.length) return
  // Held differently from what the installed declaration said (or never
  // declared): the instance's own value, which the declaration now overwrites.
  // A blank one is only filled.
  const overwritten = changed.filter(k => !blank(k) && (!before || !sameValue(type(k), stored!.values[k], before[k] ?? null)))
  await saveDoc(table, { row_id: rowId, updated_at: stored.updated_at, ...Object.fromEntries([...changed, ...filled].map(k => [k, declared[k]])) },
    writer, 'upsert', { skipPermissions: true })
  if (changed.length) await log(actor, `app_row_changed ${where} (${changed.join(', ')})`)
  if (filled.length) await log(actor, `app_row_filled ${where} (${filled.join(', ')})`)
  if (overwritten.length) await log(actor, `app_row_overwritten ${where} (${overwritten.join(', ')})`)
}

/** A `retireRow` step: retire the row if the instance holds it in use. */
export async function retireDeclaredRow(app: string, table: string, rowId: string, version: string, actor: string) {
  const stored = await storedRow(table, rowId)
  if (!stored || stored.values.retired_at != null) return
  const writer = declarationActor(app)
  await runAsSystemActor(writer, () => retireDoc(table, rowId, `No longer declared by ${app} ${version}`, writer, { skipPermissions: true }))
  await log(actor, `app_row_retired ${app}@${version}: ${table} ${rowId}`)
}
