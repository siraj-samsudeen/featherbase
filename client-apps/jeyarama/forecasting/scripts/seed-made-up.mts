// LOCAL DEVELOPMENT ONLY. Gets a throwaway Featherbase database ready for the Forecasting app: installs it, adds a
// Home Page shortcut and the closed list of change reasons. The made-up people, numbers, ideas and Runs this script used
// to add belonged to the legacy prototype Tables, which Forecasting 0.16.0 removed; the pages now read only the
// read-only copies, which a load fills. No real store, person, code or figure.
//
// Normally run for you: `pnpm dev jeyarama/forecasting --made-up-data`. It refuses a database not
// stamped `development`, and a rerun adds nothing that is already there.
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const checkout = resolve(appDir, '../../..')
if (!process.env.DATABASE_URL || !process.env.FEATHERBASE_API_URL)
  throw new Error('Set DATABASE_URL and FEATHERBASE_API_URL to the same throwaway instance, or run: pnpm dev jeyarama/forecasting --made-up-data')
const api = process.env.FEATHERBASE_API_URL
const { sql } = await import(pathToFileURL(resolve(checkout, 'apps/server/src/db.ts')).href)
const version = JSON.parse(await readFile(resolve(appDir, 'package.json'), 'utf8')).version

const [stamp] = await sql`select value from featherbase.internal_metadata where key = 'environment'`.catch(() => [])
if (stamp?.value !== 'development') throw new Error('Refusing: this database is not stamped development')

const login = await (await fetch(`${api}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ usr: 'Administrator', pwd: 'admin' }) })).json() as { token: string }
async function call<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${api}${path}`, { ...init, headers: { authorization: `Bearer ${login.token}`, 'content-type': 'application/json',
    'X-Featherbase-App-Version': `forecasting@${version}`, ...init.headers } })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(body)}`)
  return body as T
}
const save = (table: string, row: Record<string, unknown>) =>
  call<{ row_id?: string; data?: { row_id: string } }>('/api/save_row', { method: 'POST', body: JSON.stringify({ table, row }) })
    .then(r => r.row_id ?? r.data?.row_id ?? '')

const [installed] = await sql`select 1 from installed_app where name = 'forecasting'`
if (!installed) await call('/api/install_app', { method: 'POST', body: JSON.stringify({ name: 'forecasting' }) })

// The Administrator's way in from the Admin sidebar: an app with its own pages gets no module page, so
// this local instance adds one, "Forecasting", whose shortcut opens the app. Added once; a rerun keeps it.
const signIn = `${`http://localhost:${process.env.WEB_PORT ?? ''}`}/featherbase/login?next=%2Fforecasting%2F`
const page = await fetch(`${api}/api/table/${encodeURIComponent('Home Page')}/forecasting`, { headers: { authorization: `Bearer ${login.token}` } })
if (page.status === 404) await save('Home Page', { row_id: 'forecasting', label: 'Forecasting', module: 'Forecasting', sequence: 10,
  shortcuts: JSON.stringify([{ label: 'Open Forecasting', type: 'url', link_to: '/forecasting/', description: "Review the month's forecast, section by section" }]) })

// The Run's figures are read-only copies of the warehouse feeds (#1418): only a load writes them (fixtures/
// team-leader-december.json feeds the tests and the story). The one list of reasons (#1500) is added here: the ten
// agreed official reasons by their ids when missing, and two that people "wrote", so the comment has something to
// suggest. On a real instance the official reasons come with the app, not from here.
{
  const [loaded] = await sql`select 1 from forecasting.reason where row_id = 'new_stock_arriving' limit 1`
  if (!loaded) {
    // the reasons are ordinary rows; they keep their codes as ids, so they are created, not saved over
    const add = (table: string, row: Record<string, unknown>) => call(`/api/table/${encodeURIComponent(table)}`, { method: 'POST', body: JSON.stringify(row) })
    const reasons: [string, string, string, string, string, string][] = [
      ['new_stock_arriving', 'Stock', 'New stock arriving', 'more', 'both', 'New range, restock or a best seller back.'],
      ['stock_out_or_short', 'Stock', 'Stock out or short', 'fewer', 'both', 'Out of stock, or sizes or colours missing.'],
      ['excess_or_non_moving_stock', 'Stock', 'Excess or non-moving stock', 'both', 'both', 'Too much stock, or not selling. Tick Promotion too if clearing it.'],
      ['promotion_or_clearance', 'Price', 'Promotion or clearance', 'both', 'both', 'An offer, brand promotion or clearance sale starting or ending.'],
      ['festival_or_event', 'Occasion', 'Festival or event', 'both', 'both', 'A festival, local event or salary day, or one that moved.'],
      ['store_execution_gap', 'Store', 'Store execution gap', 'fewer', 'both', 'Low footfall or conversion, short of staff, not on display.'],
      ['store_closed_or_short_hours', 'Store', 'Store closed or short hours', 'fewer', 'both', 'Shut or shorter hours: repairs, strike, election.'],
      ['bulk_or_corporate_order', 'One-off order', 'Bulk or corporate order', 'more', 'both', 'A single large order the forecast can’t expect.'],
      ['forecast_or_target_off', 'Forecast', 'Forecast or target off', 'both', 'both', 'Too high or low: a missed trend, an unusual last period.'],
      ['sales_data_incomplete', 'Data', 'Sales data incomplete', 'fewer', 'explaining_a_day', 'Day not fully loaded, or a till didn’t sync.']]
    for (const [i, [row_id, driver, label, direction, used_in, description]] of reasons.entries())
      await add('forecasting.reason', { row_id, driver, label, direction, used_in, description, status: 'official', sort_order: i + 1 })
    for (const label of ['Water logging near store', 'Road work blocking entrance']) await add('forecasting.reason', { label, status: 'proposed' })
    console.log("Forecasting: the reasons. The Run's figures come from a load of the read-only copies.")
  }
}

console.log(`Forecasting: ready. Sign in and open the app:  ${signIn}  as Administrator / admin (development only).
    The pages read the read-only copies of the warehouse, which a load fills; until then the app says no Run is loaded.`)
await sql.end?.()  // the open pool would keep this script, and so the dev command, waiting
process.exit(0)
