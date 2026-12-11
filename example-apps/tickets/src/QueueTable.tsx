// #1569: the queue as a table: one ticket per row, a heading sorts by its column, and support ticks
// rows to change several tickets in one step.
import { useState } from 'react'
import { RecordLink } from '@featherbase/shop-floor'
import type { Session, Ticket } from './api'
import { TicketLink } from './sub-tickets'
import { useOpenablePeople } from './record-link'
import { StatePill, isDone } from './ticket-state'
import { ago, kindLabel, person, short, time } from './ticket-words'
import { overdue, resolveTarget, waiting } from './targets'

const RANK: Record<string, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 }
const at = (value: unknown) => (typeof value === 'string' && value ? Date.parse(value) : NaN)
const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
/** Blank times last, whichever way the column runs the caller reverses. */
const times = (a: number, b: number) => (Number.isNaN(a) ? 1 : Number.isNaN(b) ? -1 : a - b)
export const COLUMNS: [string, string, (a: Ticket, b: Ticket) => number][] = [
  ['id', 'ID', (a, b) => text(a.row_id, b.row_id)],
  ['subject', 'Subject', (a, b) => text(a.title, b.title)],
  ['type', 'Type', (a, b) => text(kindLabel(a.kind), kindLabel(b.kind))],
  ['status', 'Status', (a, b) => text(a.ticket_state, b.ticket_state)],
  ['priority', 'Priority', (a, b) => (RANK[a.priority ?? 'Normal'] ?? 2) - (RANK[b.priority ?? 'Normal'] ?? 2)],
  ['requester', 'Requester', (a, b) => text(person(a.owner), person(b.owner))],
  ['assignee', 'Assignee', (a, b) => text(a.assigned_to ? person(a.assigned_to) : '￿', b.assigned_to ? person(b.assigned_to) : '￿')],
  ['raised', 'Raised', (a, b) => times(at(a.created_at), at(b.created_at))],
  ['updated', 'Updated', (a, b) => times(at(a.updated_at), at(b.updated_at))],
  ['due', 'Due', (a, b) => times(at(a.resolve_by), at(b.resolve_by))],
]
export type TableSort = { column: string; down: boolean } | null
/** The tickets in the order the table's sort asks for; unsorted, the order they came in. */
export function sorted(tickets: Ticket[], sort: TableSort): Ticket[] {
  const compare = sort && COLUMNS.find(([key]) => key === sort.column)?.[2]
  if (!sort || !compare) return tickets
  return [...tickets].sort((a, b) => (sort.down ? compare(b, a) : compare(a, b)))
}

export type BulkChange = { assigned_to: string | null } | { priority: string }

export function QueueTable({ tickets, session, sort, setSort, open, bulk, busy }: {
  tickets: Ticket[]; session: Session; sort: TableSort; setSort: (sort: TableSort) => void
  open: (id: string) => void; bulk: (ids: string[], change: BulkChange) => Promise<void>; busy: boolean
}) {
  const support = session.capabilities.support
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // Only what the list still shows stays ticked.
  const chosen = tickets.filter((ticket) => ticked.has(ticket.row_id)).map((ticket) => ticket.row_id)
  const openPeople = useOpenablePeople(tickets.flatMap((ticket) => [ticket.owner, ticket.assigned_to]))
  const tick = (id: string, on: boolean) => setTicked((now) => { const next = new Set(now); if (on) next.add(id); else next.delete(id); return next })
  // The ticks stay after a change, so the same tickets can take a second one.
  const change = (value: BulkChange) => bulk(chosen, value)
  const people = session.people ?? []
  return (
    <div className="queue-table-wrap">
      {support && chosen.length > 0 && (
        <div className="bulk-bar" role="group" aria-label="Change the ticked tickets">
          <strong>{chosen.length} selected</strong>
          <select aria-label="Assign the ticked tickets to" value="" disabled={busy}
            onChange={(e) => { if (e.target.value) void change({ assigned_to: e.target.value === 'none' ? null : e.target.value }) }}>
            <option value="">Assign To…</option>
            <option value="none">Nobody</option>
            {people.map((p) => <option key={p.row_id} value={p.row_id}>{p.full_name}</option>)}
          </select>
          <select aria-label="Set the priority of the ticked tickets" value="" disabled={busy}
            onChange={(e) => { if (e.target.value) void change({ priority: e.target.value }) }}>
            <option value="">Set Priority…</option>
            {(session.priorities ?? Object.keys(RANK)).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <button type="button" className="link-button" onClick={() => setTicked(new Set())}>Clear</button>
        </div>
      )}
      <table className="queue-table" aria-label="Tickets">
        <thead>
          <tr>
            {support && (
              <th scope="col" className="tick">
                <input type="checkbox" aria-label="Tick every ticket" checked={tickets.length > 0 && chosen.length === tickets.length}
                  onChange={(e) => setTicked(e.target.checked ? new Set(tickets.map((ticket) => ticket.row_id)) : new Set())} />
              </th>
            )}
            {COLUMNS.map(([key, label]) => {
              const mine = sort?.column === key
              return (
                <th key={key} scope="col" aria-sort={mine ? (sort.down ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" className="sort-heading" onClick={() => setSort(mine && !sort.down ? { column: key, down: true } : mine ? null : { column: key, down: false })}>
                    {label}<span aria-hidden="true" className="sort-mark">{mine ? (sort.down ? ' ↓' : ' ↑') : ''}</span>
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {tickets.map((ticket) => {
            const due = resolveTarget(ticket), late = overdue(ticket), wait = waiting(ticket)
            return (
              <tr key={ticket.row_id} className={`${isDone(ticket) ? 'done' : ''}${ticked.has(ticket.row_id) ? ' ticked' : ''}`}>
                {support && (
                  <td className="tick">
                    <input type="checkbox" aria-label={`Tick ${short(ticket.row_id)}`} checked={ticked.has(ticket.row_id)} onChange={(e) => tick(ticket.row_id, e.target.checked)} />
                  </td>
                )}
                <td className="cell-id">{short(ticket.row_id)}</td>
                <td className="cell-subject">
                  <TicketLink ticket={ticket} open={open} label={ticket.title} />
                  {ticket.sub_tickets && <span className="fine"> · {ticket.sub_tickets.open} of {ticket.sub_tickets.count} sub-tickets open</span>}
                  {wait && <div><span className="flag flag-waiting">{wait}</span></div>}
                </td>
                <td className="cell-type">{kindLabel(ticket.kind)}</td>
                <td><StatePill ticket={ticket} /></td>
                <td><span className={`priority-${(ticket.priority ?? 'Normal').toLowerCase()}`}>{ticket.priority ?? 'Normal'}</span></td>
                <td><RecordLink table="Person" rowId={ticket.owner} name={person(ticket.owner)} canOpen={openPeople.has(ticket.owner)} /></td>
                <td>{ticket.assigned_to
                  ? <RecordLink table="Person" rowId={ticket.assigned_to} name={person(ticket.assigned_to)} canOpen={openPeople.has(ticket.assigned_to)} />
                  : <span className="unassigned">Unassigned</span>}</td>
                <td title={ticket.created_at ? time(ticket.created_at) : undefined}>{ticket.created_at ? ago(ticket.created_at) : '—'}</td>
                <td title={time(ticket.updated_at)}>{ago(ticket.updated_at)}</td>
                <td className={`target-${late && due.tone !== 'late' ? 'late' : due.tone}`}>{due.tone === 'paused' ? 'Paused' : late && due.tone !== 'late' ? 'First reply overdue' : due.words}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
