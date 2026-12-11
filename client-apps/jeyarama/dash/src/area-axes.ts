import { areaAxes, areaFilters, areaLevels, areaLoader, type AreaAxis, type AreaRead, type AreaRows, type DeclaredArea } from '@featherbase/shop-floor'
import manifest from '../featherbase.json' with { type: 'json' }
import { APP_VERSION_HEADERS } from './api'
import { SITE_KIND_FIELDS, openStore } from './site-kind'

// #1282 G1–G6: Dash's areas for the shared area picker, on a staff screen (so a Site
// reads "Store", G6). The hierarchy is the one featherbase.json declares, and the walk over it
// is Shop Floor's (#1541), the Admin's picker uses too. Here is only how Dash reads a level.

const DECLARED = (manifest as unknown as { areas: DeclaredArea[] }).areas

/** Dash's one adaptation: a Site is offered when it is an open store by the server's own rule (openStore), which
 *  reads site_kind and status where the instance has them; the declaration's is_store filter cannot say that. */
const STORES = 'Site'

export const DASH_AREAS: AreaAxis[] = areaAxes(DECLARED)

/** The most Sites one count reads: a cluster holds far fewer. */
const SITE_ROWS = 2000

async function list(table: string, filters: unknown[], fields: string[], limit: number, orderBy?: string): Promise<AreaRows> {
  const query = new URLSearchParams({ filters: JSON.stringify(filters), fields: JSON.stringify(fields), limit_page_length: String(limit) })
  if (orderBy) query.set('order_by', orderBy)
  const response = await fetch(`/api/table/${encodeURIComponent(table)}?${query}`, { credentials: 'same-origin', headers: APP_VERSION_HEADERS })
  if (!response.ok) throw new Error(`The ${table} list could not be read`)
  return response.json() as Promise<AreaRows>
}

/** The Site columns openStore reads that this viewer may read here (an instance may not have site_kind or status). */
let storeColumns: Promise<string[]> | undefined
function storeFields(): Promise<string[]> {
  storeColumns ??= fetch(`/api/table/${STORES}:meta`, { credentials: 'same-origin', headers: APP_VERSION_HEADERS })
    .then(r => (r.ok ? r.json() as Promise<{ readable_columns?: string[] }> : {}))
    .then(meta => ['is_store', ...SITE_KIND_FIELDS].filter(c => (meta as { readable_columns?: string[] }).readable_columns?.includes(c)), () => [])
  return storeColumns
}

/** A level's rows under a parent; for Site only the open stores, as the server's Correct and Also Give check them (Codex standard round 1). */
async function rowsOf(read: AreaRead): Promise<AreaRows> {
  const { level, under, fields, limit, orderBy } = read
  if (level.table !== STORES) return list(level.table, areaFilters(read), fields, limit, orderBy)
  const { data } = await list(STORES, under, [...new Set([...fields, ...await storeFields()])], SITE_ROWS, orderBy)
  const open = data.filter(openStore)
  return { data: open.slice(0, limit), total: open.length }
}

/** A column of the picker: the level's rows under the row picked before it, each with how many of the next level it holds. */
export const loadDashArea = areaLoader(areaLevels(DECLARED), rowsOf)

/** For tests: forget the Site columns read for this page. */
export function forgetStoreFields() { storeColumns = undefined }
