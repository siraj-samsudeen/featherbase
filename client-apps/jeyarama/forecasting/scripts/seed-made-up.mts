// LOCAL DEVELOPMENT ONLY. Gets a throwaway Featherbase database ready for the Forecasting app: installs it, adds a
// Home Page shortcut and two made-up proposed reasons. The made-up people, numbers, ideas and Runs this script used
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
// team-leader-december.json feeds the tests and the story). The ten official reasons come with the app (declared rows,
// #1505); two that people "wrote" are added here, so the change form's comment has something to suggest.
{
  const [loaded] = await sql`select 1 from forecasting.reason where status = 'proposed' limit 1`
  if (!loaded) {
    const add = (table: string, row: Record<string, unknown>) => call(`/api/table/${encodeURIComponent(table)}`, { method: 'POST', body: JSON.stringify(row) })
    for (const label of ['Water logging near store', 'Road work blocking entrance']) await add('forecasting.reason', { label, status: 'proposed' })
    console.log("Forecasting: two proposed reasons. The Run's figures come from a load of the read-only copies.")
  }
}

console.log(`Forecasting: ready. Sign in and open the app:  ${signIn}  as Administrator / admin (development only).
    The pages read the read-only copies of the warehouse, which a load fills; until then the app says no Run is loaded.`)
await sql.end?.()  // the open pool would keep this script, and so the dev command, waiting
process.exit(0)
