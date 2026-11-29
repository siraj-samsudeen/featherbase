// Vitest globalSetup: prove the run is pointed at the right database and that
// it is up to date, then empty the tables that outlive a run — once, before
// the run starts.
//
// Every test body is transaction-isolated by the feather-testing-postgres
// sandbox and rolls back on its own. Two tables still carry committed rows
// into the next run, and in both cases the resulting failure points anywhere
// but at stale state:
//
//   background_job — a run that dies partway through (Ctrl-C, crash, restart)
//     commits nothing and yet leaves `queued` rows behind: jobs enqueued by
//     tests that DID complete, which the worker never got to drain. The next
//     run sees them, `drainJobs()` returns a higher count than the test
//     expected, and JOB-003 fails with `expected 2 to be 1` — reading as a
//     real bug in the recurring-job code, or as flake.
//
//   user_event — the read-side trail (#101) is written by the app itself, so
//     `./init.sh`, the Playwright e2e suite, and any manual click-through all
//     commit rows as Administrator, outside any sandbox. `eventSummary` scans
//     only the newest 800 rows per user, so once a few hundred of those pile
//     up, an event a test deliberately backdates sinks below the scan window
//     and is simply absent from the summary. The clamp test then dies on
//     `Cannot read properties of undefined (reading 'visits')`, which reads as
//     a broken endpoint rather than a crowded table. Losing the trail costs
//     nothing: it is telemetry, the client keeps its own warm mirror, and
//     nothing user-visible depends on old rows.
//
// This runs in the main Vitest process, OUTSIDE any sandbox transaction, so
// the deletes really commit and every run starts from known-empty state. It is
// deliberately global rather than per-file: both tables are shared across
// files, which is also why both suites set `fileParallelism: false`. This
// closes the same hole at run scope.

// Before any of that, two questions the run should answer in one sentence
// rather than in a hundred confusing assertion failures:
//
//   WHICH database is this? The test default is `featherbase_test`, but an
//     explicit DATABASE_URL overrides it, and a stale one exported in the
//     shell is easy not to notice. Every database records the environment it
//     belongs to (src/db-environment.ts), so a dev database reached from a
//     test run is caught here — not thirteen files later, where it reads as
//     thirteen real bugs.
//
//   IS IT UP TO DATE? A database a migration behind fails in whatever test
//     happens to touch the new column first. Phoenix's `mix test` migrates on
//     every run and Django's `--keepdb` does the same; Rails loads the schema
//     and only then raises if anything is still pending. We follow that: fix
//     it forward by migrating, then assert nothing is left — the assertion is
//     the backstop for a migration that cannot apply, not the primary path.
import postgres from 'postgres'
import { config } from '../src/config'
import { ensureExternalDatabase } from './external-database'

// instance_settings_apply (#465 D5): the CLI tests apply a settings file for
// real, and a run killed before their cleanup would leave every field that
// file named locked for every later run.
// request_log (#1468): written for every call, so committed tests and e2e runs leave rows nothing reads again.
const SHARED_TABLES = ['background_job', 'user_event', 'instance_settings_apply', 'request_log']

export async function setup() {
  // Uses the app's own connection, since runMigrations and the environment
  // check both run against `src/db`'s pool.
  const { assertDatabaseEnvironment } = await import('../src/db-environment')
  const { runMigrations, pendingMigrations } = await import('../src/migrate')
  const { sql: appSql } = await import('../src/db')

  await assertDatabaseEnvironment()
  // The suite opts into the mock Google provider (vitest.config.ts `env`), but
  // that only reaches the test workers. Migration 0003 turns Google on only
  // when it can work, so the migrating process must see the same opt-in.
  if (process.env.ALLOW_MOCK_OAUTH === undefined) process.env.ALLOW_MOCK_OAUTH = '1'
  await runMigrations(console.log)
  const pending = await pendingMigrations()
  if (pending.length > 0)
    throw new Error(
      `Refusing to run: ${pending.length} migration(s) did not apply:\n  ${pending.join('\n  ')}`,
    )
  await appSql.end({ timeout: 5 }).catch(() => {})
  await ensureExternalDatabase()

  const sql = postgres(config.databaseUrl, { onnotice: () => {}, prepare: false })
  try {
    for (const table of SHARED_TABLES) {
      // A fresh checkout may not have migrated yet. Emptying a table that does
      // not exist would fail the whole run with an error that hides the real
      // cause, so treat an absent table as an already-empty one.
      const [{ exists }] = await sql<{ exists: boolean }[]>`
        select to_regclass(${'featherbase.' + table}) is not null as exists`
      if (exists) await sql`delete from ${sql('featherbase.' + table)}`
    }
    // Migration 0003 only runs once, so a database first migrated by hand
    // without the opt-in above keeps Google off for good, and the suite's Google
    // tests fail with a null redirect. Match the opt-in on every run.
    await sql`update featherbase.sign_in_method set enabled = true where row_id = 'google'`
  } finally {
    await sql.end({ timeout: 5 })
  }
}
