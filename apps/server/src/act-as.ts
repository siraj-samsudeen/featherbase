// #1469: Act as, the part that remembers. A tester acting as a person changes rows as that person
// (view-as.ts decides who a request runs as). Here every such change is recorded, in the change's
// own transaction, from the session the server keeps: who really did it, as whom, and the row
// before and after. No request can set or drop the record. From it come the mark beside "created
// by" and "last changed by", the list of what a session changed, and Undo.
import { randomBytes, randomUUID } from 'node:crypto'
import { sql, type TxSql } from './db'
import { PERSON_STAMPS } from 'shared'
import { AppError } from './errors'
import { logAccess } from './audit'
import { actorNames } from './actor-names'
import type { SessionUser } from './auth'
import type { HookContext } from './controllers'
import { getList } from './query'
import { getMeta, ROW_KEY, type TableMeta } from './meta'
import { filterReadFields, isPrivileged, permittedColumns } from './permissions'
import { writeRetirement } from './document'
import { afterCommitOf } from './action-transaction'
import { getSystemSettings } from './settings'
import { readsRow } from './runtime-mail'
import { isBound } from './sources/dispatch'
import { canRetire, tableRelation } from './table-engine'
import { gridRows } from './grid-rows'
import { actingAs, asOneself, type ActingMark } from './view-as-context'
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
    // A grid's rows before the change: as the save path kept them before writing the new ones, or as they
    // are, where the change left the grids alone (a retirement, a change that sent none, a delete).
    before: kind === 'created' ? null : ctx.tx.json(image(ctx.meta, kind === 'deleted' ? ctx.row : ctx.old!, ctx.oldGrids ?? await gridRows(ctx.meta, rowId, ctx.tx))) as never,
    after: kind === 'deleted' ? null : ctx.tx.json(image(ctx.meta, ctx.row, await gridRows(ctx.meta, rowId, ctx.tx))) as never,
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

/** Where a change's snapshot keeps the row's grids (#1498): their rows as stored, by grid column. */
const GRIDS = '_grids'
const gridColumns = (meta: TableMeta) => meta.columns.filter((c) => c.column_type === 'Sub-table')

/** A row as stored, its grids' rows beside it under GRIDS rather than as the hook carries them. */
function image(meta: TableMeta, row: Row, grids: Record<string, Row[]> | null): never {
  const names = new Set(gridColumns(meta).map((c) => c.column_name))
  const own = Object.fromEntries(Object.entries(row).filter(([key]) => !names.has(key)))
  return JSON.parse(JSON.stringify(grids ? { ...own, [GRIDS]: grids } : own)) as never
}

const sameInstant = (a: unknown, b: unknown) => a != null && b != null && new Date(a as string).getTime() === new Date(b as string).getTime()

export interface ColumnMark { tester: string; person: string }

/**
 * The one reading of the Act as record for who is named on rows (#1496): for each row (its current
 * values) and each person column, the change made while acting that put that person there, if any.
 * - `created_by`: the row was created while acting. Undo retires such a row rather than removing it, so
 *   the mark outlives Undo.
 * - `updated_by`: the row's last change was made while acting; only while the row is as that change left it.
 * - `retired_by`: the row's current retirement was made while acting (the same `retired_at`).
 * - any other person column (an app's "decided by"): the latest change made while acting that set the
 *   column to its value, acting as that very person, unless Undo took it back or the row's history shows the
 *   column set again since without acting (a person deciding again themself).
 */
export async function actingByColumn(table: string, rows: Map<string, Row>, columns: string[]): Promise<Map<string, Record<string, ColumnMark>>> {
  const out = new Map<string, Record<string, ColumnMark>>()
  const changes = await sql`select ref_name, kind, tester, person, before, after, created_at, undone_at from act_as_change
    where ref_table = ${table} and ref_name in ${sql([...rows.keys()])} and kind <> 'deleted' order by id`
  const found = new Map<string, { mark: ColumnMark; at: Date }>()
  for (const change of changes) {
    const rowId = String(change.ref_name)
    const row = rows.get(rowId)!
    const before = (change.before ?? {}) as Row
    const after = (change.after ?? {}) as Row
    const mark = { tester: String(change.tester), person: String(change.person) }
    const kept = change.kind === 'created' || change.undone_at == null
    for (const column of columns) {
      const hit = column === 'created_by' ? change.kind === 'created'
        : column === 'updated_by' ? sameInstant(after.updated_at, row.updated_at)
          : column === 'retired_by' ? kept && row.retired_by != null && sameInstant(after.retired_at, row.retired_at)
            : kept && row[column] != null && String(row[column]) === mark.person && String(after[column] ?? '') === mark.person
              && (change.kind === 'created' || String(before[column] ?? '') !== mark.person)
      if (hit) found.set(`${rowId}\n${column}`, { mark, at: new Date(change.created_at as string) })
    }
  }
  // An app's column set again since without acting is no longer the tester's.
  const appColumns = columns.filter((c) => !(PERSON_STAMPS as readonly string[]).includes(c))
  const marked = [...found.keys()].filter((k) => appColumns.includes(k.split('\n')[1]!))
  if (marked.length) {
    const since = new Date(Math.min(...marked.map((k) => found.get(k)!.at.getTime())))
    const later = await sql`select ref_name, created_at, data->'changed' as changed from version
      where ref_table = ${table} and ref_name in ${sql([...new Set(marked.map((k) => k.split('\n')[0]!))])}
        and created_at >= ${since} and not (data ? 'acting')`
    for (const version of later)
      for (const [field] of (version.changed ?? []) as [string][]) {
        const key = `${String(version.ref_name)}\n${field}`
        const hit = found.get(key)
        if (hit && new Date(version.created_at as string) > hit.at) found.delete(key)
      }
  }
  for (const [key, { mark }] of found) {
    const [rowId, column] = key.split('\n') as [string, string]
    ;(out.get(rowId) ?? out.set(rowId, {}).get(rowId)!)[column] = mark
  }
  return out
}

/** The person stamps a Table has: `retired_by` only where its rows can be retired. */
export const stampsOf = (meta: TableMeta) => PERSON_STAMPS.filter((c) => c !== 'retired_by' || canRetire(meta))

/**
 * For rows of one Table the caller may read: whether each was created while acting, whether its
 * last change was, and whether it was retired while acting. The last change is the tester's only while
 * the row is as that change left it.
 */
export async function actingMarks(table: unknown, rows: unknown, user: string) {
  if (typeof table !== 'string' || !Array.isArray(rows) || rows.length > 500 || rows.some((r) => typeof r !== 'string'))
    throw new AppError('ValidationError', 'Expected { table, rows: [row id, …] } with at most 500 rows')
  if (!rows.length) return {}
  const meta = await getMeta(table)
  const stamps = stampsOf(meta)
  const retires = stamps.includes('retired_by')
  const readable = (await getList(table, { fields: [ROW_KEY, 'updated_at', ...(retires ? ['retired_at', 'retired_by'] : [])], filters: [[ROW_KEY, 'in', rows]],
    limit_page_length: rows.length, with_retired: true }, user)).data
  if (!readable.length) return {}
  const marks = await actingByColumn(meta.name, new Map(readable.map((r) => [String(r[ROW_KEY]), r])), [...stamps])
  const names = await actorNames([...marks.values()].flatMap((m) => Object.values(m).flatMap((x) => [x.tester, x.person])))
  const named = (m: ColumnMark) => ({ tester: m.tester, tester_name: names.get(m.tester) ?? 'Unknown person', person: m.person, person_name: names.get(m.person) ?? 'Unknown person' })
  const out: Record<string, { created?: unknown; updated?: unknown; retired?: unknown }> = {}
  for (const [row, m] of marks) out[row] = { ...(m.created_by ? { created: named(m.created_by) } : {}), ...(m.updated_by ? { updated: named(m.updated_by) } : {}),
    ...(m.retired_by ? { retired: named(m.retired_by) } : {}) }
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

/**
 * #1508: the signed-in tester's own Act as sessions, newest first: those started today (the instance's time zone),
 * or with `all`, every one. Each with how many rows it changed and as whom, so a change made in an earlier session
 * can be found and undone. Only the caller's own; anyone else's stay on the Access Log.
 */
export async function mySessions(user: SessionUser, all = false) {
  const zone = (await getSystemSettings()).time_zone || 'Asia/Kolkata'
  const sessions = await sql`select s.id, s.started_at, s.ended_at, s.undone_at,
      (select count(*)::int from act_as_change c where c.session = s.id) as changes,
      coalesce((select array_agg(distinct c.person) from act_as_change c where c.session = s.id), '{}') as people
    from act_as_session s
    where s.tester = ${user.row_id}
      and (${all} or s.started_at >= (date_trunc('day', now() at time zone ${zone}) at time zone ${zone}))
    order by s.started_at desc, s.id desc limit 200`
  const names = await actorNames(sessions.flatMap((s) => s.people as string[]))
  return { sessions: sessions.map((s) => ({ id: String(s.id), started_at: iso(s.started_at), ended_at: iso(s.ended_at), undone_at: iso(s.undone_at),
    changes: Number(s.changes), people: (s.people as string[]).map((p) => names.get(p) ?? 'Unknown person').sort() })) }
}

const key = (meta: TableMeta) => meta.row_key

const BETWEEN = 'Someone else changed this row between two of the session\'s changes, so the earlier one is left.'

/** Why Undo leaves a Table's rows alone, or null when it can put them back. */
function unrestorable(meta: TableMeta | null): string | null {
  if (!meta || meta.kind !== 'table' || isBound(meta)) return 'Its Table is no longer there, or is kept outside Featherbase.'
  if (meta.name === 'Change Proposal') return 'It is a record the platform keeps (a change proposal and its decision), which Undo does not take back. Withdraw or undo it there.'
  return null
}

/** A row's grids put back as a snapshot holds them: today's rows go, the snapshot's come back. */
async function restoreGrids(sp: TxSql, meta: TableMeta, rowId: string, grids: Record<string, Row[]> | undefined) {
  if (!grids) return
  for (const grid of gridColumns(meta)) {
    const relation = await tableRelation(grid.row_table!)
    await sp`delete from ${sp(relation)} where parent = ${rowId} and parenttype = ${meta.name} and parentfield = ${grid.column_name}`
    for (const line of grids[grid.column_name] ?? [])
      await sp`insert into ${sp(relation)} select * from jsonb_populate_record(null::${sp(relation)}, ${sp.json(line as never)})`
  }
}

/** The reason a retired row reads, so its history says why it went. */
const undoneReason = (session: string) => `Undone: Act as session ${session}`

/**
 * Undo a session: every row it changed goes back to how it was before, newest change first, in
 * one transaction. A row the session made is retired, never deleted, so its history and who made
 * it stay (#1498): through the Table's own rules, told it is an undo, which may refuse it. A row
 * it changed or deleted is put back with its grids' rows, written directly: no validation, trigger,
 * script, email, webhook or app code runs for those, so they cannot be refused by a rule the test
 * tripped. That is safe because each value put back is one the row held before, under those rules.
 * A row changed since by anyone outside the session is left as it is and listed with the reason.
 * Undo is the signed-in person's own act, never one made while acting, even from inside a session.
 */
export function undoActSession(user: SessionUser, id: string) {
  return asOneself(() => undoAsOneself(user, id))
}

async function undoAsOneself(user: SessionUser, id: string) {
  await sessionFor(user, id)
  const touched: { table: string; row: string; event: 'updated' | 'deleted' | 'created' }[] = []
  // A hook's after-commit effects wait for Undo's commit, and go with a row Undo leaves.
  const result = await afterCommitOf(() => sql.begin(async (tx) => {
    const [session] = await tx`select id, tester, undone_at from act_as_session where id = ${id} for update`
    if (session!.undone_at != null) return { retired: 0, restored: 0, skipped: [], already_undone: true }
    // Each row's changes, newest first; rows in the order of their newest change.
    const byRow = new Map<string, Row[]>()
    for (const change of await tx`select id, ref_table, ref_name, kind, before, after, title from act_as_change where session = ${id} order by id desc`) {
      const at = `${String(change.ref_table)}\n${String(change.ref_name)}`
      byRow.get(at)?.push(change) ?? byRow.set(at, [change])
    }
    const rows: { table: string; row: string; title: string; reason?: string; from: Row | null; to?: Row | null; meta?: TableMeta }[] = []
    const mark = (change: Row, reason: string | null) =>
      tx`update act_as_change set undone_at = case when ${reason == null} then now() end, skipped = ${reason} where id = ${Number(change.id)}`
    for (const changes of byRow.values()) {
      const newest = changes[0]!
      const table = String(newest.ref_table)
      const rowId = String(newest.ref_name)
      const meta = await getMeta(table).catch(() => null)
      const state: (typeof rows)[number] = { table, row: rowId, title: (newest.title as string | null) ?? rowId, from: newest.after as Row | null, meta: meta ?? undefined }
      // Made and deleted within the session: it was not there before, nor after. Nothing to undo.
      if (changes.at(-1)!.kind === 'created' && newest.kind === 'deleted') {
        for (const change of changes) await mark(change, null)
        continue
      }
      rows.push(state)
      state.reason = unrestorable(meta) ?? undefined
      const relation = state.reason ? null : await tableRelation(meta!.name)
      if (!state.reason) {
        // The session's last change of this row: the row must still be as that change left it.
        const [current] = await tx`select updated_at from ${tx(relation!)} where ${tx(key(meta!))} = ${rowId} for update`
        if (newest.kind === 'deleted') { if (current) state.reason = 'A row with this id was made again since.' }
        else if (!current) state.reason = 'It was deleted since.'
        else if (!sameInstant(current.updated_at, (newest.after as Row).updated_at)) state.reason = 'It was changed again since, outside this session.'
      }
      if (state.reason) {
        for (const change of changes) await mark(change, state.reason)
        continue
      }
      // The row is one unit: each of its changes is taken back, newest first, in one savepoint, so a step
      // refused (a value the database no longer accepts, the Table's rule refusing to retire) leaves the
      // whole row as it was. An older change is taken back only if nobody changed the row between it and
      // the next: what someone else did in between would be undone with it, so it and older ones are left.
      const undone: Row[] = []
      state.reason = await tx.savepoint(async (sp) => {
        let to: Row | null | undefined
        for (const change of changes) {
          if (to && change.after && !sameInstant((change.after as Row).updated_at, to.updated_at)) break
          if (change.kind === 'created') {
            if (!canRetire(meta!)) return 'Its Table\'s rows cannot be retired, and Undo never deletes.'
            const [existing] = await sp`select * from ${sp(relation!)} where ${sp(key(meta!))} = ${rowId} for update`
            await writeRetirement(sp as unknown as Db, meta!, existing as Row, user.row_id, undoneReason(id), { session: id })
          } else if (change.kind === 'deleted') {
            const before = change.before as Row
            await sp`insert into ${sp(relation!)} select * from jsonb_populate_record(null::${sp(relation!)}, ${sp.json(before as never)})`
            await restoreGrids(sp, meta!, rowId, before[GRIDS] as Record<string, Row[]> | undefined)
          } else {
            const before = change.before as Row
            const after = change.after as Row
            // updated_by always differs or is restored to itself, so there is always a field to set.
            const fields = Object.keys(before).filter((f) => f === 'updated_by' || (f !== 'updated_at' && f !== GRIDS && f !== key(meta!) && JSON.stringify(before[f]) !== JSON.stringify(after[f])))
            // Stamped now, so an open form of the row knows it changed under it.
            await sp`update ${sp(relation!)} set (${sp(fields)}) = (select ${sp(fields)} from jsonb_populate_record(null::${sp(relation!)}, ${sp.json(before as never)})),
              updated_at = clock_timestamp() where ${sp(key(meta!))} = ${rowId}`
            if (JSON.stringify(before[GRIDS] ?? null) !== JSON.stringify(after[GRIDS] ?? null)) await restoreGrids(sp, meta!, rowId, before[GRIDS] as Record<string, Row[]> | undefined)
          }
          to = change.kind === 'created' ? null : change.before as Row
          undone.push(change)
        }
        state.to = to
        return undefined
      }).catch((error: unknown) => error instanceof AppError ? error.message : `It could not be put back: ${error instanceof Error ? error.message : 'the database refused it'}`)
      for (const change of changes)
        await mark(change, state.reason ?? (undone.includes(change) ? null : BETWEEN))
    }
    const done = rows.filter((r) => !r.reason)
    const skipped = rows.filter((r) => r.reason)
    const retired = done.filter((r) => r.to === null)
    const restored = done.filter((r) => r.to !== null)
    for (const r of done) {
      touched.push({ table: r.table, row: r.row, event: r.to === null ? 'updated' : r.from === null ? 'created' : 'updated' })
      // History says so on the row, once: what Undo put back. A retired row's history says it was retired, and why.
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
      scope: `session ${id}; ${retired.length} retired; ${restored.length} restored; ${skipped.length} skipped`, required: true }, tx)
    return { retired: retired.length, restored: restored.length, skipped: skipped.map((r) => ({ table: r.table, row: r.row, title: r.title, reason: r.reason! })), already_undone: false }
  }))
  return { ...result, touched }
}
