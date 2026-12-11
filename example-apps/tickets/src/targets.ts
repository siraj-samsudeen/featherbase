// #1553: how a ticket stands against its two targets, in words. The server sets the times; the page
// only reads them against the clock.
import type { Ticket } from './api'
import { isDone } from './ticket-state'

/** A length of time in its two largest units: 45m, 3h 20m, 2d 4h. */
export function span(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), rest = minutes % 60
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`
  if (hours) return rest ? `${hours}h ${rest}m` : `${hours}h`
  return `${rest}m`
}
const when = (value: unknown) => (typeof value === 'string' && value ? Date.parse(value) : NaN)
export type TargetTone = 'met' | 'due' | 'late' | 'paused' | 'none'
export interface Target { words: string; tone: TargetTone }
const NONE: Target = { words: '—', tone: 'none' }
const due = (by: number, now: number): Target =>
  by < now ? { words: `Overdue by ${span(now - by)}`, tone: 'late' } : { words: `Due in ${span(by - now)}`, tone: 'due' }

/** The first reply: met (or met late) once support has answered; until then, due or overdue. */
export function replyTarget(ticket: Ticket, now = Date.now()): Target {
  const by = when(ticket.reply_by), replied = when(ticket.first_reply_at)
  if (Number.isNaN(by)) return NONE
  if (!Number.isNaN(replied)) return replied <= by ? { words: 'Met', tone: 'met' } : { words: `Late by ${span(replied - by)}`, tone: 'late' }
  return isDone(ticket) ? NONE : due(by, now)
}
/** The resolution: met or missed once done; paused while the ticket waits on its requester; otherwise due or overdue. */
export function resolveTarget(ticket: Ticket, now = Date.now()): Target {
  const by = when(ticket.resolve_by)
  if (Number.isNaN(by)) return NONE
  if (isDone(ticket)) {
    const closed = when(ticket.state_changed_at)
    return Number.isNaN(closed) ? NONE : closed <= by ? { words: 'Met', tone: 'met' } : { words: `Missed by ${span(closed - by)}`, tone: 'late' }
  }
  if (ticket.waiting_on === 'Requester') return { words: 'Paused while waiting on the requester', tone: 'paused' }
  return due(by, now)
}
/** An open ticket past either target. */
export const overdue = (ticket: Ticket, now = Date.now()) =>
  !isDone(ticket) && (replyTarget(ticket, now).tone === 'late' && !ticket.first_reply_at || resolveTarget(ticket, now).tone === 'late')
/** Who a ticket waits on and for how long, or nothing. */
export function waiting(ticket: Ticket, now = Date.now()): string {
  if (!ticket.waiting_on || isDone(ticket)) return ''
  const since = when(ticket.waiting_since)
  const on = ticket.waiting_on === 'Requester' ? 'the requester' : 'a third party'
  return Number.isNaN(since) ? `Waiting on ${on}` : `Waiting on ${on} · ${span(now - since)}`
}
