import { AppError } from './errors'
import { getMeta } from './meta'
import { isServiceAccountId } from './opaque-id'
import { viewingAs } from './view-as-context'

// #1010: a permission refusal is read by whoever was refused, so it speaks to
// them ("you") and names the Table by its label. It never shows a principal id
// or an internal Table name the reader can't act on. A service account's
// refusal is also read by the admin who looks at its failed job, so it says
// "this service account" instead of "you".
export async function tableWords(table: string): Promise<string> {
  try {
    return (await getMeta(table)).label?.trim() || table
  } catch {
    return table
  }
}

/** What a change attempted while viewing as someone is answered with. */
export const viewAsReadOnly = (name: string) => `View as is read-only: nothing is changed while you view as ${name}. Exit View as to change it as yourself.`

export function refusalSubject(principal: string): string {
  return isServiceAccountId(principal) ? "This service account doesn't" : "You don't"
}

/** `You don't have read permission on Task discussion.` */
export async function permissionRefusal(principal: string, table: string, action: string): Promise<AppError> {
  // #1466: while viewing as someone nothing is changed, whatever that person may change: say that, not that
  // "you" lack a permission (the reader is the tester, and the permission asked about is the person's)
  const viewing = viewingAs()
  if (viewing && action !== 'read' && action !== 'read_identifiers') return new AppError('PermissionError', viewAsReadOnly(viewing.name))
  return new AppError('PermissionError', `${refusalSubject(principal)} have ${action} permission on ${await tableWords(table)}.`)
}
