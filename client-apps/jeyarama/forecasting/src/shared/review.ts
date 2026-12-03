// What the Team Leader screen shows besides the Run, and what it asks to be done (#1419). The screen knows only
// these shapes; who keeps them (the story's memory, or the app's tables through the server) is the caller's.
import type { RowPerson } from '../api'
import type { Line } from './model'
import type { TotalChange } from './TotalChangeForm'

/** The Team Leader's answer on one line (TL-30, TL-31): forecast_line_review, and the forecast_change it sent. */
export interface Answer { status: 'accepted' | 'change_proposed'; value: number | null; reasons: string[]; note: string; change?: ChangeSpec
  /** #1509: the batch of a change to a total this line's change is part of. */
  batch?: string
  /** #1511: what the Store Manager decided on the change this answer sent; none while it waits (or for a change that
   *  is final at once, a Store Manager's own). */
  decision?: Decision }

/** The Store Manager's decision on a sent change (#1511): approved as sent; approved with their own number (`value`,
 *  when the viewer may read it); or sent back with their note. `by`: who decided, by name, when known. */
export interface Decision { state: 'approved' | 'replaced' | 'sent_back'; by?: string; value?: number; note?: string }

/** #1511: a line's agreed number from the viewer's own answer: their change while it waits or once approved; the
 *  Store Manager's own number in its place (their change's, when that number cannot be read); Feather Forecast when
 *  it was sent back or there is none. Others' approved changes on the line are #1512. */
export function agreedNumber(fc: number, answer: Answer | undefined): number {
  if (answer?.status !== 'change_proposed' || answer.value == null) return fc
  const d = answer.decision
  if (d?.state === 'sent_back') return fc
  return d?.state === 'replaced' && d.value != null ? d.value : answer.value
}

/** A question asked on a line (TL-33): forecast_question; its answer is a Comment on it. */
export interface Question {
  id: string; line: string; text: string; askedAt: string
  /** Its answer: `by` in words (the answering role); on a real Run, who answered as the platform labels them (#1498). */
  answer: { text: string; by: string; byPerson?: RowPerson } | null
  /** The asker has seen the answer (opened the line, or jumped to it). */
  seen: boolean
}

export interface ReviewState { answers: Record<string, Answer>; questions: Question[]
  /** Answered on an earlier official Run of the month, but Feather Forecast has since moved by more than 10%: asked again. */
  moved?: Record<string, { from: number; to: number }> }

/** What a change does (forecast_change: change_scope, change_method, change_percent / set_value_before_tax,
 *  forecast_date): the whole month set to ₹ or moved by ± %, or some days moved by ± % or each set to ₹. Days
 *  entered together as one range share a `batch` (change_batch) and are approved as one item. */
export type ChangeSpec =
  | { scope: 'month'; method: 'set_value'; value: number }
  | { scope: 'month'; method: 'percent'; percent: number }
  | { scope: 'day'; method: 'percent'; percent: number; days: string[]; batch?: string }
  | { scope: 'day'; method: 'set_value'; value: number; days: string[]; batch?: string }

/** One answer's change: `value` is the month's total after it (what the row and the approver read). The spec says
 *  how it was entered; a ₹ month change made before the modes existed has none. */
export interface Proposal { value: number; reasons: string[]; note: string; change?: ChangeSpec }

/** A change a Team Leader (or anyone below) sent up, as the one who decides it sees it (the Approvals tab). */
export interface ProposalItem {
  id: string
  /** The line's rowId. */
  line: string
  /** Who sent it, by name; on a real Run also their Person id and the platform's label for them (#1498), which the
   *  made-up chain has not. */
  by: string; byId?: string; byPerson?: RowPerson; role: string; section: string
  /** YYYY-MM-DD */
  sentOn: string
  forecast: number; proposed: number
  reasons: string[]; note: string
  change: ChangeSpec
  state: 'waiting' | 'approved' | 'sent_back'
  /** The number approved: the proposal's, or the approver's own (Edit the number). */
  final?: number
  /** Why it was sent back. */
  backReason?: string
}
export interface ProposalActions {
  approve(p: ProposalItem, value?: number): void
  sendBack(p: ProposalItem, reason: string): void
  /** Takes a decision back: the proposal waits again. */
  undo(p: ProposalItem): void
}
export interface ReviewActions {
  accept(line: Line): Promise<void>
  propose(line: Line, proposal: Proposal): Promise<void>
  /** #1500 C12: takes the viewer's own change on a line back, to Feather Forecast. */
  withdraw?(line: Line): Promise<void>
  /** #1509: a change to a total, spread to its lines as one batch; and the batch withdrawn as one. Both throw when
   *  refused, so the form can say why. */
  proposeTotal?(change: TotalChange): Promise<void>
  withdrawBatch?(batch: string): Promise<void>
  ask(line: Line, text: string): Promise<void>
  /** The asker opened a line: its answered questions are seen. */
  seen(line: string): Promise<void>
}

/** Who the screen is for and what it covers (TL-4). */
export interface Header { store: string; section: string; person: string; role: string; cutOff: string; month: { name: string; label: string; days: number; year: number }
  /** The day the price bands' stock was counted (YYYY-MM-DD); none when the Run has no bands. */
  stockAsOf?: string | null }


/** "just now", "5 min ago", "2 h ago", else the date (DD-Mon-YYYY). */
export function when(iso: string, now = Date.now()): string {
  const ms = now - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h ago`
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en-GB', { month: 'short' })}-${d.getFullYear()}`
}

/** The month's total after a change, on an even day shape (the screens carry the month, not each day's Feather
 *  Forecast): a month set to ₹ is that ₹; ± % moves the month; a day change moves or sets only its days. */
export function monthAfter(fc: number, monthDays: number, c: ChangeSpec): number {
  if (c.scope === 'month') return Math.round(c.method === 'set_value' ? c.value : fc * (1 + c.percent / 100))
  const perDay = fc / monthDays, n = c.days.length
  return Math.round(fc - perDay * n + (c.method === 'set_value' ? c.value * n : perDay * n * (1 + c.percent / 100)))
}

/** The change in words: "Month set to ₹7.50 L", "Month −10%", "3 days (24-Dec-2026 to 26-Dec-2026) +20%". */
export function changeWords(c: ChangeSpec, money: (v: number) => string, date: (iso: string) => string): string {
  const amount = c.method === 'percent' ? `${c.percent > 0 ? '+' : c.percent < 0 ? '−' : ''}${Math.abs(c.percent)}%` : `set to ${money(c.value)}`
  if (c.scope === 'month') return `Month ${amount}`
  const days = c.days.length === 1 ? date(c.days[0]) : `${c.days.length} days (${date(c.days[0])} to ${date(c.days[c.days.length - 1])})`
  return `${days} ${c.method === 'percent' ? amount : `each ${amount}`}`
}

/** What the change form shows when a saved change is reopened (#1495): its kind, the number in the field's own unit
 *  (lakh for a ₹ month, % or ₹ otherwise), the first and last day of a days change, the reasons and the explanation. */
export interface FormValues {
  mode: 'month_value' | 'month_percent' | 'days'; value: string; from: string; to: string
  dayBy: 'percent' | 'set_value'; reasons: string[]; note: string
}

export function formFrom(a: Answer): FormValues {
  // a change sent with no comment has no explanation on the server (null), whatever loaded it
  const base = { from: '', to: '', dayBy: 'percent' as const, reasons: a.reasons, note: a.note ?? '' }
  const c = a.change
  if (!c) return { ...base, mode: 'month_value', value: a.value == null ? '' : (a.value / 1e5).toFixed(2) }
  if (c.scope === 'month') return c.method === 'set_value'
    ? { ...base, mode: 'month_value', value: (c.value / 1e5).toFixed(2) }
    : { ...base, mode: 'month_percent', value: String(c.percent) }
  return { ...base, mode: 'days', from: c.days[0], to: c.days[c.days.length - 1], dayBy: c.method,
    value: String(c.method === 'percent' ? c.percent : c.value) }
}

/** What the number box holds (#1500 C9): an amount (in lakh for the month, in rupees for each day), or a change in %.
 *  A leading + or − (either minus sign), or a trailing %, makes it a %; a bare "10%" is +10%. Null when it is no number. */
export type Typed = { kind: 'amount'; value: number } | { kind: 'percent'; percent: number }
export function typedNumber(text: string): Typed | null {
  const s = text.trim().replace(/[−–]/g, '-').replace(/[₹,\s]/g, '').replace(/l$/i, '')
  if (!s) return null
  const isPercent = /%$/.test(s) || /^[+-]/.test(s)
  const n = Number(s.replace(/%$/, ''))
  if (!Number.isFinite(n) || s.replace(/%$/, '') === '' || /^[+-]$/.test(s)) return null
  return isPercent ? { kind: 'percent', percent: n } : { kind: 'amount', value: n }
}

/** The days from one date to another, both included (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10))
  return out
}
