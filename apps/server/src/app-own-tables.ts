// #1524: an app's own Tables are the ones it declares: prefixed (`app.table`)
// or plainly named ("Site", taken over or created on install, its owner_app
// the app). Checks that run inside app code read this list, never the prefix.
const own = new Map<string, ReadonlySet<string>>()

/** Set when the app's files are loaded. */
export function registerAppTables(app: string, tables: readonly string[]): void {
  own.set(app, new Set(tables))
}

/** Whether `table` is one of `app`'s own Tables. */
export function isAppsOwnTable(app: string, table: string): boolean {
  return table.startsWith(`${app}.`) || (own.get(app)?.has(table) ?? false)
}

/** The loaded app that declares a plainly named Table, if any. */
export function appDeclaring(table: string): string | undefined {
  for (const [app, tables] of own) if (tables.has(table)) return app
  return undefined
}
