// What an app may use from the platform besides the UI (@featherbase/shop-floor):
// the addresses of the platform's own pages, the shapes the platform checks an
// app's answers against, and the types of the server module it loads.
//
// Every name is listed. An app needing something else asks for it here; it
// never reaches into `shared` or `apps/server` (pnpm check:app-imports).

// Addresses of the platform's pages for a Table, a row and an app.
export { appHref, rowHref, tableHref } from 'shared'

// The shape of an action's preview, as the platform checks it.
export { actionPreviewSchema, type ActionPreview } from 'shared'

// The platform's rule for which rows a person's places reach, as it runs on every
// read: an app's tests check their scope provider against it.
export { rowWithinPlaces, type ScopePlace } from 'shared'

// #1555: the platform's reports helper and its engines, for an app's tests that call a read
// without the platform: the same code the platform binds to a reader's places.
export { REPORT_ENGINES, REPORT_OPEN_TIMEOUT_MS, reportsFor } from 'shared'

// The server module's contract: what the platform hands a read, an action, a
// job and a scope provider. The contract is structural, so these are optional:
// an app that declares its own narrower types still loads.
export type {
  ActionRow,
  AppScopeFacts,
  AppScopeProvider,
  AppScopeProviderContext,
  ResolvedAppScope,
  RuntimeActionContext,
  RuntimeActionHandler,
  RuntimeJobContext,
  RuntimeJobHandler,
  RuntimeReadContext,
  RuntimeReadHandler,
} from 'shared'
