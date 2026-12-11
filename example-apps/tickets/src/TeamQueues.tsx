// #1569: who holds what. One row per person with open tickets, and one for nobody, so a lead sees
// where the work sits, what is late and what has gone quiet.
import { RecordLink } from '@featherbase/shop-floor'
import type { Ticket } from './api'
import { useOpenablePeople } from './record-link'
import { isDone } from './ticket-state'
import { person } from './ticket-words'
import { overdue, span } from './targets'

export interface QueueRow { id: string; open: number; fresh: number; working: number; waiting: number; late: number; oldest: number; quiet: number }
const at = (value: unknown) => (typeof value === 'string' && value ? Date.parse(value) : NaN)

/** Each holder's open tickets, counted by status group; '' is nobody. The most loaded first, nobody last. */
export function queues(tickets: Ticket[], now = Date.now()): QueueRow[] {
  const rows = new Map<string, QueueRow>()
  for (const ticket of tickets) {
    if (isDone(ticket)) continue
    const id = ticket.assigned_to ?? ''
    const row = rows.get(id) ?? { id, open: 0, fresh: 0, working: 0, waiting: 0, late: 0, oldest: 0, quiet: 0 }
    row.open++
    if (ticket.group === 'Waiting') row.waiting++
    else if (ticket.group === 'New') row.fresh++
    else row.working++
    if (overdue(ticket, now)) row.late++
    const raised = at(ticket.created_at), touched = at(ticket.updated_at)
    if (!Number.isNaN(raised)) row.oldest = Math.max(row.oldest, now - raised)
    if (!Number.isNaN(touched)) row.quiet = Math.max(row.quiet, now - touched)
    rows.set(id, row)
  }
  return [...rows.values()].sort((a, b) => (a.id === '' ? 1 : b.id === '' ? -1 : b.open - a.open || person(a.id).localeCompare(person(b.id))))
}

export function TeamQueues({ tickets, openQueue }: { tickets: Ticket[]; openQueue: (who: string) => void }) {
  const rows = queues(tickets)
  const most = Math.max(1, ...rows.map((row) => row.open))
  const openPeople = useOpenablePeople(rows.map((row) => row.id))
  if (!rows.length) return <div className="empty"><h3>No open tickets</h3><p>Open tickets show here by who holds them.</p></div>
  return (
    <div className="queue-table-wrap">
      <table className="queue-table team-queues" aria-label="Team queues">
        <thead>
          <tr>
            <th scope="col">Person</th><th scope="col">Open</th><th scope="col">New</th><th scope="col">In Progress</th>
            <th scope="col">Waiting</th><th scope="col">Overdue</th><th scope="col">Oldest Open</th><th scope="col">Quiet For</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const name = row.id ? person(row.id) : 'Unassigned'
            return (
              <tr key={row.id || 'none'}>
                <th scope="row">{row.id
                  ? <RecordLink table="Person" rowId={row.id} name={name} canOpen={openPeople.has(row.id)} />
                  : <span className="unassigned">Unassigned</span>}</th>
                <td className="cell-load"><span>
                  <button type="button" className="link-button" aria-label={`Open tickets of ${name}: ${row.open}`} onClick={() => openQueue(row.id || 'none')}>{row.open}</button>
                  <span className="load-bar" aria-hidden="true"><span style={{ width: `${Math.round((row.open / most) * 100)}%` }} /></span>
                </span></td>
                <td>{row.fresh}</td>
                <td>{row.working}</td>
                <td>{row.waiting}</td>
                <td className={row.late ? 'target-late' : ''}>{row.late}</td>
                <td>{span(row.oldest)}</td>
                <td>{span(row.quiet)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
