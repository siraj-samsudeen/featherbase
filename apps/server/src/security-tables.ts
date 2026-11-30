import { AppError } from './errors'
import { isPrivileged } from './permissions'
import { getMeta } from './meta'
import { actingAs } from './view-as-context'
import { closedToActing } from './acting-tables'

// #437: the Tables that decide who may do what. Writing them is System
// Manager work whatever the Permission rows say: a grant on one of them must
// never be what stands between an ordinary role and every other grant. Reads
// stay governed by the normal permission checks. The store-scope Tables are
// ordinary instance Tables, but their rows decide which stores and groups a
// person's report covers, so they sit here too — until the go-live
// cut-over, when the instance's setup marks them `decides_scope` (#559) and
// their names leave this list (task 2.1 of feather-dash-installed-app). A
// Table marked `decides_scope` is guarded the same way (isSecurityTable). Server Scripts,
// Workflows and Assignment Rules make the system act on other people's rows
// on their behalf, so writing them is System Manager work as well.
//
// A sibling of #432's assertNotSystemWritten: called from the same public
// write entry points (document.ts, applyWorkflowAction), after it.
export const SECURITY_TABLES: ReadonlySet<string> = new Set([
  'Permission',
  'Permission Column',
  'Role',
  'Has Role',
  'Data Scope',
  'Share',
  'Sign In Method',
  'Identifier System',
  'Installed App',
  // #620: an app's settings and which roles carry its roles.
  'App Setting',
  'App Role Binding',
  // #1453: which app roles everyone the org chart gives a place holds.
  'Org Chart Role Rule',
  'Employee Section Map',
  'Section Ownership',
  'Store Manager',
  'Section Merchandise Map',
  'Section Name Alias',
  'Server Script',
  'Workflow',
  'Assignment Rule',
])

/** #559: a security Table is one named above, or one whose own definition
 *  marks it as deciding people's scope (`decides_scope`). The mark, not this
 *  list, is how an instance or an app protects its roster Tables. */
export async function isSecurityTable(table: string): Promise<boolean> {
  if (SECURITY_TABLES.has(table)) return true
  const meta = await getMeta(table).catch(() => null)
  return meta?.decides_scope === true
}

/** Person columns that change what a person may do: only a System Manager
 *  sets them on an existing person (roles, and expecting Google or Microsoft
 *  sign-in, also on a new one: #473 — it lets an account link by address alone). */
const PERSON_ACCESS_COLUMNS = ['roles', 'enabled', 'expects_google_sign_in', 'expects_microsoft_sign_in'] as const

/** Workflows and Assignment Rules write directly, outside the save path.
 *  They may target neither access data nor an upload-managed storage path. */
export async function directWriteRestriction(table: string, column: string): Promise<'access' | 'upload' | null> {
  if (await isSecurityTable(table)
    || (table === 'Person' && (PERSON_ACCESS_COLUMNS as readonly string[]).includes(column))) return 'access'
  if (table === 'File' && column === 'file_url') return 'upload'
  return null
}

export async function assertDirectWriteAllowed(table: string, column: string, what: string): Promise<void> {
  const restriction = await directWriteRestriction(table, column)
  if (restriction)
    throw new AppError('ValidationError',
      `${what} cannot write ${table}.${column}: ${restriction === 'access' ? 'it decides who can do what' : 'it is managed by uploads'}`,
      { [what === 'A workflow' ? 'state_field' : 'assign_to_field']: restriction === 'access' ? 'not an access column' : 'managed by uploads' })
}

export function securityRefusal(what: string): AppError {
  return new AppError('PermissionError', `Only a System Manager can change ${what}`)
}

/** Refuse a write to a security Table unless the writer is privileged.
 *  `trusted` is the save's skipPermissions flag: a surface trusted to bypass
 *  ordinary grants (a change proposal) is still not trusted with access control. */
export async function assertSecurityWriter(
  table: string,
  user: string,
  opts: { trusted?: boolean } = {},
): Promise<void> {
  // #1469: while acting as someone, the Tables that hold people, access and settings are closed to everyone.
  if (actingAs() && (await closedToActing(table)))
    throw new AppError('PermissionError', `${table} rows cannot be changed while acting as someone`)
  if (!(await isSecurityTable(table))) return
  if (!opts.trusted && (await isPrivileged(user))) return
  throw securityRefusal(`${table} rows`)
}
