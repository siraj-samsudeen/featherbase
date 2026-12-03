import type { Ticket } from './api'
import { configuredTypes, person, stateLabel } from './ticket-words'

export const isDone = (ticket: Ticket) =>
  configuredTypes[ticket.kind]
    ? configuredTypes[ticket.kind].done.includes(ticket.ticket_state)
    : ['Resolved', 'Cancelled'].includes(ticket.ticket_state)
// A state's words decide its Shop Floor tone; the colour only repeats them.
type Tone = 'negative' | 'caution' | 'positive' | 'opportunity' | 'missing' | 'neutral'
export const tone = (ticket: Ticket): Tone => {
  const words = ticket.ticket_state.toLowerCase()
  if (/reject|declin|cancel|fail/.test(words)) return 'negative'
  if (isDone(ticket)) return 'positive'
  if (/fixed|verify\b/.test(words)) return 'opportunity'
  if (/^new$|^open$/.test(words)) return 'missing'
  if (/need|await|wait|review|question|hold|blocked/.test(words)) return 'caution'
  return 'neutral'
}
// #1492: a ticket's state reads in the status colours people know from ticketing tools: new blue,
// in progress amber, waiting violet, blocked or refused red, done green, closed or cancelled grey.
type Status = 'new' | 'active' | 'waiting' | 'blocked' | 'done' | 'closed' | 'other'
export const status = (ticket: Ticket): Status => {
  const words = ticket.ticket_state.toLowerCase()
  if (/cancel|closed|archiv|won.?t fix/.test(words)) return 'closed'
  if (/reject|declin|fail|block|overdue|escalat/.test(words)) return 'blocked'
  if (isDone(ticket)) return 'done'
  if (/^new$|^open$|^raised$/.test(words)) return 'new'
  if (/need|await|wait|review|question|hold|pending|approved/.test(words)) return 'waiting'
  if (/progress|active|doing|start|working/.test(words)) return 'active'
  return 'other'
}
export function StatePill({ ticket }: { ticket: Ticket }) {
  return (
    <span className={`pill status-${status(ticket)}`}>
      {stateLabel(ticket.ticket_state)}
    </span>
  )
}
export const assignee = (ticket: Ticket) =>
  ticket.assigned_to ? person(ticket.assigned_to) : 'Unassigned'
