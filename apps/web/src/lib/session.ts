import { queryOptions, useQuery } from '@tanstack/react-query'
import { api, getSessionUser, listResource } from './api'

// Current session identity + roles, resolved from the server (whoami) and
// cached. Used to gate role-only UI like the SET-003 permission manager.
// #410: what the shell may draw, computed by the server from current roles and
// grants. Display only — the server still refuses what the person cannot do.
export interface Capabilities {
  manage: boolean // System Manager: build Tables, import, issue access tokens
  admin: boolean // can use the Admin screens: manages them, or holds a Table grant of their own or a shared row
  own_grant: boolean // holds a Table grant of their own (not only a shared row)
  tables: string[] // Tables the person can read (empty for a System Manager: they read the Table list)
  creatable: string[] // Tables the person can add rows to
  /** #1273: Tables the person can delete rows of (a tick list unticks by deleting). */
  deletable?: string[]
  archived: string[] // #905: archived Tables the person can read: listed apart, never offered in a picker
}

/** An installed app the person can open (#671). */
export interface OpenableApp {
  name: string
  title: string
}

interface WhoAmI {
  capabilities: Capabilities
  apps: OpenableApp[]
  /** #671: every installed app's name, open or not (disabled, pending). */
  installed_apps: string[]
  name: string
  email: string | null
  full_name: string | null
  roles: string[]
  theme?: 'light' | 'dark' | 'device'
  language?: string
  // True on a dev-preview deployment. The shell says so out loud: anyone
  // handed the link should know the data is disposable.
  preview?: boolean
}

/** whoami, as every reader asks for it — the hook below and a write that
 *  must know the server's value before it can roll back to it. */
export const whoAmIQuery = queryOptions({
  queryKey: ['whoami'],
  queryFn: () => api.get<WhoAmI>('/api/whoami'),
})

export function useWhoAmI() {
  return useQuery({
    ...whoAmIQuery,
    staleTime: 5 * 60_000,
    // Signed out there is nothing to ask — and an anonymous whoami would ride
    // the sid cookie (if one survives) and answer as the previous user.
    enabled: Boolean(getSessionUser()),
  })
}

/** #1473: a record the person may read, by its own title. */
export interface AccountRecord { table: string; id: string; name: string }

/** #1473: who the person is here, as the app that describes people says it (`GET /api/whoami/account`). */
export interface AccountFacts {
  /** Their top job today: the business role's title (else the job's words) and its store. Null when no app says one. */
  job: { role: string; role_record?: AccountRecord; site?: AccountRecord } | null
  /** The roles every signed-in person holds: they say nothing about who someone is. */
  everyone_roles: string[]
}

/** Its own request, so the shell never waits on the app that describes people. */
export function useAccountFacts() {
  return useQuery({
    queryKey: ['whoami', 'account'],
    queryFn: () => api.get<AccountFacts>('/api/whoami/account'),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: Boolean(getSessionUser()),
  })
}

export function useIsPreview(): boolean {
  return useWhoAmI().data?.preview ?? false
}

export function useIsSystemManager(): boolean {
  const q = useWhoAmI()
  return q.data?.roles?.includes('System Manager') ?? false
}

type ShellKind = 'loading' | 'failed' | 'admin' | 'no-access'

/**
 * Which layout the person gets (#410). Pure so the rule is testable: an error
 * only blocks a shell that has no answer yet — a failed background refresh must
 * not take away the Admin the person is already using.
 */
export function shellKindOf(q: { isError: boolean; data?: { capabilities?: Capabilities } }): ShellKind {
  const caps = q.data?.capabilities
  if (!caps) return q.isError ? 'failed' : 'loading'
  return caps.admin ? 'admin' : 'no-access'
}

export function useShellKind(): ShellKind {
  const q = useWhoAmI()
  return shellKindOf({ isError: q.isError, data: q.data })
}

export function useCapabilities(): Capabilities | undefined {
  return useWhoAmI().data?.capabilities
}

/**
 * #861: whether this person may read a Table, so a page does not ask for rows
 * their role cannot read. Undefined until the server has said. Display only:
 * the server still checks every read.
 */
export function useCanReadTable(table: string): boolean | undefined {
  const caps = useCapabilities()
  return caps && (caps.manage || caps.tables.includes(table))
}

export interface TableSummary {
  row_id: string
  /** #1242: one line of what the Table holds (System Managers' list). */
  description?: string | null
  module: string
  system: boolean
  // #432: no "New" anywhere for a Table only the platform writes.
  system_written?: boolean
  // #905: archived: listed under Archived, never offered in a picker.
  archived?: boolean
  // #1021: a view, and the Table it is a view of.
  kind?: string
  view_of?: string | null
}

/**
 * The Tables the shell lists. A System Manager reads the Table list (module and
 * system flags included); anyone else gets the names they can read from
 * whoami and never asks for the list, which the server refuses them.
 */
export function useShellTables(): TableSummary[] | undefined {
  const caps = useCapabilities()
  const manage = caps?.manage === true
  const list = useQuery({
    queryKey: ['tables'],
    enabled: manage,
    queryFn: () =>
      listResource<TableSummary>('Table', {
        filters: [['kind', '!=', 'sub_table']],
        fields: ['row_id', 'description', 'module', 'system', 'system_written', 'kind', 'view_of'],
        order_by: 'row_id asc',
        limit_page_length: 200,
      }),
  })
  if (!caps) return undefined
  const archived = new Set(caps.archived ?? [])
  if (manage) return list.data?.data.map((t) => ({ ...t, archived: archived.has(t.row_id) }))
  return caps.tables.map((row_id) => ({ row_id, module: '', system: false, archived: archived.has(row_id) }))
}

/** #1021: how a picker names a Table: a view says what it is a view of. */
export function tableOptionLabel(t: TableSummary): string {
  return t.kind === 'view' && t.view_of ? `${t.row_id} (view of ${t.view_of})` : t.row_id
}

/** #905: the Tables a picker may offer: the shell's list without archived ones. */
export function usePickableTables(): TableSummary[] | undefined {
  return useShellTables()?.filter((t) => !t.archived)
}
