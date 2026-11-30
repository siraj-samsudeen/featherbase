import { linkTargetNames } from './views'
import { sql } from './db'
import { getDoc } from './document'
import { getMeta } from './meta'
import { tableRelation } from './table-engine'
import { AppError } from './errors'
import { PLATFORM_SCHEMA } from './platform-schema'
import { anyTableLinkCount } from './any-table-link'
import { actorNames } from './actor-names'
import type { ActingMark } from './view-as-context'

// Platform records that name one row by its id in plain text, beside a column
// naming its Table: its timeline, attachments, shares, assignments, tags,
// notifications, emails, access entries and row-level data scopes. No
// foreign key ties them to the row, so renaming carries them along here.
// test/document-activity.test.ts holds this list equal to the person
// registry's conditional ids, so a new such column cannot be missed.
export const ROW_ID_HOLDERS = [
  { relation: 'access_log', tableColumn: 'ref_table', nameColumn: 'reference_name' },
  // #1469: what a session changed while acting follows the row it names.
  { relation: 'act_as_change', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'change_proposal', tableColumn: 'target_table', nameColumn: 'target_row' },
  { relation: 'change_proposal', tableColumn: 'target_table', nameColumn: 'result_row' },
  { relation: 'comment', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'data_scope', tableColumn: 'allow_table', nameColumn: 'for_value' },
  { relation: 'email_queue', tableColumn: 'ref_table', nameColumn: 'reference_name' },
  { relation: 'file', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'import_source', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'import_conflict', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'notification_log', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'request_log', tableColumn: 'ref_table', nameColumn: 'ref_row' },
  { relation: 'share', tableColumn: 'share_table', nameColumn: 'share_name' },
  { relation: 'tag_link', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'todo', tableColumn: 'ref_table', nameColumn: 'reference_name' },
  { relation: 'version', tableColumn: 'ref_table', nameColumn: 'ref_name' },
  { relation: 'workflow_action', tableColumn: 'ref_table', nameColumn: 'ref_name' },
] as const

/** Repoint every platform record naming `table` row `oldId` to `newId`.
 *  The caller holds the renamed row's lock inside its transaction. */
export async function repointRowActivity(tx: typeof sql, table: string, oldId: string, newId: string) {
  // A tag the target id already carries (left by an earlier row of that id)
  // would collide on tag_link's key; the row keeps one copy of it.
  await tx`
    delete from ${tx(`${PLATFORM_SCHEMA}.tag_link`)} old
    where old.ref_table = ${table} and old.ref_name = ${oldId}
      and exists (select 1 from ${tx(`${PLATFORM_SCHEMA}.tag_link`)} t
                  where t.ref_table = ${table} and t.ref_name = ${newId} and t.tag = old.tag)`
  for (const { relation, tableColumn, nameColumn } of ROW_ID_HOLDERS)
    await tx`
      update ${tx(`${PLATFORM_SCHEMA}.${relation}`)} set ${tx(nameColumn)} = ${newId}
      where ${tx(tableColumn)} = ${table} and ${tx(nameColumn)} = ${oldId}`
}

// Internal callers must authorize and lock the source row first. Counts may
// include hidden activity, but never expose its values or another row's ID.
// A row with any of these is refused deletion, so no one's work is lost
// (#321; app rows have always been).
export async function retainedActivityCounts(tx: typeof sql, table: string, rowId: string) {
  const [counts] = await tx`
    select (select count(*)::int from comment where ref_table = ${table} and ref_name = ${rowId}) as comments,
           (select count(*)::int from version where ref_table = ${table} and ref_name = ${rowId}
              and data->>'created' is distinct from 'true') as versions,
           (select count(*)::int from file where ref_table = ${table} and ref_name = ${rowId}) as files,
           (select count(*)::int from share where share_table = ${table} and share_name = ${rowId}) as shares`
  return { comments: Number(counts.comments), versions: Number(counts.versions),
    files: Number(counts.files), shares: Number(counts.shares) }
}

const KINDS: Record<string, [string, string]> = {
  comments: ['comment', 'comments'], versions: ['history entry', 'history entries'],
  files: ['attachment', 'attachments'], shares: ['share', 'shares'],
  references: ['row linking to it', 'rows linking to it'],
}

// #859: what a refused delete offers, on a Table whose rows can be retired.
export const RETIRE_INSTEAD = 'Retire it instead to take it out of use and keep its history.'
// #1060: a grant is never retired, since retiring never changes who may see
// what. It ends in the permission matrix, which keeps its history (#1034).
export const UNTICK_INSTEAD = 'To end the grant, untick it in the permission matrix: its history stays.'

/** What a refused delete of a row of `table` offers instead, if anything. */
export type DeleteInstead = { advice: string; fields: Record<string, string> } | null
export function deleteInstead(table: string, retirable: boolean): DeleteInstead {
  if (table === 'Permission') return { advice: UNTICK_INSTEAD, fields: {} }
  return retirable ? { advice: RETIRE_INSTEAD, fields: { retire: 'available' } } : null
}

/** Refuse a delete while the row has retained activity, naming each kind and
 *  its count, e.g. "it has 2 comments and 1 history entry". `label` names
 *  the row as the caller reads it, looked up only on a refusal (#959). */
export async function assertNothingRetained(counts: Record<string, number>, instead: DeleteInstead, label: () => Promise<string>): Promise<void> {
  const held = Object.entries(counts).filter(([, n]) => n > 0)
    .map(([kind, n]) => `${n} ${KINDS[kind]?.[n === 1 ? 0 : 1] ?? kind}`)
  if (!held.length) return
  const list = held.length === 1 ? held[0] : `${held.slice(0, -1).join(', ')} and ${held.at(-1)}`
  throw new AppError('ValidationError', `${await label()} cannot be deleted: it has ${list}${instead ? `. ${instead.advice}` : ''}`,
    { ...Object.fromEntries(Object.entries(counts).map(([key, count]) => [key, String(count)])), ...instead?.fields })
}

export async function retainedDocumentCounts(tx: typeof sql, table: string, rowId: string) {
  const activity = await retainedActivityCounts(tx, table, rowId)
  let references = 0
  // #1021: a link to a view of it counts too.
  const columns = await tx`select parent, column_name from column_def where column_type = 'Reference' and reference_table in ${tx(await linkTargetNames(table, tx))}`
  for (const column of columns) {
    const meta = await getMeta(String(column.parent))
    if (meta.data_source || meta.kind === 'settings') throw new AppError('ValidationError', 'Deletion cannot prove references from nonlocal Tables')
    const [count] = await tx`select count(*)::int as n from ${tx(await tableRelation(meta.name))} where ${tx(String(column.column_name))} = ${rowId}`
    references += Number(count.n)
  }
  // #881: links to it from a link to a row of any Table count the same.
  references += await anyTableLinkCount(tx, table, rowId)
  return { comments: activity.comments, versions: activity.versions, references,
    files: activity.files, shares: activity.shares }
}

export async function documentActivity(table: string, name: string, user: string) {
  const visibleDoc = await getDoc(table, name, user)
  const visibleFields = new Set(Object.keys(visibleDoc))
  const [comments, versions] = await Promise.all([
    // #1469: with who really wrote it, for a comment made by a tester acting as its author.
    sql`select c.row_id, c.content, c.created_by, c.created_at, a.tester, a.person from comment c
        left join act_as_change a on a.ref_table = 'Comment' and a.ref_name = c.row_id and a.kind = 'created'
        where c.ref_table = ${table} and c.ref_name = ${name} order by c.created_at asc`,
    sql`select data, created_by, created_at from version
        where ref_table = ${table} and ref_name = ${name} order by created_at asc`,
  ])
  // Only authors of this already-authorized row's activity are resolved.
  // This does not grant the caller access to the Person directory or emails.
  // #829: the row's own creator is resolved too. A source-bound row has none.
  const ids = [...new Set([...comments, ...versions, visibleDoc].map(entry => entry.created_by).filter(id => id != null).map(String))]
  // #1224: one helper names people, service accounts and system steps alike.
  const names = await actorNames(ids)
  const withAuthor = (entry: Record<string, unknown>) => ({
    ...entry,
    author_name: names.get(String(entry.created_by)) ?? 'Unknown person',
  })
  // #1469: a change made while acting names the tester and the person acted as.
  const acted = [...versions.flatMap((version) => (version.data as { acting?: ActingMark } | null)?.acting ?? []),
    ...comments.filter((comment) => comment.tester).map((comment) => ({ tester: String(comment.tester), person: String(comment.person) }))]
  const actedNames = await actorNames(acted.flatMap((mark) => [mark.tester, mark.person]))
  const marks = new Map(acted.map((mark) => [mark.tester + mark.person, { tester: mark.tester, person: mark.person,
    tester_name: actedNames.get(mark.tester) ?? 'Unknown person', person_name: actedNames.get(mark.person) ?? 'Unknown person' }]))
  const visibleVersions = versions.map((version) => {
    const data = version.data as { changed?: [string, unknown, unknown][]; created?: boolean; import_run?: string; resolution?: { field: string; decision: string; incoming: unknown }; retirement?: { action: string; reason?: string }; agent?: { token_id: string; token_label: string }; acting?: ActingMark; undo?: { session: string; by: string; restored: boolean } } | null
    return {
      ...withAuthor(version),
      data: {
        ...(data?.created ? { created: true } : {}),
        ...(data?.import_run ? { import_run: data.import_run } : {}),
        // #1083 (D8): made by an agent through /mcp, with this access token.
        ...(data?.agent ? { agent: data.agent } : {}),
        // #1469: made by a tester acting as the person, and what an Undo put back.
        ...(data?.acting ? { acting: marks.get(data.acting.tester + data.acting.person) } : {}),
        ...(data?.undo ? { undo: data.undo } : {}),
        // #859: who retired or reactivated the row, and why.
        ...(data?.retirement ? { retirement: data.retirement } : {}),
        ...(data?.resolution && visibleFields.has(data.resolution.field) ? { resolution: data.resolution } : {}),
        changed: (data?.changed ?? []).filter(([field]) => visibleFields.has(field)),
      },
    }
  })
  // #829: who made the row, and when, opens its Activity.
  const created = withAuthor({ created_by: visibleDoc.created_by, created_at: visibleDoc.created_at })
  return { created, comments: comments.map(({ tester, person, ...comment }) => ({ ...withAuthor(comment), ...(tester ? { acting: marks.get(String(tester) + String(person)) } : {}) })), versions: visibleVersions }
}
