// What an app's platform tests use: the real server, in this process, with every
// test inside a transaction that is rolled back. An app's test imports from here
// and from nowhere else in the platform (pnpm check:app-imports).
//
// Decided in the owner's absence (11-Dec-2026, #1538, ADR 0029): the kit runs the
// platform's own server code, not a second implementation and not HTTP against an
// image. Every name is listed; add one here when a test needs it.

// The test: `test('…', async ({ admin, createUser, db }) => …)`. Each one gets its
// own rolled-back transaction, an Administrator client and a way to make people.
export { test, isTestDatabaseOpen, sandboxRequest, settleSandboxRequests } from 'server/test/pg-test-shared'
export { patchDoc } from 'server/test/fixtures'
export { makeClient, type CreateUserFn, type TestClient } from 'feather-testing-postgres'

// The server itself and its database connection (inside a test: the test's transaction).
export { app } from 'server/src/index'
export { sql } from 'server/src/db'

// Installing and loading apps, as boot does.
export { artifactDigest, availableRuntimeVersions, discoverPackages, unshippedApps } from 'server/src/runtime-packages'
export { loadInstalledApps } from 'server/src/apps'
export { runHealthChecks } from 'server/src/instance-health'

// Reading what the platform decided, to check an app's rules against it.
export { tableRelation } from 'server/src/table-engine'
export { NoPersonScope, resolvePersonScope } from 'server/src/person-scope'

// Signing in and working as another person.
export { issueSession } from 'server/src/auth'
export { sweepExpiredViewAs } from 'server/src/view-as'

// Stand-ins at the platform's outer edges: named variables, outside sources, alerts.
export { withNamedVariable } from 'server/src/env'
export { invalidateSources } from 'server/src/sources/registry'
export { _setAlertSender } from 'server/src/waiting-for-access'
