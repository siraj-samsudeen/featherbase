import { randomBytes } from 'node:crypto'
import { sql, type Sql, type TxSql } from './db'
import { viewingAs } from './view-as-context'
import { PLATFORM_SCHEMA } from './platform-schema'

// PLAT-007: append-only audit logs. Written with direct inserts (not saveDoc)
// so an activity row can be recorded during login — before any session exists —
// and so a user can never mutate the record of their own actions.

function id(): string {
  return randomBytes(8).toString('hex')
}

// Only the platform's own schema counts: a same-named table elsewhere is not
// the audit log (#520).
async function tableExists(table: string, db: Sql | TxSql = sql): Promise<boolean> {
  const [row] = await db`
    select 1 from information_schema.tables where table_schema = ${PLATFORM_SCHEMA} and table_name = ${table}`
  return Boolean(row)
}

/** Record an activity. `user` is the ACTOR — the person who did it; a
 *  target person belongs in the operation text (person-identities, review
 *  B-M1). Sign-ins also record the method and whether it was test mode. */
export async function logActivity(
  user: string,
  operation: string,
  extra: { full_name?: string | null; ip_address?: string | null; sign_in_method?: string | null; test_mode?: boolean } = {},
): Promise<void> {
  // #1222: what is done while viewing as someone is the tester's doing, marked with whom.
  const as = viewingAs()
  if (as && user === as.person) {
    user = as.tester
    operation = `${operation} (${as.acting ? 'acting' : 'viewing'} as ${as.person})`.slice(0, 140)
  }
  if (!(await tableExists('activity_log'))) return
  const now = new Date()
  await sql`insert into activity_log ${sql({
    row_id: id(),
    created_by: user,
    updated_by: user,
    created_at: now,
    updated_at: now,
    submission_status: 'draft',
    user,
    operation,
    full_name: extra.full_name ?? null,
    ip_address: extra.ip_address ?? null,
    ...(extra.sign_in_method !== undefined ? { sign_in_method: extra.sign_in_method, test_mode: extra.test_mode === true } : {}),
  })}`
}

export async function logAccess(
  user: string,
  operation: string,
  ref: { table?: string; row_id?: string; method?: string; scope?: string; required?: boolean } = {},
  db: Sql | TxSql = sql,
): Promise<void> {
  // #1222: whatever is read while viewing as someone is the tester's doing.
  const as = viewingAs()
  if (as && user === as.person) {
    user = as.tester
    ref = { ...ref, scope: `${as.acting ? 'acting' : 'viewing'} as ${as.person}${ref.scope ? `; ${ref.scope}` : ''}`.slice(0, 140) }
  }
  if (!(await tableExists('access_log', db))) {
    if (ref.required) throw new Error('Required access audit is unavailable')
    return
  }
  const now = new Date()
  await db`insert into access_log ${db({
    row_id: id(),
    created_by: user,
    updated_by: user,
    created_at: now,
    updated_at: now,
    submission_status: 'draft',
    user,
    operation,
    ref_table: ref.table ?? null,
    reference_name: ref.row_id ?? null,
    method: ref.method ?? null,
    // What the read was limited to (`store=1501`), when it was (#409); the column arrives in 0109.
    ...(ref.scope === undefined ? {} : { scope: ref.scope }),
  })}`
}
