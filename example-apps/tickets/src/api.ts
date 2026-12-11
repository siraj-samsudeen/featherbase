// Tickets' calls into the platform: Shop Floor's app client (#1536, #1571), named for Tickets. The version header and
// the refusals are the client's; this file keeps Tickets' own types and names.
import { ApiError, appClient } from '@featherbase/shop-floor/app-client'
import { version } from '../package.json'

export { ApiError }
export type Ticket = {
  row_id: string
  title: string
  kind: string
  ticket_state: string
  assigned_to?: string
  public_update?: string
  updated_at: string
  owner: string
  // #1397: the ticket it sits under, and (on a parent's queue row) how many sit under it.
  parent_ticket?: string | null
  sub_tickets?: { count: number; open: number }
}
export type Session = {
  user: string | { row_id: string; full_name?: string; email?: string }
  capabilities: { support: boolean; verify: boolean; fulfill: boolean; assignable?: boolean }
  connections: unknown
  people?: { row_id: string; full_name: string }[]
  // From the platform's whoami: this person can open Tickets' settings in Admin.
  canManage?: boolean
}
export type RecordData = Record<string, unknown>
export type Detail = {
  ticket: Ticket
  details?: RecordData
  events: RecordData[]
  privateEvents?: RecordData[]
  verification?: RecordData
  approval?: RecordData
  capabilities?: Record<string, boolean>
  names?: Record<string, string>
  [key: string]: unknown
}
const tickets = appClient('tickets', version, { storedSignIn: true })

/** A lapsed sign-in, whenever it is noticed: sign in again and come back to Tickets. */
async function signedInStill<T>(call: Promise<T>): Promise<T> {
  try {
    return await call
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      window.location.assign('/featherbase/login?next=%2Ftickets%2F')
      throw new ApiError('Sign in to continue.', 401)
    }
    throw error
  }
}
export async function read<T>(name: string, payload: object = {}): Promise<T> {
  return (await signedInStill(tickets.read<{ answer: T }>(name, payload as Record<string, unknown>))).answer
}
export function action(name: string, payload: object) {
  return signedInStill(tickets.act<{ ticket: Ticket }>(name, payload as Record<string, unknown>))
}
type Capabilities = { manage?: boolean; tables?: string[] }
let capabilities: { token: string | null; answer: Promise<Capabilities> } | undefined
/** The platform's whoami capabilities for this person, asked once per signed-in session; none when it can't answer. */
function platformCapabilities(): Promise<Capabilities> {
  const token = localStorage.getItem('fc_token')
  if (capabilities?.token === token) return capabilities.answer
  const answer = tickets.signedIn<{ capabilities?: Capabilities }>().then(me => me.capabilities ?? {}, () => ({}))
  capabilities = { token, answer }
  return answer
}
export async function canManageApps(): Promise<boolean> {
  return (await platformCapabilities()).manage === true
}
/** #1301: whether whoami says this person may read the Table at all (a System Manager reads every one).
 *  Display only: the platform still decides every read. */
export async function mayReadTable(table: string): Promise<boolean> {
  const can = await platformCapabilities()
  return can.manage === true || (can.tables ?? []).includes(table)
}
