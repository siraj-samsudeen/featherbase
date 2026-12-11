// Who reads which rows (#1454, rama_dw #4935): exactly as Dash. Every Forecasting Table about places (the read-only
// copies, by their datasets' filters; the review Tables, by scopedTables) is read only within each person's places,
// as the instance's org-chart scope provider (Dash's) gives them, by the platform on every read path: section staff
// their section, a Team Leader theirs, a Store Manager the store, a category head their subcategories at their
// region's stores. A row a person wrote is always theirs. Whether someone has any place is the platform's to answer
// (GET /api/my_places, #1559), so the page tells someone with none that they have no access (main.tsx).

/** #1461: the plant codes the reader's places name (each place's `store` filter holds plant codes, as a Run's lines do). */
export function plantsIn(places: readonly { filters?: Readonly<Record<string, readonly string[]>> }[] | undefined): string[] {
  return [...new Set((places ?? []).flatMap(p => p.filters?.store ?? []))]
}
