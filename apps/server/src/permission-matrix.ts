// SET-003: a Table's grants as the simple matrix shows them, one line of ticks per role, and one role's line saved.
import { sql, withTransaction } from './db'
import { revokeGrant, saveDoc } from './document'
import { AppError } from './errors'

// The existing simple matrix is a presentation of operation contributions.
// Granular selections and scoped contributions are edited as Permission Rows;
// this coarse editor must never replace them with broader permissions.
export const MATRIX_OPERATIONS = {
  can_read: 'read', can_write: 'update', can_create: 'create', can_delete: 'delete',
  can_submit: 'submit', can_cancel: 'cancel', can_amend: 'amend',
} as const

export interface PermissionMatrix { table: string; roles: string[]; perms: ({ role: string } & Record<string, boolean>)[] }

export async function permissionMatrix(table: string): Promise<PermissionMatrix> {
  const roles = (await sql`select row_id from role order by row_id`).map((r) => r.row_id as string)
  // The basic Rows the matrix edits; a contribution that depends on another
  // grant is not a tick of its own.
  const rows = await sql`select role, operation from permission where ref_table = ${table}
    and parent_permission is null and requires_permission is null`
  const perms = roles.map((role) => ({ role, ...Object.fromEntries(Object.entries(MATRIX_OPERATIONS)
    .map(([flag, operation]) => [flag, rows.some((row) => row.role === role && row.operation === operation)])) })) as PermissionMatrix['perms']
  return { table, roles, perms }
}

/** One role's line of the matrix, saved whole: each flag ticked or not. */
export async function setMatrixRole(table: string, role: string, flags: Record<string, unknown>, user: string): Promise<void> {
  await withTransaction(async () => {
    // The matrix is the basic-level Rows of one role, as its one flag Row was:
    // added operations keep that Row's creator restriction and app ownership.
    const existing = await sql`select * from permission where ref_table = ${table} and role = ${role}
      and parent_permission is null and requires_permission is null for update`
    const shapes = new Set(existing.map((row) => `${String(row.scope_mode)} ${String(row.owner_app ?? '')}`))
    if (existing.some((row) => row.column_rule !== 'basic') || shapes.size > 1)
      throw new AppError('ValidationError', 'Edit the individual Permission Rows to preserve their scopes and Column selections')
    const [shape] = existing
    // Clearing the last tick would forget the creator restriction or app
    // ownership, and ticking again would grant wider than the role ever held.
    if (shape && (shape.scope_mode !== 'all' || shape.owner_app) && !Object.keys(MATRIX_OPERATIONS).some((flag) => flags[flag]))
      throw new AppError('ValidationError', 'Edit the individual Permission Rows to preserve their scopes and app ownership')
    for (const [flag, operation] of Object.entries(MATRIX_OPERATIONS)) {
      const contributions = existing.filter((row) => row.operation === operation)
      if (!flags[flag]) {
        for (const row of contributions) {
          // A deeper grant that needs this one would be gone for good, where
          // clearing the old flag left it to work again when ticked back.
          const dependents = await sql`select distinct role from permission
            where requires_permission = ${String(row.row_id)} or parent_permission = ${String(row.row_id)} order by role`
          if (dependents.length)
            throw new AppError('ValidationError', `Deeper access of ${dependents.map((d) => String(d.role)).join(', ')} needs this grant: edit the individual Permission Rows`)
          await revokeGrant(String(row.row_id), user)
        }
      } else if (!contributions.length) {
        const saved = await saveDoc('Permission', {
          ref_table: table, role, operation, scope_mode: shape?.scope_mode ?? 'all', column_rule: 'basic',
        }, user)
        if (shape?.owner_app) {
          await sql`update permission set owner_app = ${String(shape.owner_app)} where row_id = ${String(saved.row_id)}`
          // On the install ledger, so uninstalling the app removes it too.
          await sql`update installed_app set perms = coalesce(perms, '[]'::jsonb) || ${sql.json([String(saved.row_id)])} where name = ${String(shape.owner_app)}`
        }
      }
    }
  })
}
