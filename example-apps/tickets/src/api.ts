import { version } from '../package.json'
export type Ticket = {
  row_id: string
  title: string
  kind: string
  ticket_state: string
  assigned_to?: string
  public_update?: string
  updated_at: string
  // #1535: when it was raised, for its age in the list and on its page.
  created_at?: string
  owner: string
  // #1397: the ticket it sits under, and (on a parent's queue row) how many sit under it.
  parent_ticket?: string | null
  sub_tickets?: { count: number; open: number }
  // #1553: its priority, its status group, who it waits on and its two targets.
  priority?: string
  group?: 'New' | 'In Progress' | 'Waiting' | 'Done'
  waiting_on?: string | null
  waiting_since?: string | null
  state_changed_at?: string | null
  first_reply_at?: string | null
  reply_by?: string | null
  resolve_by?: string | null
}
export type Session = {
  user: string | { row_id: string; full_name?: string; email?: string }
  capabilities: { support: boolean; verify: boolean; fulfill: boolean; assignable?: boolean }
  connections: unknown
  people?: { row_id: string; full_name: string }[]
  // From the platform's whoami: this person can open Tickets' settings in Admin.
  canManage?: boolean
  // #1553: the priorities and parties a ticket may be given, and what its targets are here.
  priorities?: string[]
  waiting_on?: string[]
  targets?: { first_reply_hours: number; resolve_days: Record<string, number> }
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
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
async function request<T>(path: string, body: unknown): Promise<T> {
  const token = localStorage.getItem('fc_token')
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Featherbase-App-Version': `tickets@${version}`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  if (response.status === 401) {
    window.location.assign('/featherbase/login?next=%2Ftickets%2F')
    throw new ApiError('Sign in to continue.', 401)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok)
    throw new ApiError(
      data?.error?.message ??
        data?.message ??
        `Request failed (${response.status}). Please try again.`,
      response.status,
    )
  return data.result as T
}
export async function read<T>(name: string, payload: object = {}): Promise<T> {
  return (
    await request<{ answer: T }>(`/api/app_reads/tickets/${name}`, { payload })
  ).answer
}
export function action(name: string, payload: object) {
  return request<{ ticket: Ticket }>(`/api/app_actions/tickets/${name}`, {
    idempotencyKey: crypto.randomUUID(),
    payload,
  })
}
type Capabilities = { manage?: boolean; tables?: string[] }
let capabilities: { token: string | null; answer: Promise<Capabilities> } | undefined
/** The platform's whoami capabilities for this person, asked once per signed-in session; none when it can't answer. */
function platformCapabilities(): Promise<Capabilities> {
  const token = localStorage.getItem('fc_token')
  if (capabilities?.token === token) return capabilities.answer
  const answer = (async () => {
    const response = await fetch('/api/whoami', {
      credentials: 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).catch(() => null)
    if (!response?.ok) return {}
    return ((await response.json()) as { capabilities?: Capabilities }).capabilities ?? {}
  })()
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
