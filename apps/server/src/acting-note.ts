// #1469: what a notice says when the change behind it was made by a tester acting as someone:
// both names, so nobody reads it as the person's own doing. Small, like view-as-context.ts, so
// the mail queue and any trigger can ask without a cycle.
import { sql } from './db'
import { actingAs } from './view-as-context'

/** The tester's and the person's names while the request in hand is acting; null otherwise. */
export async function actingNames(db: typeof sql = sql): Promise<{ tester: string; person: string } | null> {
  const as = actingAs()
  if (!as) return null
  const rows = await db`select row_id, coalesce(nullif(trim(full_name), ''), '@' || nullif(username, ''), 'Unnamed person') as name
    from person where row_id in ${db([as.tester, as.person])}`
  const name = (id: string) => String(rows.find((r) => r.row_id === id)?.name ?? 'Unnamed person')
  return { tester: name(as.tester), person: name(as.person) }
}
