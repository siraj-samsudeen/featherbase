// The reasons a person gives for a forecast change: the rows of forecasting.change_reason, the list Save is checked
// against. A change's reason links to a row by its row id, so the row id is the code the page sends and looks up.
import { useEffect, useState } from 'react'
import { listWhere } from '../api'

export const REASON_TABLE = 'forecasting.change_reason'

/** One reason as the page knows it; `only` keeps it to a month change or a day change. A retired one (#1484) is never
 *  offered, and still names the changes that gave it. */
export interface Reason { code: string; label: string; only?: 'month' | 'day'; retired?: true }
/** One row of the Table, as read, retired rows included. */
export interface ReasonRow { row_id: string; label: string; applies_to: 'both' | 'month' | 'day' | null; sort_order: number | null; retired_at?: string | null }

/** The Table's rows as reasons, in their order; a row with no order goes last. */
export function reasonsFrom(rows: ReasonRow[]): Reason[] {
  const order = (r: ReasonRow) => r.sort_order ?? Number.MAX_SAFE_INTEGER
  return [...rows].sort((a, b) => order(a) - order(b)).map(r => ({
    code: r.row_id, label: r.label, ...(r.applies_to === 'month' || r.applies_to === 'day' ? { only: r.applies_to } : {}),
    ...(r.retired_at ? { retired: true as const } : {}),
  }))
}

/** The reasons offered for a month change or a day change: never a retired one. */
export const offeredFor = (reasons: Reason[], scope: 'month' | 'day') => reasons.filter(r => !r.retired && (!r.only || r.only === scope))

/** A reason's label; its code when the list doesn't have it (still loading, or the row is gone). */
export const labelOf = (reasons: Reason[] | null, code: string) => reasons?.find(r => r.code === code)?.label ?? code

// One read per page load, shared by every form and card on the page.
let read: Promise<Reason[]> | null = null

/** The reasons, retired ones included, read once when first asked for; null while the read is on its way. A failed
 *  read gives none, and the next screen to ask reads again. */
export function useReasons(): Reason[] | null {
  const [reasons, setReasons] = useState<Reason[] | null>(null)
  useEffect(() => {
    let gone = false
    read ??= listWhere<ReasonRow>(REASON_TABLE, ['label', 'applies_to', 'sort_order', 'retired_at'], [], 'sort_order asc', { withRetired: true }).then(reasonsFrom)
    read.then(r => { if (!gone) setReasons(r) }, () => { read = null; if (!gone) setReasons([]) })
    return () => { gone = true }
  }, [])
  return reasons
}
