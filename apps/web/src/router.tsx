import { createContext, useContext, useEffect, useMemo, useState, type ComponentType } from 'react'
import {
  Link,
  Outlet,
  createRootRoute,
  createRoute,
  Navigate,
  redirect,
  useRouterState,
  useParams,
  useRouter,
} from '@tanstack/react-router'
import { UNAVAILABLE_PATH, parseFilters, tableHref, tableSlug, type ListLayout } from 'shared'
import { LoginPage } from './pages/Login'
import { ResetPasswordPage } from './pages/ResetPassword'
import { SetPasswordPage } from './pages/SetPassword'
import { WebFormPage } from './pages/WebForm'
import { PortalListPage, PortalRowPage } from './pages/Portal'
import { OAuthCallbackPage } from './pages/OAuthCallback'
import { AdminLayout } from './pages/AdminLayout'
import { GoingToApp, ManageOnly } from './pages/RestrictedShell'
import { Card, EmptyState, Notice, ProblemPage, ToastProvider, buttonClasses, fmtDate } from '@featherbase/shop-floor'
import { AdminHomeLink, CannotShow } from './components/CannotShow'
import { TopBar } from './components/TopBar'
import { UnavailablePage } from './pages/Unavailable'
import { ThemeChoiceProvider } from './lib/theme-choice'
import { useCapabilities } from './lib/session'
import { ApiError, api, getToken, landingPath, loginHref } from './lib/api'
import { isListLayout, useListLayout } from './lib/list-layout'
import { rememberFilters, useRememberedFilters } from './lib/remembered-filters'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { userSettingsQuery } from './components/FormArrangement'
import { ListView } from './components/ListView'
import { FormView } from './components/FormView'
import { metaQuery, tableLabel, useMeta, type TableMeta } from './lib/meta'
import { ReportView } from './components/ReportView'
import { ScriptReportView } from './components/ScriptReportView'
import { TableNaming } from './components/TableNaming'
import { ActionPreview } from './components/ActionPreview'
import { DashboardView } from './components/DashboardView'
import { HomePageView } from './components/HomePageView'
import { useHomePages } from './lib/home-pages'
import { Jobs } from './pages/Jobs'
import { AccessTokens } from './pages/AccessTokens'
import { SignInMethods } from './pages/SignInMethods'
import { AccessExplanation } from './pages/AccessExplanation'
import { AccountLayout, PersonFrame } from './pages/AccountLayout'
import { AgentConnectPage } from './pages/AgentConnect'
import { ConnectedApps } from './pages/ConnectedApps'
import { FindPerson } from './pages/FindPerson'
import { WaitingForAccess } from './pages/WaitingForAccess'
import { LeaversWhoCanSignIn } from './pages/LeaversWhoCanSignIn'
import { LinkMotherDuckAccounts } from './pages/LinkMotherDuckAccounts'
import { InstanceHealth } from './pages/InstanceHealth'
import { Apps } from './pages/Apps'
import { TableAccessPage } from './pages/TableAccess'
import { AccessTablesPage } from './pages/AccessTables'
import { AccessCheckPage } from './pages/AccessCheck'
import { GlossaryPage } from './pages/Glossary'
import { FirstRunSetup, WelcomeSetup } from './pages/FirstRunSetup'
import { KanbanView } from './components/KanbanView'
import { CalendarView } from './components/CalendarView'
import { GanttView } from './components/GanttView'
import { ChecklistView } from './components/ChecklistView'
import { PrintView } from './pages/PrintView'
import { TableBuilder } from './pages/TableBuilder'
import { ImportWizard } from './pages/ImportWizard'
import { ImportBatches } from './pages/ImportBatches'
import { ColumnEditor } from './pages/ColumnEditor'
import { TableMerge } from './pages/TableMerge'
import { AllTablesPage } from './pages/AllTables'
import SourceBrowser from './pages/SourceBrowser'
import ConnectSource from './pages/ConnectSource'
import WarehouseSource from './pages/WarehouseSource'
import { WarehouseBrowser } from './pages/WarehouseBrowser'
import { CopySetup } from './pages/CopySetup'
import { CopyBar } from './components/CopyBar'
import type { BrowseContext } from './lib/warehouse'
import { exploreTables, exploreToList } from './lib/linked-filters'
import { NavPathBar } from './components/NavPathBar'
import { PaneSplit, RecordPanel } from './components/RowPane'
import { NavigationProvider, useAddressNavigation } from './lib/navigation'
import type { NavStep } from './lib/nav-path'

const rootRoute = createRootRoute({
  // #1282 A4: short confirmations (Saved as the Table's default · Undo) for every page.
  component: () => <ToastProvider><Outlet /></ToastProvider>,
  notFoundComponent: () => <PageNotFound />,
})

// #87: every search param below is a string to the app, but TanStack's default
// search parser runs JSON.parse over each value — so a URL that was TYPED or
// pasted rather than built by an in-app navigation hands us something else:
// `?filters=[["User","enabled","=",1]]` arrives as an Array, `?report=2024` as
// a Number. A `typeof === 'string'` check then dropped the param and stripped
// it from the address bar, which quietly broke the promise that these URLs are
// shareable. Coerce back to the string the app expects instead.
function searchString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return typeof value === 'string' ? value : JSON.stringify(value)
}

// #87: `filters` is validated, not asserted — see parseFilters in `shared`.

// URL spellings are never Table identities. Resolve once at the route
// boundary before mounting any consumer (including settings and tools).
function stringifyTableParams<T extends { table: string }>(params: T): T {
  return { ...params, table: tableSlug(params.table) }
}

const tableAddress = {
  params: {
    stringify: stringifyTableParams<{ table: string }>,
  },
  beforeLoad: ({ location }: { location: { href: string } }) => {
    if (!getToken()) throw redirect({ href: loginHref(location.href) })
  },
  errorComponent: TableAddressError,
}

const rowAddress = {
  ...tableAddress,
  params: { stringify: stringifyTableParams<{ table: string; name: string }> },
}

const resolvedTable = createContext<TableMeta | null>(null)

/** For the pages tablePage() wraps: the metadata its boundary resolved. */
function useTableAddress() {
  const tableMeta = useContext(resolvedTable)!
  return { table: tableMeta.name, tableMeta }
}

// Resolve through the surrounding QueryClient, just like every metadata
// consumer. Cached destinations can mount offline; new destinations still
// wait for metadata before any canonical-name operation can run.
function tablePage(Page: ComponentType) {
  return function TablePageBoundary() {
    const { table } = useParams({ strict: false }) as { table: string }
    const meta = useMeta(table)
    const retry = () => void meta.refetch()
    // A failed refresh may retain data. Connectivity loss can use it, but a
    // definitive refusal (notably ambiguity or deletion) must not mount it.
    if (meta.error instanceof ApiError && meta.error.status < 500)
      return <TableAddressError error={meta.error} reset={retry} />
    if (!meta.data) {
      if (meta.error) return <TableAddressError error={meta.error} reset={retry} />
      return <p className="p-4 text-ink-muted">Loading…</p>
    }
    return <resolvedTable.Provider value={meta.data}><Page /></resolvedTable.Provider>
  }
}

/** `reset` asks again: the route's own reset as its error boundary, else the Table's details read again. */
function TableAddressError({ error, reset }: { error: unknown; reset: () => void }) {
  const inAdmin = useRouterState({ select: (state) => state.location.pathname.startsWith('/featherbase/admin') })
  if (error instanceof ApiError && error.status === 404 && /^Table .* not found$/.test(error.message))
    return <AdminPageNotFound />
  // #871: an old address of a renamed Table says where it went.
  const moved = error instanceof ApiError && error.status === 404 ? /^Table (.+) was renamed to (.+) by (.+) on (\S+)$/.exec(error.message) : null
  if (moved)
    return (
      <div data-testid="table-renamed">
        <EmptyState
          title={`${moved[1]} is now called ${moved[2]}`}
          body={`Renamed by ${moved[3]} on ${fmtDate(moved[4])}. Its rows and history are under the new name.`}
          action={<Link to="/featherbase/admin/table/$table" params={{ table: moved[2] }} search={{ filters: undefined }} className={buttonClasses()}>Open {moved[2]}</Link>}
        />
      </div>
    )
  // #1327: a deleted Table, a refusal or a failure, said on the shared page. Outside the Admin (the
  // Portal) the way forward is Featherbase, not the Admin home.
  const home = inAdmin ? undefined : <a href="/" className={buttonClasses()}>Go to Featherbase</a>
  if (error instanceof ApiError && error.status === 404)
    return <ProblemPage kind="not-found" title="This Table isn’t here" body={error.message} action={home ?? <AdminHomeLink />} />
  return <CannotShow error={error} what="Table" home={home} onRetry={reset} />
}

/** Where the root sends someone: sign in, or their landing. Found on staging and production
 *  (10-Nov-2026): an app's root is served by the server, so it opens by a full page load; a router
 *  redirect to it trimmed its slash and found nothing among these pages. */
function sendFromRoot() {
  const to = getToken() ? landingPath() : '/featherbase/login'
  if (to.startsWith('/featherbase/')) throw redirect({ to })
}
const RootToApp = () => <GoingToApp path={landingPath()} />

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: sendFromRoot,
  component: RootToApp,
})

const featherbaseIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase',
  beforeLoad: sendFromRoot,
  component: RootToApp,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/login',
  component: LoginPage,
})

// mcp-oauth-connect (#1207): where an agent sends the person's browser to
// connect it (the authorization endpoint). Signed out, the usual sign-in first,
// with the agent's whole request as the way back. The page sends a signed-out
// browser to sign in itself: the route's location has the query re-encoded,
// which would change the agent's values (a long numeric state, say).
const agentConnectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/connect',
  component: AgentConnectPage,
})

// WEB-002: public web form (no session required).
const webFormRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/form/$route',
  component: WebFormPage,
})

// PLAT-006: OAuth callback landing (public) — redeems the one-time handoff
// code from the query for a session (#150: never the token itself) and enters
// the Admin.
const oauthCallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/oauth-callback',
  validateSearch: (search: Record<string, unknown>) => ({
    code: searchString(search.code),
    // #1385: the Admin page chosen on an app's address, carried through the hand-off.
    next: searchString(search.next),
  }),
  component: OAuthCallbackRouteComponent,
})
function OAuthCallbackRouteComponent() {
  const { code, next } = oauthCallbackRoute.useSearch()
  return <OAuthCallbackPage code={code} next={next} />
}

// WEB-003: customer portal — a logged-in website user sees only their own
// rows (own_rows_only-scoped by the API). Lives outside the Admin shell.
const portalListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/portal/$table',
  ...tableAddress,
  component: tablePage(PortalListRouteComponent),
})
function PortalListRouteComponent() {
  const { table } = useTableAddress()
  return <PortalListPage key={table} table={table} />
}

const portalDocRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/portal/$table/$name',
  ...rowAddress,
  component: tablePage(PortalDocRouteComponent),
})
function PortalDocRouteComponent() {
  const { table } = useTableAddress()
  const { name } = portalDocRoute.useParams()
  return <PortalRowPage key={`${table}/${name}`} table={table} name={name} />
}

// SET-002: public password-reset page (target of the emailed link).
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/reset-password',
  validateSearch: (search: Record<string, unknown>) => ({
    key: searchString(search.key),
  }),
  component: ResetPasswordPage,
})

// #1257: public "Set your password" page (target of a password invite).
const setPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/set-password',
  validateSearch: (search: Record<string, unknown>) => ({
    key: searchString(search.key),
  }),
  component: SetPasswordPage,
})

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/admin',
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ href: loginHref(location.href) })
  },
  component: AdminRouteLayout,
  // Verifier, round 2 on #495: a path no Admin page matches.
  notFoundComponent: AdminPageNotFound,
})

function AdminRouteLayout() {
  // #1253 (Siraj, 17-Nov): every page fills the panel's width; the shell sets it.
  // Two pages also fill its height: the source browser and copy setup.
  const fillHeight = useRouterState({ select: (state) => state.matches.some((match) =>
    match.routeId === sourceBrowserRoute.id || match.routeId === copySetupRoute.id,
  ) })
  return <AdminLayout fillHeight={fillHeight} />
}

/** An Admin path that is neither a known page nor an existing Table: said
 *  plainly, with the way back. Never the Table loader's own error. */
function AdminPageNotFound() {
  return (
    <div data-testid="page-not-found">
      <ProblemPage kind="not-found" title="Page not found" body="There is no page at this address in the Admin." action={<AdminHomeLink />} />
    </div>
  )
}

/** #1327 (audit F07): an address outside the Admin that matches nothing, under the shared top bar. */
function PageNotFound() {
  // Above the Admin's own providers: the bar needs the theme choice, and a signed-out visitor gets no bar.
  return (
    <ThemeChoiceProvider>
    <div className="flex min-h-screen flex-col bg-canvas">
      {getToken() && <TopBar forPerson />}
      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-sm">
          <ProblemPage
            kind="not-found"
            title="Page not found"
            body="There is no page at this address in Featherbase."
            action={<a href="/" className={buttonClasses()}>Go to Featherbase</a>}
          />
        </Card>
      </main>
    </div>
    </ThemeChoiceProvider>
  )
}

// #1328 (audit F09): where the server sends an address it cannot open as an app.
// The address is read as text only (askedAddress), never followed.
// Signed in, the page sits in the person's own frame (the sidebar, the white panel), as the account pages do;
// signed out there is no frame, only the page.
const personFrameRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'person-frame',
  component: function PersonFrameLayout() {
    return getToken() ? <ThemeChoiceProvider><PersonFrame /></ThemeChoiceProvider> : <Outlet />
  },
})

const unavailableRoute = createRoute({
  getParentRoute: () => personFrameRoute,
  path: UNAVAILABLE_PATH,
  validateSearch: (search: Record<string, unknown>) => ({ address: typeof search.address === 'string' ? search.address : undefined }),
  component: function Unavailable() {
    const { address } = unavailableRoute.useSearch()
    return <UnavailablePage address={address} />
  },
})

// PRN-001: print view lives OUTSIDE the Admin layout — no navbar/sidebar.
const printRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/print/$table/$name',
  ...rowAddress,
  validateSearch: (search: Record<string, unknown>) => ({
    format: searchString(search.format),
  }),
  component: tablePage(PrintPage),
})

function PrintPage() {
  const { table } = useTableAddress()
  const { name } = printRoute.useParams()
  const { format } = printRoute.useSearch()
  const navigate = printRoute.useNavigate()
  return (
    <PrintView
      key={`${table}/${name}`}
      table={table}
      name={name}
      format={format}
      onFormatChange={(f) => navigate({ search: { format: f }, replace: true })}
    />
  )
}

// #80: /admin lands on the caller's first visible Home Page; with none
// visible it falls back to a pointer at the All tables page.
const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  component: AdminIndexPage,
})

function AdminIndexPage() {
  const router = useRouter()
  const navigate = adminIndexRoute.useNavigate()
  const pages = useHomePages()
  const caps = useCapabilities()
  const first = pages.data?.pages[0]
  // #410: nothing opened to them by Table — only rows others shared, reached by
  // the link they were sent. An empty Home Page would be the same dead end.
  const sharedOnly = Boolean(caps && !caps.manage && !caps.own_grant)
  useEffect(() => {
    // Another effect may already have chosen setup while this index remains
    // mounted. Never let its stale Home redirect overwrite that destination.
    if (router.latestLocation.pathname.replace(/\/$/, '') !== adminRoute.fullPath) return
    if (first && caps && !sharedOnly) void navigate({ to: '/featherbase/admin/home/$name', params: { name: first.row_id }, replace: true })
  }, [first, caps, sharedOnly, navigate, router])
  if (!pages.data || !caps) return null
  if (sharedOnly)
    return (
      <div data-testid="shared-only">
        <EmptyState
          title="Nothing is open to you here yet"
          body="Rows shared with you open from the link you were sent. Ask your administrator if you expected to see tables here."
        />
      </div>
    )
  if (first) return null
  return (
    <p className="text-sm text-ink-muted" data-testid="admin-index-empty">
      No Home Pages are visible to you. Browse{' '}
      <Link to="/featherbase/admin/all-tables" className="text-action underline">
        All Tables
      </Link>{' '}
      instead.
    </p>
  )
}

// UI-011: Table builder route (before $table so 'new-table' matches).
const newTableRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'new-table',
  component: () => (
    <div data-testid="table-page">
      <ManageOnly><TableBuilder /></ManageOnly>
    </div>
  ),
})

// IMP-010: Import wizard route (before $table so 'import' matches).
const importRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'import',
  validateSearch: (search: Record<string, unknown>) => ({
    table: searchString(search.table),
  }),
  component: () => (
    <div data-testid="table-page">
      <ManageOnly><ImportWizard /></ManageOnly>
    </div>
  ),
})

// #206: what each file-import did, as one act. Before $table, like 'import'.
const importBatchesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'imports',
  component: () => (
    <div data-testid="table-page">
      <ManageOnly><ImportBatches /></ManageOnly>
    </div>
  ),
})

// #209: change a Table's columns after its rows are in. A child of $table
// rather than a sibling: the columns belong to that Table, and the URL says
// so.
const columnsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/columns',
  ...tableAddress,
  component: tablePage(() => (
    <div data-testid="table-page">
      <ManageOnly><ColumnEditor table={useTableAddress().table} /></ManageOnly>
    </div>
  )),
})

// #208: merge this Table's rows into another, column by column.
const mergeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/merge',
  ...tableAddress,
  component: tablePage(() => (
    <div data-testid="table-page">
      <ManageOnly><TableMerge table={useTableAddress().table} /></ManageOnly>
    </div>
  )),
})

// UI-002/UI-003: the generic ListView renders every Table; filters are
// URL state so they survive reloads and are shareable.
const tableRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table',
  ...tableAddress,
  // #910: `path` is the walk the user is on (lib/navigation); `filters`
  // stays the way in from elsewhere (a saved view, a shared list link).
  validateSearch: (search: Record<string, unknown>) => withPath(search, {
    filters: searchString(search.filters),
    // #1259: a saved view opened from the sidebar shows in the view it was saved in.
    ...(isListLayout(search.layout) ? { layout: search.layout } : {}),
  }),
  component: tablePage(TableListPage),
})

/** A list or row page's search, with the walk's `path` when there is one:
 *  kept as the router parsed it (an object), so the address carries it once,
 *  not as a quoted string; decodePath validates either. */
function withPath<T extends object>(search: Record<string, unknown>, rest: T): T & { path?: unknown } {
  return search.path === undefined || search.path === null || search.path === '' ? rest : { ...rest, path: search.path }
}

function TableListPage() {
  const { table, tableMeta } = useTableAddress()
  const { filters, path, layout } = tableRoute.useSearch()
  // SET-001: a Settings Table has no list — open its one row directly.
  if (tableMeta.kind === 'settings') {
    return (
      <div data-testid="table-page">
        <FormView key={table} table={table} name={table} />
      </div>
    )
  }
  return <NavigatedList key={table} table={table} filters={filters} path={path} layout={layout} />
}

function NavigatedList({ table, filters, path, layout: asked }: { table: string; filters?: string; path?: unknown; layout?: ListLayout }) {
  // #1259: the view this list shows: a saved view's, the person's own, or the
  // Table's default. A saved view's view is part of the walk's step (from the
  // address's ?layout=, or applied here), so it lasts while the person walks on
  // from it, survives a reload and Back, and a bare open of the Table drops it.
  const here = useMemo<NavStep>(() => {
    const parsed = parseFilters(filters)
    return { screen: 'list', table, ...(parsed.length ? { filters: parsed } : {}), ...(asked ? { layout: asked } : {}) }
  }, [table, filters, asked])
  const nav = useAddressNavigation(here, path)
  const router = useRouter()
  const views = useListLayout(table, nav.step.layout)
  /** A view chosen here is the person's from now on, so no saved view's view overrides it. */
  function chooseLayout(next: ListLayout) {
    views.choose(next)
    if (!nav.step.layout) return
    const { layout: _, ...step } = nav.step
    nav.replace(step)
  }
  // #1228: a bare open (no filters, no walk in the address) brings back the
  // person's last filters, replacing the address rather than adding a Back step.
  // The list shows at once and takes them when they arrive, while the address is
  // still bare: a slow answer never leaves an empty page, and never overrides what
  // the person has chosen meanwhile (a Table's first open in a tab; later ones are
  // known in the tab at once).
  // Either way the address is settled: with nothing remembered it says so
  // (`filters=[]`), so Back to this entry later shows it as it was, rather than
  // restoring over it filters chosen since (Codex review, round 2).
  const fresh = filters === undefined && path === undefined
  const remembered = useRememberedFilters(table, fresh)
  useEffect(() => {
    if (!fresh || remembered === undefined) return
    // Only the query changes, for the remembered filters as for none: the path
    // stays spelled as it was opened (a Table's exact name is not always its
    // slug, which for two legacy Tables of one spelling names neither).
    const at = new URL(router.state.location.href, 'http://address.invalid')
    at.searchParams.set('filters', JSON.stringify(remembered))
    router.history.replace(`${at.pathname}${at.search}${at.hash}`, router.state.location.state)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh, remembered])
  return (
    <div data-testid="table-page">
      {/* #772: a table copied from a data source shows where from, and Copy again. */}
      <CopyBar key={`copy-${table}`} table={table} />
      <NavigationProvider value={nav}>
        <NavPathBar />
        {/* #1259: the open record is placed by the list's view, not beside the page. */}
          <ListView
            key={table}
            table={table}
            filters={nav.step.filters ?? []}
            onFiltersChange={(next, how) => {
              const { filters: _, ...step } = nav.step
              const at = next.length ? { ...step, filters: next } : step
              // #1289 option C: a Click To Narrow tick narrows in place, not a step of the walk per click.
              if (how?.replace) nav.replace(at)
              else nav.push(at)
              rememberFilters(table, next)
            }}
            layout={views.layout}
            onLayoutChange={views.phone ? undefined : chooseLayout}
            onApplyView={(next, layout) => {
              // A saved view shows in its own view, without changing the person's choice.
              const { filters: _, layout: __, ...step } = nav.step
              nav.push({ ...step, ...(next.length ? { filters: next } : {}), ...(layout ? { layout } : {}) })
              rememberFilters(table, next)
            }}
            recordPanel={nav.step.pane
              ? <RecordPanel key={`${nav.step.pane.table}\u0000${nav.step.pane.row}`} nav={nav} pane={nav.step.pane} framed />
              : undefined}
          />
      </NavigationProvider>
    </div>
  )
}

// RPT-001: report view — column picker + group-by with totals, generic
// over every Table. Three segments, so it never collides with
// $table/$name.
const reportRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/view/report',
  ...tableAddress,
  validateSearch: (search: Record<string, unknown>) => ({
    report: searchString(search.report),
  }),
  component: tablePage(ReportPage),
})

function ReportPage() {
  const { table } = useTableAddress()
  const { report } = reportRoute.useSearch()
  const navigate = reportRoute.useNavigate()
  return (
    <div data-testid="table-page">
      <ReportView
        key={table}
        table={table}
        report={report}
        onReportChange={(name) => navigate({ search: { report: name }, replace: true })}
      />
    </div>
  )
}

// UI-020: Kanban board view.
const kanbanRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/view/kanban',
  ...tableAddress,
  validateSearch: (search: Record<string, unknown>) => ({
    group_by: searchString(search.group_by),
  }),
  component: tablePage(KanbanPage),
})

function KanbanPage() {
  const { table } = useTableAddress()
  const { group_by } = kanbanRoute.useSearch()
  const navigate = kanbanRoute.useNavigate()
  // #1282 A4: the board's grouping is remembered for this person on this Table; the address still wins.
  const queryClient = useQueryClient()
  const stored = useQuery(userSettingsQuery(table))
  const remembered = typeof stored.data?.settings?.groupBy === 'string' ? stored.data.settings.groupBy : undefined
  return (
    <div data-testid="table-page">
      <KanbanView
        key={table}
        table={table}
        groupBy={group_by ?? remembered}
        onGroupByChange={(f) => {
          navigate({ search: { group_by: f }, replace: true })
          queryClient.setQueryData(userSettingsQuery(table).queryKey, { settings: { ...(stored.data?.settings ?? {}), groupBy: f } })
          api.put(`/api/user_settings/${encodeURIComponent(table)}`, { groupBy: f ?? null }).catch(() => {})
        }}
      />
    </div>
  )
}

// UI-021: Calendar view.
const calendarRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/view/calendar',
  ...tableAddress,
  component: tablePage(CalendarPage),
})

function CalendarPage() {
  const { table } = useTableAddress()
  return (
    <div data-testid="table-page">
      <CalendarView key={table} table={table} />
    </div>
  )
}

// UI-022: Gantt view.
const ganttRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/view/gantt',
  ...tableAddress,
  component: tablePage(GanttPage),
})

function GanttPage() {
  const { table } = useTableAddress()
  return (
    <div data-testid="table-page">
      <GanttView key={table} table={table} />
    </div>
  )
}

// Checklist view: tap-first run execution for checklist-shaped Tables
// (a Sub-table column whose row table carries a Check column).
const checklistRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/view/checklist',
  ...tableAddress,
  validateSearch: (search: Record<string, unknown>) => ({
    run: searchString(search.run),
  }),
  component: tablePage(ChecklistPage),
})

function ChecklistPage() {
  const { table } = useTableAddress()
  const { run } = checklistRoute.useSearch()
  const navigate = checklistRoute.useNavigate()
  return (
    <div data-testid="table-page">
      <ChecklistView
        key={table}
        table={table}
        run={run}
        // Push, don't replace: the phone's back button should return from a
        // run to the run list.
        onRunChange={(r) => navigate({ search: { run: r } })}
      />
    </div>
  )
}

// RPT-005: a script report renders its declared filters + data (static segment).
const scriptReportRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'script-report/$name',
  component: ScriptReportPage,
})

function ScriptReportPage() {
  const { name } = scriptReportRoute.useParams()
  return (
    <div data-testid="table-page">
      <ScriptReportView key={name} name={name} />
    </div>
  )
}

// #464: the Jobs page (System Manager only): every scheduled job, and the
// queue monitor (JOB-004) below it.
const jobsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'jobs',
  component: () => (
    <ManageOnly><Jobs /></ManageOnly>
  ),
})

// #131: access tokens + service accounts (static segment).
const accessTokensRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'access-tokens',
  component: AccessTokens,
})

// #489 item 13: the person's own account pages, outside the Admin screens and
// served on every address, under the shared top bar.
const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/featherbase/account',
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ href: loginHref(location.href) })
  },
  component: AccountLayout,
})

// person-identities (#275): the signed-in person's sign-in methods.
const signInMethodsRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: 'sign-in-methods',
  component: SignInMethods,
})

// mcp-oauth-connect (#1207): the agents the signed-in person connected.
const connectedAppsRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: 'connected-apps',
  component: ConnectedApps,
})

// #628: what a person can see, and why. An account page, so a person without
// Admin access opens their own; the server refuses anyone else's to all but a
// System Manager.
const accessExplanationRoute = createRoute({
  getParentRoute: () => accountRoute,
  path: 'access/$person',
  component: function AccessExplanationPage() {
    const { person } = accessExplanationRoute.useParams()
    return <AccessExplanation person={person} />
  },
})

// person-resolution: find a person by an exact identifier (an employee code
// mailed by HR) — linked from the Person list.
const findPersonRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'find-person',
  component: FindPerson,
})

// #429: people who signed in but hold no role yet (System Manager only).
// #835: the standard Person list behind the waiting filter; the person's own
// filters live in the address like any list's.
const waitingForAccessRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'waiting-for-access',
  validateSearch: (search: Record<string, unknown>) => ({
    filters: searchString(search.filters),
    view: search.view === 'declined' ? ('declined' as const) : undefined,
  }),
  component: WaitingForAccessPage,
})

// #1271: people who have left, or are not employees, and can still sign in (System Manager only).
const leaversRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'leavers-who-can-sign-in',
  validateSearch: (search: Record<string, unknown>) => ({ filters: searchString(search.filters) }),
  component: LeaversPage,
})

// #1396: MotherDuck accounts to link to the people who use them (System Manager only).
const linkMotherDuckRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'link-motherduck-accounts',
  validateSearch: (search: Record<string, unknown>) => ({ account: searchString(search.account) }),
  component: LinkMotherDuckPage,
})

function LinkMotherDuckPage() {
  const { account } = linkMotherDuckRoute.useSearch()
  return <ManageOnly><LinkMotherDuckAccounts account={account} /></ManageOnly>
}

function LeaversPage() {
  const { filters } = leaversRoute.useSearch()
  const navigate = leaversRoute.useNavigate()
  return (
    <ManageOnly>
      <LeaversWhoCanSignIn filters={parseFilters(filters)}
        onFiltersChange={(next) => navigate({ search: { filters: next.length ? JSON.stringify(next) : undefined }, replace: true })} />
    </ManageOnly>
  )
}

function WaitingForAccessPage() {
  const { filters, view } = waitingForAccessRoute.useSearch()
  const navigate = waitingForAccessRoute.useNavigate()
  return (
    <ManageOnly>
      <WaitingForAccess
        filters={parseFilters(filters)}
        onFiltersChange={(next) =>
          navigate({ search: { filters: next.length ? JSON.stringify(next) : undefined, view }, replace: true })
        }
        view={view ?? 'waiting'}
        onViewChange={(next) => navigate({ search: { filters, view: next === 'declined' ? next : undefined }, replace: true })}
      />
    </ManageOnly>
  )
}

// #465 D8: instance health (System Manager only).
const instanceHealthRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'instance-health',
  component: () => (
    <ManageOnly><InstanceHealth /></ManageOnly>
  ),
})

const appsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'apps',
  // #1466: `app` names the app whose details are shown, so an app named on another screen links to its own details
  validateSearch: (search: Record<string, unknown>): { app?: string } => (typeof search.app === 'string' && search.app ? { app: search.app } : {}),
  component: function AppsRoute() {
    const { app } = appsRoute.useSearch()
    return <ManageOnly><Apps app={app} /></ManageOnly>
  },
})

// #629: the glossary (everyone signed in; static segment, before $table).
const glossaryRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'glossary',
  component: GlossaryPage,
})

// #465 D9: first-run setup (the built-in Administrator only; the page itself
// sends anyone else home).
const setupRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'setup',
  component: () => <ManageOnly><WelcomeSetup /></ManageOnly>,
})

const setupPersonRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'setup/person',
  component: FirstRunSetup,
})

// #1005: the screen's address before it took the Table's word.
const setupPeopleRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'setup/people',
  beforeLoad: () => {
    throw redirect({ to: '/featherbase/admin/setup/person', replace: true })
  },
})

// UI-027 / #80: a Home Page renders grouped link cards and its legacy
// shortcuts (static segment).
const homePageRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'home/$name',
  component: HomePagePage,
})

function HomePagePage() {
  const { name } = homePageRoute.useParams()
  return (
    <div data-testid="table-page">
      <HomePageView key={name} name={name} />
    </div>
  )
}

// #80: every table stays reachable — the sidebar's All tables entry shows
// the grouped table list (static segment, before $table).
const allTablesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'all-tables',
  component: AllTablesPage,
})

// EDS-2: the Data Source browser — introspect and reflect external tables
// (static segment, before $table).
const sourceBrowserRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'source/$name',
  // #772: a MotherDuck source's browser keeps its place in the address.
  // #796: `connect=<schema.table>` opens a non-MotherDuck source with that table loaded and chosen.
  validateSearch: (search: Record<string, unknown>): BrowseContext & { connect?: string } => ({
    connect: searchString(search.connect),
    database: searchString(search.database),
    schema: searchString(search.schema),
    table: searchString(search.table),
    tableSchema: searchString(search.tableSchema),
    tab: searchString(search.tab),
    query: searchString(search.query),
    columnQuery: searchString(search.columnQuery),
    databaseQuery: searchString(search.databaseQuery),
    schemaQuery: searchString(search.schemaQuery),
  }),
  component: SourceBrowserPage,
})

function SourceBrowserPage() {
  const { name } = sourceBrowserRoute.useParams()
  const { connect, ...context } = sourceBrowserRoute.useSearch()
  const source = useQuery({
    queryKey: ['data-source', name],
    queryFn: () => api.get<{ engine: string }>(`/api/table/Data%20Source/${encodeURIComponent(name)}`),
  })
  if (source.isPending) return null
  if (source.error)
    return (
      <div data-testid="table-page">
        <div data-testid="source-refused" className="max-w-3xl">
          <Notice tone="negative">
            {source.error instanceof ApiError && source.error.status === 403
              ? 'Only a System Manager can open a data source.'
              : 'This data source cannot be opened.'}
          </Notice>
        </div>
      </div>
    )
  return (
    <div data-testid="table-page" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {source.data?.engine === 'motherduck'
        ? <WarehouseBrowser key={name} name={name} {...context} />
        : <SourceBrowser key={`${name}\u0000${connect ?? ''}`} name={name} connect={connect} />}
    </div>
  )
}

// #772 part 2: set up the copy of one warehouse table (static segments).
const copySetupRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'source/$name/copy',
  validateSearch: (search: Record<string, unknown>) => ({
    database: searchString(search.database),
    schema: searchString(search.schema),
    table: searchString(search.table),
    returnTo: searchString(search.returnTo),
  }),
  component: CopySetupPage,
})

function CopySetupPage() {
  const { name } = copySetupRoute.useParams()
  const { database, schema, table, returnTo } = copySetupRoute.useSearch()
  return (
    <div data-testid="table-page" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <CopySetup key={`${name}/${database}/${schema}/${table}`} name={name} database={database ?? ''} schema={schema ?? ''} table={table ?? ''} returnTo={returnTo} />
    </div>
  )
}

// UI-026: a saved Dashboard renders number cards + charts (static segment).
const dashboardRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'dashboard/$name',
  component: DashboardPage,
})

function DashboardPage() {
  const { name } = dashboardRoute.useParams()
  return (
    <div data-testid="table-page">
      <DashboardView key={name} name={name} />
    </div>
  )
}

// NAM-001: id-pattern editor for an existing Table (static first segment).
const namingRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/naming',
  ...tableAddress,
  component: tablePage(NamingPage),
})

function NamingPage() {
  const { table } = useTableAddress()
  return (
    <div data-testid="table-page">
      <TableNaming key={table} table={table} />
    </div>
  )
}

// #1340: an app's action previewed before it runs, as an ordinary page under its Table (static first segment).
const actionPreviewRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/run/$action',
  ...tableAddress,
  params: { stringify: stringifyTableParams<{ table: string; action: string }> },
  component: tablePage(ActionPreviewPage),
})

function ActionPreviewPage() {
  const { table } = useTableAddress()
  const { action } = actionPreviewRoute.useParams()
  return (
    <div data-testid="table-page">
      <ActionPreview key={`${table}/${action}`} table={table} action={action} />
    </div>
  )
}

// #1466: every Table's access on one list (static segments). Only a System Manager opens it.
const accessTablesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'access/tables',
  component: () => (
    <ManageOnly><AccessTablesPage /></ManageOnly>
  ),
})

// #1466: "Check access": how one person comes to read one Table's rows, step by step. The address carries both,
// so a check can be linked to. Only a System Manager opens it.
const accessCheckRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'access/check',
  validateSearch: (search: Record<string, unknown>): { person?: string; table?: string } => ({
    ...(typeof search.person === 'string' && search.person ? { person: search.person } : {}),
    ...(typeof search.table === 'string' && search.table ? { table: search.table } : {}),
  }),
  component: function AccessCheckRoute() {
    const { person, table } = accessCheckRoute.useSearch()
    const navigate = accessCheckRoute.useNavigate()
    return (
      <ManageOnly>
        <AccessCheckPage person={person} table={table}
          onChoose={(next) => void navigate({ search: (before) => ({ ...before, ...next }), replace: true })} />
      </ManageOnly>
    )
  },
})

// #1466: one Table's access on one page: its grants, its row rule and the further limits on its rows (static
// first segment). It took the place of the permission grid (SET-003).
const accessRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/access',
  ...tableAddress,
  component: AccessPage,
})

// Not a tablePage(): that reads the Table as its rows are read, which an app's access policy refuses a System
// Manager it does not admit. The page reads the Table's access instead, which names the Table.
function AccessPage() {
  const { table } = accessRoute.useParams()
  return (
    <div data-testid="table-page">
      <TableAccessPage key={table} address={table} problem={(error, retry) => <TableAddressError error={error} reset={retry} />} />
    </div>
  )
}

// #100: `prefill` seeds a NEW row's initial values (JSON object of column →
// value) — the "+ New Attendance from this Employee" affordance. Validated
// like filters: URLs are user input, so anything that isn't a plain object
// is discarded rather than crashing the form. It stays an object in the
// route's search, so the address reads ?prefill={"store":"ATK"} rather than
// an escaped JSON string (#1419); a string, as older links wrote it, still parses.
function parsePrefill(raw: unknown): Record<string, unknown> | undefined {
  let value = raw
  if (typeof value === 'string') try { value = JSON.parse(value) } catch { return undefined }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

// UI-004/UI-005: the generic FormView renders and saves every Table.
const docRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/row/$name',
  ...rowAddress,
  validateSearch: (search: Record<string, unknown>) => withPath(search, {
    prefill: parsePrefill(search.prefill),
  }),
  component: tablePage(TableFormPage),
})

function TableFormPage() {
  const { table, tableMeta } = useTableAddress()
  const { name } = docRoute.useParams()
  const { prefill, path } = docRoute.useSearch()
  const here = useMemo<NavStep>(() => ({ screen: 'row', table, row: name }), [table, name])
  const nav = useAddressNavigation(here, path)
  // #1021: a view's row is its base's row, and opens as one.
  if (tableMeta.kind === 'view' && tableMeta.view_of)
    return <Navigate to="/featherbase/admin/table/$table/row/$name" params={{ table: tableMeta.view_of, name }} search={{ prefill: undefined }} replace />
  // #102 review: the raw prefill string is part of the key — navigating
  // from one ?prefill= URL to another (or clearing it, e.g. g then n)
  // remounts the form instead of retaining the previous form's values.
  // Parsing is memoized so the object isn't rebuilt every render.
  const parsedPrefill = prefill
  // #772: Data Source's New page is the guided connect page; a MotherDuck
  // source's page shows its token by last four only (any other source keeps the form).
  if (table === 'Data Source') {
    return (
      <div data-testid="doc-page">
        {name === 'new' ? <ConnectSource /> : <WarehouseSource key={name} name={name} />}
      </div>
    )
  }
  return (
    <div data-testid="doc-page">
      <NavigationProvider value={nav}>
        <NavPathBar />
        <PaneSplit onFocus={(pane) => nav.push({ screen: 'row', table: pane.table, row: pane.row, ...(nav.step.view ? { view: nav.step.view } : {}) })}>
          <FormView
            key={`${table}/${name}/${prefill ? JSON.stringify(prefill) : ''}`}
            table={table}
            name={name}
            prefill={parsedPrefill}
          />
        </PaneSplit>
      </NavigationProvider>
    </div>
  )
}

const newRowRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'table/$table/new',
  ...tableAddress,
  validateSearch: (search: Record<string, unknown>) => ({ prefill: parsePrefill(search.prefill) }),
  component: tablePage(NewRowPage),
})

function NewRowPage() {
  const { table, tableMeta } = useTableAddress()
  const { prefill } = newRowRoute.useSearch()
  const parsedPrefill = prefill
  // #1021: a view holds no rows; a new row is added to its base.
  if (tableMeta.kind === 'view' && tableMeta.view_of)
    return (
      <div data-testid="view-new-row">
        <Notice tone="info">
          <span>
            {table} is a view of {tableMeta.view_of} and holds no rows of its own.{' '}
            <Link to="/featherbase/admin/table/$table/new" params={{ table: tableMeta.view_of }} search={{ prefill: undefined }}
              className="font-medium text-action hover:underline" data-testid="view-new-row-base">
              Add a {tableMeta.view_of} row
            </Link>{' '}
            instead; it shows here when it matches the view.
          </span>
        </Notice>
      </div>
    )
  if (table === 'Data Source') return <div data-testid="doc-page"><ConnectSource /></div>
  return <div data-testid="doc-page"><FormView key={`${table}/new/${prefill ? JSON.stringify(prefill) : ''}`} table={table} name="" isNew prefill={parsedPrefill} /></div>
}

// #1276 (B3): Explore is retired. An old Explore address opens the list it
// showed last, filtered by the chain that led there (Linked to filters); one
// with no starting Table opens All tables.
const exploreRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'explore',
  validateSearch: (search: Record<string, unknown>) => ({
    root: searchString(search.root),
    chain: searchString(search.chain),
    select: searchString(search.select),
  }),
  beforeLoad: async ({ search }) => {
    // What the address names is checked against the metadata as it is now: a Table
    // or link removed since stops the chain there (one the viewer cannot open reads as gone).
    const names = exploreTables(search)
    const metas = await Promise.all(names.map((t) => metaQuery(t).queryFn().catch(() => undefined)))
    const list = exploreToList(search, (t) => metas[names.indexOf(t)])
    if (!list) throw redirect({ to: '/featherbase/admin/all-tables', replace: true })
    throw redirect({ href: `${tableHref(list.table)}?filters=${encodeURIComponent(JSON.stringify(list.filters))}`, replace: true })
  },
})

export const routeTree = rootRoute.addChildren([
  indexRoute,
  personFrameRoute.addChildren([unavailableRoute]),
  featherbaseIndexRoute,
  loginRoute,
  agentConnectRoute,
  resetPasswordRoute,
  setPasswordRoute,
  webFormRoute,
  oauthCallbackRoute,
  portalListRoute,
  portalDocRoute,
  accountRoute.addChildren([signInMethodsRoute, connectedAppsRoute, accessExplanationRoute]),
  printRoute,
  adminRoute.addChildren([adminIndexRoute, newTableRoute, importRoute, importBatchesRoute, columnsRoute, mergeRoute, exploreRoute, reportRoute, kanbanRoute, calendarRoute, ganttRoute, checklistRoute, scriptReportRoute, accessTablesRoute, accessCheckRoute, accessRoute, namingRoute, actionPreviewRoute, dashboardRoute, homePageRoute, allTablesRoute, sourceBrowserRoute, copySetupRoute, jobsRoute, accessTokensRoute, findPersonRoute, waitingForAccessRoute, leaversRoute, linkMotherDuckRoute, instanceHealthRoute, appsRoute, glossaryRoute, setupRoute, setupPersonRoute, setupPeopleRoute, tableRoute, docRoute, newRowRoute]),
])
