import { storedTable } from './views'
import { ACCOUNT_CONNECTED_APPS_PATH, ACCOUNT_ROOT, ACCOUNT_SIGN_IN_METHODS_PATH, ADMIN_PAGES, pageHref, type CommandDestinations, type CommandPageDestination } from 'shared'
import { sql } from './db'
import { AppError } from './errors'
import { getMeta } from './meta'
import { getRoles, permissionScope, tableAccessFor } from './permissions'
import { getVisibleHomePages } from './home-pages'
import { pagesFor } from './pages'
import { appCatalog } from './runtime-packages'
import { getList } from './query'
import { scriptReportMeta } from './script-report'
import { assertAppAvailable } from './app-lifecycle'

// Only expected access/availability refusals omit a destination; genuine
// database/programming failures must not masquerade as a complete inventory.
function unavailable(error: unknown): boolean {
  return error instanceof AppError && ['PermissionError', 'NotFoundError', 'ConflictError'].includes(error.type)
}

export async function commandDestinations(user: string): Promise<CommandDestinations> {
  const roles = await getRoles(user)
  const manage = user === 'Administrator' || roles.includes('System Manager')
  // #1385: the command bar is on every page. Someone who cannot use the Admin
  // is offered only what they can open: their apps and their account pages.
  const pages = new Map<string, CommandPageDestination>()
  function add(label: string, href: string, kind: string) {
    const key = href.replace(/\/$/, '')
    const existing = pages.get(key)
    if (existing) {
      if (existing.label !== label) existing.aliases = [...new Set([...(existing.aliases ?? []), label])]
    } else pages.set(key, { label, href, kind })
  }
  if (!manage && !(await tableAccessFor(user, roles)).admin) {
    accountPages(user, add)
    for (const app of await appCatalog(user)) appPages(app, add)
    return { tables: [], pages: [...pages.values()] }
  }

  const tables: CommandDestinations['tables'] = []
  const invalidMetadata = new Set<string>()
  const definitions = await sql<{
    name: string; owner_app: string | null; module: string; system: boolean;
    system_written: boolean; kind: 'table' | 'settings' | 'view'
  }[]>`select name, owner_app, module, system, system_written, kind from table_def where kind != 'sub_table'
      -- #905: an archived table is out of the command bar; All tables lists it.
      and archived_at is null order by name`
  for (const definition of definitions) {
    const { name, owner_app } = definition
    // #1021: a view is reached by whoever may read its base.
    if ((await permissionScope(user, definition.kind === 'view' ? await storedTable(name) : name, 'read')) === 'none') continue
    try {
      if (owner_app) await assertAppAvailable(`${owner_app}.__inventory`)
      // getMeta checks app availability even for privileged callers and only
      // reads local metadata/source configuration, never foreign row data.
      // The query above already leaves line-item Tables out.
      const meta = await getMeta(name)
      tables.push({
        row_id: name, label: meta.label || name, module: meta.module,
        system: Boolean(meta.system), system_written: Boolean(meta.system_written), kind: definition.kind,
        can_create: meta.kind === 'table' && !meta.system_written && meta.source_writable !== false &&
          (await permissionScope(user, name, 'create')) !== 'none',
      })
    } catch (error) {
      if (error instanceof AppError && error.type === 'ValidationError' &&
          /^Metadata property .* cannot be overridden(?:\. Permitted properties: [a-z_]+(?:, [a-z_]+)*)?$/.test(error.message)) {
        // Visibility has already passed. Invalid effective metadata may fall
        // back to its canonical identity, but must never offer a new-row action.
        invalidMetadata.add(name)
        tables.push({
          row_id: name, label: name, module: definition.module,
          system: Boolean(definition.system), system_written: Boolean(definition.system_written),
          kind: definition.kind, can_create: false,
        })
      } else if (!unavailable(error)) throw error
    }
  }

  const readable = new Set(tables.map((table) => table.row_id))
  for (const page of ADMIN_PAGES) {
    if (page.manage && !manage || page.administrator && user !== 'Administrator') continue
    if (page.slug === 'find-person' && (!readable.has('Person') || !readable.has('Identifier System'))) continue
    add(page.title, `/featherbase/admin/${page.slug}`, 'Page')
  }
  accountPages(user, add)
  if (manage) add('Service accounts', '/featherbase/admin/access-tokens?tab=accounts', 'Page')
  for (const page of await getVisibleHomePages(user))
    add(page.label || page.row_id, `/featherbase/admin/home/${encodeURIComponent(page.row_id)}`, 'Home Page')
  // #1410: a page saved as data is found by its title; a Draft only by someone who may build.
  for (const page of await pagesFor(user)) add(page.title, pageHref(page.name), 'Page')
  for (const app of await appCatalog(user)) appPages(app, add)

  // Named resources use the normal list read: own rows, Data Scopes and
  // column tiers remain enforced. Page deterministically through all rows.
  async function named(table: string, fields: string[], visit: (row: Record<string, unknown>) => Promise<void> | void) {
    if (!readable.has(table) || invalidMetadata.has(table)) return
    try {
      for (let offset = 0; ; offset += 500) {
        const result = await getList(table, { fields, order_by: 'row_id asc', limit_start: offset, limit_page_length: 500 }, user)
        for (const row of result.data) await visit(row)
        if (offset + result.data.length >= result.total || result.data.length === 0) break
      }
    } catch (error) {
      if (!unavailable(error)) throw error
    }
  }
  await named('Dashboard', ['row_id'], (row) => {
    add(String(row.row_id), `/featherbase/admin/dashboard/${encodeURIComponent(String(row.row_id))}`, 'Dashboard')
  })
  await named('Report', ['row_id', 'report_type'], async (row) => {
    if (row.report_type !== 'Script Report') return
    try {
      await scriptReportMeta(String(row.row_id), user)
      add(String(row.row_id), `/featherbase/admin/script-report/${encodeURIComponent(String(row.row_id))}`, 'Report')
    } catch (error) {
      if (!unavailable(error) && !(error instanceof AppError && error.type === 'ValidationError')) throw error
    }
  })
  if (manage) await named('Data Source', ['row_id'], (row) => {
    add(String(row.row_id), `/featherbase/admin/source/${encodeURIComponent(String(row.row_id))}`, 'Data Source')
  })
  await named('Web Form', ['row_id', 'title', 'route', 'published'], (row) => {
    if (row.published && typeof row.route === 'string' && row.route)
      add(String(row.title || row.row_id), `/featherbase/form/${encodeURIComponent(row.route)}`, 'Web Form')
  })
  return { tables, pages: [...pages.values()] }
}

type AddPage = (label: string, href: string, kind: string) => void

/** The person's own pages, which everyone can open. */
function accountPages(user: string, add: AddPage) {
  add('Sign-In Methods', ACCOUNT_SIGN_IN_METHODS_PATH, 'Account')
  // #1325 (audit F39): the account menu's own words find its pages.
  add('What You Can See', `${ACCOUNT_ROOT}/access/${encodeURIComponent(user)}`, 'Account')
  add('Connected Apps', ACCOUNT_CONNECTED_APPS_PATH, 'Account')
}

/** An app the person can open, and the tabs it declares. */
function appPages(app: Awaited<ReturnType<typeof appCatalog>>[number], add: AddPage) {
  add(app.title, app.href, 'App')
  for (const tab of app.tabs ?? []) add(`${app.title} — ${tab.label}`, tab.href, 'App tab')
  // #1385 (slice 5): the pages an app declares in its sidebar, its nested rows too. A row to a page outside the
  // app (an Admin Table) is that page's own destination, not the app's.
  for (const section of app.sidebar ?? [])
    for (const item of section.items)
      for (const row of [item, ...(item.children ?? [])])
        if (row.address.startsWith(app.href)) add(`${app.title} — ${row.label}`, row.address, 'App page')
}
