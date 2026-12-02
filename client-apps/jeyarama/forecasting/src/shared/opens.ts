// Whether the signed-in person may open a Table's records in Featherbase, so a record shows as a link or as plain
// text (#1227). Asked once per page of the platform's own list of the Tables the person may read
// (/api/navigable_tables), which answers without refusing. #1499: it used to ask each Table's description
// (`GET /api/table/Employee:meta`), and for store staff, who may not read Employee, every page load left a 403 in the
// Request Log. Unknown, or a failed answer, counts as no.

let readable: Promise<Set<string>> | null = null
function readableTables(): Promise<Set<string>> {
  readable ??= fetch('/api/navigable_tables', { credentials: 'same-origin' })
    .then(r => (r.ok ? r.json() : { tables: [] }) as Promise<{ tables?: unknown }>)
    .then(body => new Set(Array.isArray(body.tables) ? body.tables.map(String) : []))
    .catch(() => { readable = null; return new Set<string>() })
  return readable
}

export const canOpenTable = (table: string): Promise<boolean> => readableTables().then(tables => tables.has(table))

/** For tests: forget the answer, as a new page would. */
export const forgetOpens = () => { readable = null }
