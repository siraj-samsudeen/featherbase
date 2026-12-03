// The live org chart, as Forecasting needs it (#1419; Siraj, 28-Nov-2026: read live and read-only from the
// instance's own Tables, Dash's org chart). The server reads only the columns the manifest's baseTables.read names,
// with the app's own access, and hands the pages the derived map; the client never reads those Tables.
// Dates: a Section Subcategory or Job Assignment row's Ends On is its last day; a Merchandise Assignment's Ends On is
// the first day it no longer applies (each Table's own description says so).

import type { HeadRole } from './shared/can'

type Row = Record<string, unknown>
interface BaseTables { list(table: string, args: { fields: string[]; filters?: [string, string, unknown][]; limit_start?: number; limit_page_length?: number; order_by?: string }): Promise<Row[]> }

export interface OrgSection { id: string; name: string; floor: string; floorOrder: number; teamLeaders: string[]
  /** The Team Leaders' Employee rows, in the order of teamLeaders. */
  teamLeaderIds: string[]
  /** #1498: their Persons (who they sign in as), in the same order; null for one whose Employee row names none. */
  teamLeaderPersons: (string | null)[] }
export interface OrgSubcategory { section: string | null; buyer: string | null
  /** The head whose subcategory it is today (#1467): of the category, subdivision, division and merchandising heads'
   *  Merchandise Assignments that cover it, the most specific row's (one naming the subcategory, then its category,
   *  its subdivision, its division, then one naming none, over everything, #1465). Called the category head on the
   *  pages, whichever level they head. */
  categoryHead: string | null
  /** That head's Employee row: people are told apart by it, never by name (two can share one). */
  categoryHeadId: string | null
  /** The level they head it at, as their row's responsibility says. */
  headRole?: HeadRole }
/** Someone who heads merchandise at the store today (#1465): a category, subdivision, division or merchandising head,
 *  from their Merchandise Assignment rows, and every subcategory code at the store their rows cover. */
export interface OrgHead { id: string; name: string; responsibility: string; codes: string[] }
/** One store's org chart today: its sections (floor, floor order, Team Leaders), its Store Managers, and each
 *  subcategory's section, buyer and category head, by subcategory code. */
export interface OrgChart { store: string; region: string | null; sections: OrgSection[]; storeManagers: string[]
  /** The Store Managers' Employee rows, in the order of storeManagers. */
  storeManagerIds: string[]; subcategories: Record<string, OrgSubcategory>
  /** The region's stores, short code → name, for the stores a transfer names. */
  stores: Record<string, string>
  /** Each person the chart names → their Employee row, so a page can link them (#1227). */
  people: Record<string, string>
  /** The store's merchandise heads (#1465), each with what they cover; a subcategory's categoryHead is the most
   *  specific of them. */
  heads: OrgHead[] }

/** A Date column's calendar day: the database client returns a Date at UTC midnight, a page or a test the text. */
const day = (v: unknown) => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v == null ? '' : String(v))
  return m ? m[1] : null
}
/** Applies on `today`, its Ends On being its last day. */
const throughEnd = (r: Row, today: string) => (!day(r.starts_on) || day(r.starts_on)! <= today) && (!day(r.ends_on) || day(r.ends_on)! >= today)
/** Applies on `today`, its Ends On being the first day it no longer applies. */
const beforeEnd = (r: Row, today: string) => (!day(r.starts_on) || day(r.starts_on)! <= today) && (!day(r.ends_on) || day(r.ends_on)! > today)
/** Of rows that apply, the one that started last. */
const latest = (rows: Row[]) => rows.sort((a, b) => String(day(b.starts_on) ?? '').localeCompare(String(day(a.starts_on) ?? '')))[0]
/** A Merchandise Assignment's links, most specific first: the deepest one filled says what the row covers. */
export const MERCHANDISE_LEVELS = ['subcategory', 'category', 'subdivision', 'division'] as const
/** The responsibilities that head merchandise (#1467, #1465), and the role each is on the pages. A merchandising head's
 *  row names no level: it covers everything in its region (or every region, when it names none). */
export const HEAD_RESPONSIBILITIES: Record<string, HeadRole> =
  { 'Category head': 'Category Head', 'Subdivision head': 'Subdivision Head', 'Division head': 'Division Head', 'Merchandising head': 'Merchandising Head' }
/** Every row a read matches: the platform serves a list 500 rows a page, one read at a time. */
const PAGE = 500
async function all(base: BaseTables, table: string, args: { fields: string[]; filters?: [string, string, unknown][] }): Promise<Row[]> {
  const rows: Row[] = []
  for (;;) {
    const page = await base.list(table, { ...args, order_by: 'row_id asc', limit_start: rows.length, limit_page_length: PAGE })
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

/** One store's chart today: `orgCharts` for one store. */
export async function orgChart(base: BaseTables, store: string, today: string, sold: string[] = []): Promise<OrgChart> {
  return (await orgCharts(base, [{ store, sold }], today))[store]
}

/** Rows grouped by a column, each group in the order read. */
const byColumn = (rows: Row[], column: string) => {
  const out = new Map<string, Row[]>()
  for (const r of rows) { const k = String(r[column] ?? ''); out.set(k, [...(out.get(k) ?? []), r]) }
  return out
}

/** Several stores' charts today, each exactly as it would be read alone (TASK-00017): every org Table is read once for
 *  all of them and the rows split by store here, so a person with many stores waits for one read, not one a store.
 *  `sold`: the subcategory codes the store's forecast lines carry (#1465), so one placed in no section still gets its
 *  heads; without it, the codes the store's sections and merchandise rows name. */
export async function orgCharts(base: BaseTables, asks: { store: string; sold?: string[] }[], today: string): Promise<Record<string, OrgChart>> {
  const storeIds = [...new Set(asks.map(a => a.store))]
  if (!storeIds.length) return {}
  // one read at a time: the platform refuses a handler's base Table reads awaited together
  const regionOf = new Map((await all(base, 'Site', { fields: ['row_id', 'operating_region'], filters: [['row_id', 'in', storeIds]] }))
    .map(s => [String(s.row_id), String(s.operating_region ?? '') || null]))
  const regions = [...new Set([...regionOf.values()].filter((r): r is string => !!r))]
  const sitesOf = byColumn(regions.length ? await all(base, 'Site', { fields: ['row_id', 'name', 'operating_region'], filters: [['operating_region', 'in', regions]] }) : [], 'operating_region')
  const sectionsOf = byColumn(await all(base, 'Section', { fields: ['row_id', 'name', 'floor', 'status', 'site'], filters: [['site', 'in', storeIds]] }), 'site')
  const floorsOf = byColumn(await all(base, 'Store Floor', { fields: ['row_id', 'name', 'floor_order', 'site'], filters: [['site', 'in', storeIds]] }), 'site')
  const placedOf = byColumn(await all(base, 'Section Subcategory', { fields: ['subcategory', 'section', 'starts_on', 'ends_on', 'store'], filters: [['store', 'in', storeIds]] }), 'store')
  const jobsOf = byColumn((await all(base, 'Job Assignment', { fields: ['employee', 'job', 'section', 'starts_on', 'ends_on', 'site'], filters: [['site', 'in', storeIds], ['job', 'in', ['Team Leader', 'Store Manager']]] }))
    .filter(j => throughEnd(j, today)), 'site')
  const merchToday = (await all(base, 'Merchandise Assignment', { fields: ['employee', 'responsibility', 'division', 'subdivision', 'category', 'subcategory', 'operating_region', 'starts_on', 'ends_on'],
    filters: [['responsibility', 'in', ['Buyer', ...Object.keys(HEAD_RESPONSIBILITIES)]]] })).filter(m => beforeEnd(m, today))

  // each store's own rows, as a read of that store alone would give them
  const parts = storeIds.map(store => {
    const region = regionOf.get(store) ?? null
    const todays = jobsOf.get(store) ?? []
    // the region's rows and the rows for every region (no region named, #1465)
    const merch = merchToday.filter(m => !String(m.operating_region ?? '') || String(m.operating_region) === region)
    // each subcategory's section today: of its rows that apply, the one that started last
    const bySub = new Map<string, Row[]>()
    for (const r of (placedOf.get(store) ?? []).filter(r => throughEnd(r, today))) bySub.set(String(r.subcategory), [...(bySub.get(String(r.subcategory)) ?? []), r])
    const sold = [...new Set(asks.filter(a => a.store === store).flatMap(a => a.sold ?? []))]
    const named = [...new Set([...bySub.keys(), ...merch.map(m => String(m.subcategory ?? '')).filter(Boolean), ...sold.filter(Boolean)])]
    const people = new Set([...todays, ...merch].map(r => String(r.employee ?? '')).filter(Boolean))
    return { store, region, todays, merch, bySub, named, people }
  })
  const everyone = [...new Set(parts.flatMap(p => [...p.people]))]
  const allNames = new Map<string, string>()
  const personOf = new Map<string, string>()
  for (let i = 0; i < everyone.length; i += PAGE)
    for (const e of await all(base, 'Employee', { fields: ['row_id', 'name', 'person'], filters: [['row_id', 'in', everyone.slice(i, i + PAGE)]] })) {
      allNames.set(String(e.row_id), String(e.name ?? e.row_id))
      if (e.person) personOf.set(String(e.row_id), String(e.person))
    }
  // each code's place in the merchandise tree; a code the instance doesn't know is left out (#1465)
  const everyCode = [...new Set(parts.flatMap(p => p.named))]
  const above = new Map<string, Row>()
  for (let i = 0; i < everyCode.length; i += PAGE)
    for (const r of await all(base, 'Subcategory', { fields: ['row_id', 'category', 'subdivision', 'division'], filters: [['row_id', 'in', everyCode.slice(i, i + PAGE)]] })) above.set(String(r.row_id), r)

  const out: Record<string, OrgChart> = {}
  for (const { store, region, todays, merch, bySub, named, people } of parts) {
    // the Employee rows, in the order read (by row id), of this store's people only
    const names = new Map([...allNames].filter(([id]) => people.has(id)))
    const nameOf = (id: unknown) => (id ? names.get(String(id)) ?? String(id) : null)
    const stores = Object.fromEntries((region ? sitesOf.get(region) ?? [] : []).map(x => [String(x.row_id), String(x.name ?? x.row_id)]))
    const floorOf = new Map((floorsOf.get(store) ?? []).map(f => [String(f.row_id), f]))
    const orgSections: OrgSection[] = (sectionsOf.get(store) ?? []).filter(s => String(s.status ?? 'Active') !== 'Closed').map(s => {
      const f = floorOf.get(String(s.floor ?? ''))
      return { id: String(s.row_id), name: String(s.name), floor: f ? String(f.name) : 'No floor', floorOrder: f?.floor_order == null ? 99 : Number(f.floor_order),
        ...(tls => ({ teamLeaders: tls.map(j => nameOf(j.employee)!), teamLeaderIds: tls.map(j => String(j.employee)),
          teamLeaderPersons: tls.map(j => personOf.get(String(j.employee)) ?? null) }))(
          todays.filter(j => j.job === 'Team Leader' && j.employee && String(j.section ?? '') === String(s.row_id))) }
    })
    const codes = named.filter(c => above.has(c) || bySub.has(c))
    /** How specific a merchandise row is: the index of its deepest filled link, or past them all for a row naming none
     *  (a merchandising head's, over everything). A row covers what that link names (as Dash reads it). */
    const rank = (m: Row) => { const i = MERCHANDISE_LEVELS.findIndex(l => String(m[l] ?? '')); return i < 0 ? MERCHANDISE_LEVELS.length : i }
    const covers = (m: Row, code: string) => {
      const level = MERCHANDISE_LEVELS[rank(m)]
      if (!level) return true
      return String(m[level]) === (level === 'subcategory' ? code : String(above.get(code)?.[level] ?? ''))
    }
    // #1467: whose subcategory it is. Of the rows that cover it, the most specific wins (a head named for one
    // subcategory over its category's, a category's over its division's), and of two alike the one that started last.
    const who = (code: string, responsibilities: string[]) => {
      const mine = merch.filter(m => responsibilities.includes(String(m.responsibility)) && m.employee && covers(m, code))
      const best = Math.min(...mine.map(rank))
      const row = latest(mine.filter(m => rank(m) === best))
      return { name: row ? nameOf(row.employee) : null, id: row ? String(row.employee) : null, role: row ? HEAD_RESPONSIBILITIES[String(row.responsibility)] : undefined }
    }
    const managers = todays.filter(j => j.job === 'Store Manager' && j.employee)
    const subcategories: Record<string, OrgSubcategory> = {}
    for (const code of codes) subcategories[code] = { section: latest(bySub.get(code) ?? []) ? String(latest(bySub.get(code)!).section ?? '') || null : null,
      buyer: who(code, ['Buyer']).name, ...(h => ({ categoryHead: h.name, categoryHeadId: h.id, ...(h.role ? { headRole: h.role } : {}) }))(who(code, Object.keys(HEAD_RESPONSIBILITIES))) }
    // every head and what they cover here (#1465): all their rows' codes, the most specific responsibility named
    const heads = new Map<string, OrgHead & { rank: number }>()
    for (const m of merch.filter(m => String(m.responsibility) in HEAD_RESPONSIBILITIES && m.employee)) {
      const id = String(m.employee), mine = codes.filter(c => covers(m, c))
      if (!mine.length) continue
      const h = heads.get(id) ?? heads.set(id, { id, name: nameOf(id)!, responsibility: String(m.responsibility), codes: [], rank: rank(m) }).get(id)!
      h.codes = [...new Set([...h.codes, ...mine])].sort()
      if (rank(m) < h.rank) { h.rank = rank(m); h.responsibility = String(m.responsibility) }
    }
    out[store] = { store, region, stores, people: Object.fromEntries([...names].map(([id, name]) => [name, id])), sections: orgSections, storeManagers: managers.map(j => nameOf(j.employee)!),
      storeManagerIds: managers.map(j => String(j.employee)), subcategories, heads: [...heads.values()].map(({ rank: _, ...h }) => h) }
  }
  return out
}
