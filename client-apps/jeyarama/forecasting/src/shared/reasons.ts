// The one list of reasons (#1500): why a forecast is changed, and why a day went off it. The rows of forecasting.reason,
// the list Save is checked against. A change's or a day's reason links to a row by its row id, so the row id is the
// code the page sends and looks up. Official reasons are tiles; proposed ones grew from what people wrote in a comment
// and are suggested to the next person who writes something like them. Nothing is ever ticked for a person.
import { useEffect, useState } from 'react'
import { listWhere } from '../api'

export const REASON_TABLE = 'forecasting.reason'
/** The two Tables that link a change or a day to its reasons, each by reason_code. */
export const REASON_LINKS = ['forecasting.forecast_change_reason', 'forecasting.day_explanation_reason'] as const

/** Which way a number moves sales: a change up or a day above the forecast is `more`. */
export type SalesWay = 'more' | 'fewer'
export type ReasonDirection = SalesWay | 'both'
export type UsedIn = 'both' | 'explaining_a_day'
export type ReasonStatus = 'official' | 'proposed'

/** One reason as the page knows it. A retired one is never offered, and still names the changes that gave it. */
export interface Reason {
  code: string; label: string; driver: string | null; direction: ReasonDirection | null; usedIn: UsedIn
  description: string; status: ReasonStatus; mergedInto: string | null; order: number | null; retired?: true
}
/** One row of the Table, as read, retired rows included. */
export interface ReasonRow {
  row_id: string; label: string; driver?: string | null; direction?: string | null; used_in?: string | null; description?: string | null
  status?: string | null; merged_into?: string | null; sort_order: number | null; retired_at?: string | null
}
export const REASON_FIELDS = ['label', 'driver', 'direction', 'used_in', 'description', 'status', 'merged_into', 'sort_order', 'retired_at']

const asDirection = (v: unknown): ReasonDirection | null => (v === 'more' || v === 'fewer' || v === 'both' ? v : null)

/** The Table's rows as reasons, in their order; a row with no order goes last, then by label. */
export function reasonsFrom(rows: ReasonRow[]): Reason[] {
  const order = (r: ReasonRow) => r.sort_order ?? Number.MAX_SAFE_INTEGER
  return [...rows].sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label)).map(r => ({
    code: r.row_id, label: r.label, driver: r.driver || null, direction: asDirection(r.direction),
    usedIn: r.used_in === 'explaining_a_day' ? 'explaining_a_day' : 'both', description: r.description ?? '',
    status: r.status === 'proposed' ? 'proposed' : 'official', mergedInto: r.merged_into || null, order: r.sort_order,
    ...(r.retired_at ? { retired: true as const } : {}),
  }))
}

/** Whether a reason may be given for a number that way: its direction is that way, or both. A reason whose direction
 *  is not filled in yet (an official one carried over from change_reason before its columns are loaded) fits both. */
export const fitsWay = (r: Pick<Reason, 'direction'>, way: SalesWay) => !r.direction || r.direction === way || r.direction === 'both'

/**
 * The tiles offered (#1500 C10, C13): official reasons, never retired, whose direction fits the way the number went.
 * A forecast change offers only reasons used in both; explaining a day also offers the ones used only there.
 */
export function offeredFor(reasons: Reason[], way: SalesWay, { explaining = false }: { explaining?: boolean } = {}): Reason[] {
  return reasons.filter(r => r.status === 'official' && !r.retired && fitsWay(r, way) && (r.usedIn === 'both' || explaining))
}

/** The fewest letters typed before the comment suggests what others wrote. */
export const SUGGEST_FROM = 3

/** What others wrote that matches what is being typed (#1500, design update): proposed reasons still open (not
 *  retired, not merged), containing the words typed; none until 3 letters. Most used first. */
export function suggestionsFor(reasons: Reason[], typed: string, uses: ReadonlyMap<string, number> = new Map()): Reason[] {
  const q = typed.trim().toLowerCase().replace(/\s+/g, ' ')
  if (q.length < SUGGEST_FROM) return []
  return reasons.filter(r => r.status === 'proposed' && !r.retired && !r.mergedInto && r.label.toLowerCase().includes(q))
    .sort((a, b) => (uses.get(b.code) ?? 0) - (uses.get(a.code) ?? 0) || a.label.localeCompare(b.label))
}

/** The reason a code stands for now: a merged reason is the one it was merged into (#1500: Merge points, it never
 *  rewrites the saved links), followed to the end of the chain. */
export function resolve(reasons: Reason[] | null, code: string): string {
  const seen = new Set<string>()
  let at = code
  for (let r = reasons?.find(x => x.code === at); r?.mergedInto && !seen.has(r.code); r = reasons?.find(x => x.code === at)) {
    seen.add(r.code)
    at = r.mergedInto
  }
  return at
}

/** A reason's label, as the reason it now stands for; its code when the list doesn't have it (still loading, or gone). */
export const labelOf = (reasons: Reason[] | null, code: string) => { const at = resolve(reasons, code); return reasons?.find(r => r.code === at)?.label ?? code }

/** The words a person wrote, as a proposed reason's label: trimmed, single-spaced, at most 80 characters. */
export const proposedLabel = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, 80)

/** The row a person's words make: a proposed reason. Its status is sent, because the platform checks a required
 *  column before the app's own rule runs (the server still makes it proposed, whatever is sent). */
export const proposedReasonRow = (text: string) => ({ label: proposedLabel(text), status: 'proposed' as const })

// One read per page load, shared by every form and card on the page.
let read: Promise<Reason[]> | null = null
const listeners = new Set<(r: Reason[]) => void>()

/** Reads the list again (after a proposed reason is added), and tells every screen holding it. */
export function refreshReasons(): Promise<Reason[]> {
  read = listWhere<ReasonRow>(REASON_TABLE, REASON_FIELDS, [], 'sort_order asc', { withRetired: true }).then(reasonsFrom)
  return read.then(r => { for (const l of listeners) l(r); return r })
}

/** The reasons, retired ones included, read once when first asked for; null while the read is on its way. A failed
 *  read gives none and says so (`failed`), and the next screen to ask reads again. */
export function useReasonsState(): { reasons: Reason[] | null; failed: boolean } {
  const [state, setState] = useState<{ reasons: Reason[] | null; failed: boolean }>({ reasons: null, failed: false })
  useEffect(() => {
    let gone = false
    const set = (r: Reason[]) => { if (!gone) setState({ reasons: r, failed: false }) }
    listeners.add(set)
    read ??= listWhere<ReasonRow>(REASON_TABLE, REASON_FIELDS, [], 'sort_order asc', { withRetired: true }).then(reasonsFrom)
    read.then(set, () => { read = null; if (!gone) setState({ reasons: [], failed: true }) })
    return () => { gone = true; listeners.delete(set) }
  }, [])
  return state
}

/** The reasons, as useReasonsState reads them; none when the read failed. */
export const useReasons = (): Reason[] | null => useReasonsState().reasons

/** What a form says when the reasons could not be read: never "none are set up". */
export const REASONS_FAILED = 'The reasons could not be loaded. Reload the page to try again; you can still write a comment.'

/** Each row's reasons, by its row id, from a link Table (a change's or a day's). A reader who may not read the link
 *  rows sees none. */
export async function linkedReasons(table: string, ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (let i = 0; i < ids.length; i += 200) {
    const rows = await listWhere<{ parent: string; reason_code: string }>(table, ['parent', 'reason_code'], [['parent', 'in', ids.slice(i, i + 200)]])
      .catch(() => [] as { parent: string; reason_code: string }[])
    for (const r of rows) out.set(r.parent, [...(out.get(r.parent) ?? []), r.reason_code])
  }
  return out
}

/** How often each reason was given, by changes and day explanations together, as far as the reader may see. */
export interface ReasonUse { code: string; uses: number; people: number; firstUse: string | null }

/** Each reason's uses: the link rows naming it, the people who saved them, and the first. `codes` narrows it. */
export async function reasonUses(reasons: Reason[], codes?: string[]): Promise<Map<string, ReasonUse>> {
  if (codes && !codes.length) return new Map()
  // a reason's uses include those of every reason merged into it
  const asked = codes ? reasons.filter(r => codes.includes(resolve(reasons, r.code))).map(r => r.code) : null
  const filters: [string, string, unknown][] = asked ? [['reason_code', 'in', asked]] : []
  const rows = (await Promise.all(REASON_LINKS.map(t =>
    listWhere<{ reason_code: string; created_by: string | null; created_at: string | null }>(t, ['reason_code', 'created_by', 'created_at'], filters).catch(() => [])))).flat()
  return usesFrom(rows, reasons)
}

/** Counts link rows per reason: uses, distinct people, and the earliest day. With the list, a merged reason's uses
 *  count as the reason it was merged into. */
export function usesFrom(rows: { reason_code: string; created_by: string | null; created_at: string | null }[], reasons: Reason[] | null = null): Map<string, ReasonUse> {
  const out = new Map<string, ReasonUse & { who: Set<string> }>()
  for (const r of rows) {
    const code = resolve(reasons, r.reason_code)
    const u = out.get(code) ?? { code, uses: 0, people: 0, firstUse: null, who: new Set<string>() }
    u.uses++
    if (r.created_by) u.who.add(r.created_by)
    if (r.created_at && (!u.firstUse || r.created_at < u.firstUse)) u.firstUse = r.created_at
    out.set(code, u)
  }
  return new Map([...out].map(([k, { who, ...u }]) => [k, { ...u, people: who.size }]))
}

/** A proposed reason is ready to promote once it was given 10 times by 3 or more people (#1500 B6). */
export const readyToPromote = (u: ReasonUse | undefined) => Boolean(u && u.uses >= 10 && u.people >= 3)
