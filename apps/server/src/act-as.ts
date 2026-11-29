// #1469: Act as, the part that remembers. A tester acting as a person changes rows as that person
// (view-as.ts decides who a request runs as). Here every such change is recorded, in the change's
// own transaction, from the session the server keeps: who really did it, as whom, and the row
// before and after. No request can set or drop the record. From it come the mark beside "created
// by" and "last changed by", the list of what a session changed, and Undo.
import { randomBytes, randomUUID } from 'node:crypto'
import { sql, type TxSql } from './db'
import { AppError } from './errors'
import { logAccess } from './audit'
import { actorNames } from './actor-names'
import type { SessionUser } from './auth'
import type { HookContext } from './controllers'
import { getList } from './query'
import { getMeta, ROW_KEY, type TableMeta } from './meta'
import { filterReadFields, isPrivileged, permittedColumns } from './permissions'
import { retainedDocumentCounts } from './document-activity'
import { readsRow } from './runtime-mail'
import { isBound } from './sources/dispatch'
import { tableRelation } from './table-engine'
import { actingAs, type ActingMark } from './view-as-context'
import { sessionScope } from './view-as'

type Row = Record<string, unknown>
type Db = typeof sql


/** Columns every Table has; a change to one of them is not a change a person made to a field. */
const STAMPS = new Set(['updated_at', 'updated_by', 'created_at', 'created_by'])

/**
 * Record one row changed while acting. Called by the trigger chain on every Table (runHooks,
 * controllers.ts), so a row changed by an app action or another trigger in the same request is
 * recorded too. `shown` keeps the columns the person may read, so the session's list never shows
 * more of a row than the tester already saw as them.
 */
export async function recordActingChange(ctx: HookContext, kind: 'created' | 'changed' | 'deleted'): Promise<void> {
  // Called only while a tester is acting (controllers.ts).
  const as = actingAs()!
  const rowId = String(ctx.row[ctx.meta.row_key])
  const readable = await permittedColumns(as.person, ctx.meta.name, 'read', String(ctx.row.created_by ?? ''))
  const shown = Object.keys(filterReadFields(ctx.meta.columns, readable, ctx.row))
  const title = ctx.meta.title_column && shown.includes(ctx.meta.title_column) ? ctx.row[ctx.meta.title_column] : null
  await ctx.tx`insert into act_as_change ${ctx.tx({
    session: as.session,
    tester: as.tester,
    person: as.person,
    ref_table: ctx.meta.name,
    ref_name: rowId,
    kind,
    before: kind === 'created' ? null : ctx.tx.json(image(ctx.meta, kind === 'deleted' ? ctx.row : ctx.old!)) as never,
    after: kind === 'deleted' ? null : ctx.tx.json(image(ctx.meta, ctx.row)) as never,
    shown: ctx.tx.json(shown) as never,
    title: title == null || title === '' ? null : String(title),
  })}`
}

/**
 * A platform record changed outside the save path while acting (a Change Proposal made, decided
 * or withdrawn): recorded like any other change, so the session lists it and the record says who
 * really did it. Undo leaves such a record alone (unrestorable).
 */
export async function recordActingRow(table: string, rowId: string, kind: 'created' | 'changed', before: Row | null, after: Row, shown: string[], title: string | null = null): Promise<void> {
  // Called only while a tester is acting (change-proposals.ts).
  const as = actingAs()!
  const plain = (row: Row | null) => (row == null ? null : sql.json(JSON.parse(JSON.stringify(row)) as never)) as never
  await sql`insert into act_as_change ${sql({ session: as.session, tester: as.tester, person: as.person, ref_table: table, ref_name: rowId, kind,
    before: plain(before), after: plain(after), shown: sql.json(shown as never) as never, title })}`
}

/** A row as stored, without the grids a hook hangs on it: those are saved through their own rows. */
function image(meta: TableMeta, row: Row): never {
  const grids = new Set(meta.columns.filter((c) => c.column_type === 'Sub-table').map((c) => c.column_name))
  return JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key]) => !grids.has(key))))) as never
}

const sameInstant = (a: unknown, b: unknown) => a != null && b != null && new Date(a as string).getTime() === new Date(b as string).getTime()

/** Names for marks: the tester's and the person's, as anyone who sees the change may read them. */
async function named<T extends { tester: string; person: string }>(marks: T[]): Promise<(T & { tester_name: string; person_name: string })[]> {
  const names = await actorNames(marks.flatMap((m) => [m.tester, m.person]))
  return marks.map((m) => ({ ...m, tester_name: names.get(m.tester) ?? 'Unknown person', person_name: names.get(m.person) ?? 'Unknown person' }))
}

/**
 * For rows of one Table the caller may read: whether each was created while acting, and whether
 * its last change was. The last change is the tester's only while the row is as that change left it.
 */
export async function actingMarks(table: unknown, rows: unknown, user: string) {
  if (typeof table !== 'string' || !Array.isArray(rows) || rows.length > 500 || rows.some((r) => typeof r !== 'string'))
    throw new AppError('ValidationError', 'Expected { table, rows: [row id, …] } with at most 500 rows')
  if (!rows.length) return {}
  const readable = (await getList(table, { fields: [ROW_KEY, 'updated_at'], filters: [[ROW_KEY, 'in', rows]], limit_page_length: rows.length, with_retired: true }, user)).data
  if (!readable.length) return {}
  const stamps = new Map(readable.map((r) => [String(r[ROW_KEY]), r.updated_at]))
  const changes = await sql`select ref_name, kind, tester, person, session, after->>'updated_at' as left_at from act_as_change
    where ref_table = ${(await getMeta(table)).name} and ref_name in ${sql([...stamps.keys()])} and kind <> 'deleted' and undone_at is null order by id`
  const out: Record<string, { created?: unknown; updated?: unknown }> = {}
  for (const change of await named(changes.map((c) => ({ ...c, tester: String(c.tester), person: String(c.person) })))) {
    const mark = { tester: change.tester, tester_name: change.tester_name, person: change.person, person_name: change.person_name }
    const row = String((change as Row).ref_name)
    if ((change as Row).kind === 'created') (out[row] ??= {}).created = mark
    if (sameInstant((change as Row).left_at, stamps.get(row))) (out[row] ??= {}).updated = mark
  }
  return out
}

/** The session, for its tester or a System Manager; anyone else is refused. */
async function sessionFor(user: SessionUser, id: string, db: Db | TxSql = sql) {
  const [session] = await db`select id, tester, started_at, ended_at, undone_at, undone_by from act_as_session where id = ${id}`
  if (!session) throw new AppError('NotFoundError', 'That Act as session was not found')
  if (user.kind !== 'person' || (String(session.tester) !== user.row_id && !(await isPrivileged(user.row_id))))
    throw new AppError('PermissionError', 'Only the tester of this session or a System Manager can see or undo it')
  return session
}

const iso = (value: unknown) => (value == null ? null : new Date(value as string).toISOString())

/** The fields a change set, among those the person could read: [field, before, after]. */
function changedFields(change: Row): [string, unknown, unknown][] {
  if (change.kind !== 'changed') return []
  const before = change.before as Row
  const after = change.after as Row
  return (change.shown as string[]).filter((field) => !STAMPS.has(field) && JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null))
    .map((field) => [field, before[field] ?? null, after[field] ?? null])
}

/** One session's changes, in the order they were made, for its tester or a System Manager. */
export async function actSession(user: SessionUser, id: string) {
  const session = await sessionFor(user, id)
  const changes = await sql`select id, tester, person, ref_table, ref_name, kind, before, after, shown, title, created_at, undone_at, skipped
    from act_as_change where session = ${id} order by id`
  // A link opens as whoever the page is shown as: the person acted as while this sign-in still acts, else the caller.
  const [live] = user.sign_in ? await sql`select person from view_as_session where session_id = ${user.sign_in.session_id} and acting and ended_at is null and expires_at > now()` : []
  const opensAs = live ? String(live.person) : user.row_id
  const names = await actorNames([String(session.tester), ...(session.undone_by ? [String(session.undone_by)] : []), ...changes.map((c) => String(c.person))])
  const opens = new Map<string, boolean>()
  const out = []
  for (const change of changes) {
    const key = `${change.ref_table}\n${change.ref_name}`
    if (!opens.has(key)) opens.set(key, await readsRow(opensAs, String(change.ref_table), String(change.ref_name)))
    out.push({
      id: Number(change.id), table: String(change.ref_table), row: String(change.ref_name), title: (change.title as string | null) ?? String(change.ref_name),
      kind: String(change.kind), person: String(change.person), person_name: names.get(String(change.person)) ?? 'Unknown person',
      at: iso(change.created_at), changed: changedFields(change), can_open: opens.get(key)!,
      undone: change.undone_at != null, skipped: (change.skipped as string | null) ?? null,
    })
  }
  return {
    session: id, tester: String(session.tester), tester_name: names.get(String(session.tester)) ?? 'Unknown person',
    started_at: iso(session.started_at), ended_at: iso(session.ended_at), undone_at: iso(session.undone_at),
    undone_by_name: session.undone_by ? names.get(String(session.undone_by)) ?? 'Unknown person' : null,
    people: [...new Set(out.map((c) => c.person_name))],
    changes: out,
  }
}

const key = (meta: TableMeta) => meta.row_key

const BETWEEN = 'Someone else changed this row between two of the session\'s changes, so the earlier one is left.'

/** Why Undo leaves a Table's rows alone, or null when it can put them back. */
function unrestorable(meta: TableMeta | null): string | null {
  if (!meta || meta.kind !== 'table' || isBound(meta)) return 'Its Table is no longer there, or is kept outside Featherbase.'
  if (meta.name === 'Change Proposal') return 'It is a record the platform keeps (a change proposal and its decision), which Undo does not take back. Withdraw or undo it there.'
  if (meta.columns.some((c) => c.column_type === 'Sub-table')) return 'It has rows inside it (a grid), which Undo does not put back.'
  return null
}

/**
 * Undo a session: every row it changed goes back to how it was before, newest change first, in
 * one transaction. A row changed since by anyone outside the session is left as it is and listed
 * with the reason. The rows are written directly: no validation, trigger, script, email, webhook
 * or app code runs, so undoing sends nothing and cannot be refused by a rule the test tripped.
 * That is safe because each value put back is one the row held before, under those same rules.
 */
export async function undoActSession(user: SessionUser, id: string) {
  await sessionFor(user, id)
  const touched: { table: string; row: string; event: 'updated' | 'deleted' | 'created' }[] = []
  const result = await sql.begin(async (tx) => {
    const [session] = await tx`select id, tester, undone_at from act_as_session where id = ${id} for update`
    if (session!.undone_at != null) return { restored: 0, skipped: [], already_undone: true }
    const changes = await tx`select id, ref_table, ref_name, kind, before, after, title from act_as_change where session = ${id} order by id desc`
    // Per row: why it is left alone, or what Undo has put back so far.
    const rows = new Map<string, { table: string; row: string; title: string; reason?: string; from?: Row | null; to?: Row | null; meta?: TableMeta; stopped?: boolean }>()
    for (const change of changes) {
      const table = String(change.ref_table)
      const rowId = String(change.ref_name)
      const at = `${table}\n${rowId}`
      let state = rows.get(at)
      const meta = state?.meta ?? await getMeta(table).catch(() => null)
      const relation = meta && !unrestorable(meta) ? await tableRelation(meta.name) : null
      if (!state) {
        // The session's last change of this row: the row must still be as that change left it.
        state = { table, row: rowId, title: (change.title as string | null) ?? rowId, from: change.after as Row | null, meta: meta ?? undefined }
        rows.set(at, state)
        state.reason = unrestorable(meta) ?? undefined
        if (!state.reason) {
          const [current] = await tx`select updated_at from ${tx(relation!)} where ${tx(key(meta!))} = ${rowId} for update`
          if (change.kind === 'deleted') { if (current) state.reason = 'A row with this id was made again since.' }
          else if (!current) state.reason = 'It was deleted since.'
          else if (!sameInstant(current.updated_at, (change.after as Row).updated_at)) state.reason = 'It was changed again since, outside this session.'
        }
      }
      // An older change of a row already put back: the row must have been untouched between the two,
      // or what someone else did in between would be undone with it. The older change is left.
      if (!state.reason && state.to !== undefined && !state.stopped && state.to && change.after && !sameInstant((change.after as Row).updated_at, state.to.updated_at)) state.stopped = true
      if (state.stopped) {
        await tx`update act_as_change set skipped = ${BETWEEN} where id = ${Number(change.id)}`
        continue
      }
      if (!state.reason) {
        // A savepoint: a value the database no longer accepts (a link now gone, an id reused) skips this row only.
        state.reason = await tx.savepoint(async (sp) => {
          const stx = sp as unknown as Db
          if (change.kind === 'created') {
            const held = await retainedDocumentCounts(stx, table, rowId)
            if (held.comments || held.files || held.shares || held.references) return 'It has comments, files, shares or rows linking to it now.'
            await sp`delete from version where ref_table = ${table} and ref_name = ${rowId}`
            await sp`delete from ${sp(relation!)} where ${sp(key(meta!))} = ${rowId}`
          } else if (change.kind === 'deleted') {
            await sp`insert into ${sp(relation!)} select * from jsonb_populate_record(null::${sp(relation!)}, ${sp.json(change.before as never)})`
          } else {
            const before = change.before as Row
            const after = change.after as Row
            // updated_by always differs or is restored to itself, so there is always a field to set.
            const fields = Object.keys(before).filter((f) => f === 'updated_by' || (f !== 'updated_at' && f !== key(meta!) && JSON.stringify(before[f]) !== JSON.stringify(after[f])))
            // Stamped now, so an open form of the row knows it changed under it.
            await sp`update ${sp(relation!)} set (${sp(fields)}) = (select ${sp(fields)} from jsonb_populate_record(null::${sp(relation!)}, ${sp.json(before as never)})),
              updated_at = clock_timestamp() where ${sp(key(meta!))} = ${rowId}`
          }
          return undefined
        }).catch((error: unknown) => `It could not be put back: ${error instanceof Error ? error.message : 'the database refused it'}`)
        if (!state.reason) state.to = change.kind === 'created' ? null : change.before as Row
      }
      await tx`update act_as_change set undone_at = case when ${state.reason == null} then now() end, skipped = ${state.reason ?? null} where id = ${Number(change.id)}`
    }
    const restored = [...rows.values()].filter((r) => !r.reason)
    const skipped = [...rows.values()].filter((r) => r.reason)
    for (const r of restored) {
      touched.push({ table: r.table, row: r.row, event: r.to === null ? 'deleted' : r.from === null ? 'created' : 'updated' })
      // History says so on the row, once: what Undo put back. A row Undo removed has no history left.
      if (r.to && r.meta!.track_changes) {
        const changed = r.from ? r.meta!.columns.map((c) => c.column_name).filter((f) => f in r.to! && JSON.stringify(r.from![f] ?? null) !== JSON.stringify(r.to![f] ?? null))
          .map((f) => [f, r.from![f] ?? null, r.to![f] ?? null]) : []
        await tx`insert into version (row_id, created_by, updated_by, created_at, updated_at, submission_status, position, ref_table, ref_name, data)
          values (${randomBytes(5).toString('hex')}, ${user.row_id}, ${user.row_id}, clock_timestamp(), clock_timestamp(), 'draft', 0, ${r.table}, ${r.row},
            ${tx.json({ changed, undo: { session: id, by: user.row_id, restored: r.from === null } } as never)})`
      }
    }
    await tx`update act_as_session set undone_at = now(), undone_by = ${user.row_id} where id = ${id}`
    // A session still going carries on under a new session, so what is done next has its own list and Undo.
    const running = await tx`select session_id, person from view_as_session where act_session = ${id} and ended_at is null`
    if (running.length) await tx`update act_as_session set ended_at = now() where id = ${id} and ended_at is null`
    for (const row of running) {
      const next = `act_${randomUUID()}`
      await tx`insert into act_as_session (id, tester) values (${next}, ${String(session!.tester)})`
      await tx`update view_as_session set act_session = ${next} where session_id = ${String(row.session_id)}`
      await logAccess(String(session!.tester), 'act_as_start', { table: 'Person', row_id: String(row.person), method: 'act_as', scope: sessionScope(next), required: true }, tx)
    }
    await logAccess(user.row_id, 'act_as_undo', { table: 'Person', row_id: String(session!.tester), method: 'undo',
      scope: `session ${id}; ${restored.length} restored; ${skipped.length} skipped`, required: true }, tx)
    return { restored: restored.length, skipped: skipped.map((r) => ({ table: r.table, row: r.row, title: r.title, reason: r.reason! })), already_undone: false }
  })
  return { ...result, touched }
}
