// Admin: the reasons (#1500 B6 and the 02-Dec design update). The official list, each reason a link to its edit page
// (label, driver, direction, used in, description, order; Save or Retire), and the reasons people wrote in a comment:
// how often each was given, by how many people and since when. One given 10 times by 3 or more people is Ready to
// promote. A System Manager promotes one (driver, direction and description, and it is official), merges it into
// another (it points to the one kept and is retired; the saved links are never rewritten, 02-Dec), or retires it.
import { useEffect, useState } from 'react'
import {
  Button, Notice, PageHeader, RecordLink, Select, StatusPill, TABLE_CLASSES, TextInput, cellClasses, fmtColumn, headCellClasses, labelClasses,
  type ColumnKind,
} from '@featherbase/shop-floor'
import { listWhere, retireRow, saveRow } from '../api'
import { loadMe } from '../shared/useMe'
import { REASON_FIELDS, REASON_TABLE, readyToPromote, reasonUses, reasonsFrom, refreshReasons, type Reason, type ReasonRow, type ReasonUse } from '../shared/reasons'

export const DRIVERS = ['Stock', 'Price', 'Occasion', 'Store', 'One-off order', 'Forecast', 'Data']
const DIRECTION_WORDS: Record<string, string> = { more: '▲ More', fewer: '▼ Fewer', both: '▲▼ Both' }
const USED_IN_WORDS: Record<string, string> = { both: 'Both', explaining_a_day: 'Explaining a day' }

interface Row extends Reason { updatedAt: string }
const plural = (n: number, one: string, many = `${one}s`) => `${fmtColumn('count', n)} ${n === 1 ? one : many}`

export function ReasonsPage() {
  const [admin, setAdmin] = useState<boolean | null>(null)
  useEffect(() => { void loadMe().then(me => setAdmin(!!me?.admin), () => setAdmin(false)) }, [])
  const [rows, setRows] = useState<Row[] | null>(null)
  const [uses, setUses] = useState<Map<string, ReasonUse>>(new Map())
  const [problem, setProblem] = useState<string | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    let gone = false
    listWhere<ReasonRow & { updated_at: string }>(REASON_TABLE, REASON_FIELDS, [], 'sort_order asc').then(async raw => {
      const at = new Map(raw.map(r => [r.row_id, r.updated_at]))
      const list = reasonsFrom(raw).map(r => ({ ...r, updatedAt: at.get(r.code) ?? '' }))
      const u = await reasonUses(list)
      if (!gone) { setRows(list); setUses(u) }
    }, e => { if (!gone) setProblem(`The reasons could not be read: ${(e as Error).message}`) })
    return () => { gone = true }
  }, [n])
  const done = () => { void refreshReasons(); setN(x => x + 1) }
  const act = async (work: () => Promise<unknown>) => {
    setProblem(null)
    try { await work(); done() } catch (e) { setProblem(`Not saved: ${(e as Error).message}`) }
  }

  if (admin === false) return <Notice tone="info">Only a System Manager looks after the reasons.</Notice>
  if (problem && !rows) return <Notice tone="negative">{problem}</Notice>
  if (!rows) return <p className="fr-dim">Reading the reasons…</p>
  const official = rows.filter(r => r.status === 'official')
  const proposed = rows.filter(r => r.status === 'proposed' && !r.mergedInto)
    .sort((a, b) => (uses.get(b.code)?.uses ?? 0) - (uses.get(a.code)?.uses ?? 0) || a.label.localeCompare(b.label))
  const columns: [string, ColumnKind][] = [['Driver', 'text'], ['Reason', 'text'], ['Direction', 'text'], ['Used in', 'text'], ['Uses', 'count']]
  return (
    <div className="fr-reasons" data-testid="reasons-page">
      <PageHeader title="Reasons" count={plural(official.length, 'official reason')} />
      {problem && <Notice tone="negative">{problem}</Notice>}

      <h2 className="fr-h2">Official reasons</h2>
      <table className={TABLE_CLASSES} data-testid="official-reasons">
        <thead><tr>{columns.map(([h, kind], i) => <th key={h} className={headCellClasses({ kind, first: i === 0, last: i === columns.length - 1 })}>{h}</th>)}</tr></thead>
        <tbody>{official.map(r => (
          <tr key={r.code} className="group" data-testid={`official-${r.code}`}>
            <td className={cellClasses({ first: true })}>{r.driver ?? '—'}</td>
            <td className={cellClasses()}><RecordLink table={REASON_TABLE} rowId={r.code} name={r.label} canOpen />
              {r.description && <span className="block text-[12.5px] text-ink-muted">{r.description}</span>}</td>
            <td className={cellClasses()}>{r.direction ? DIRECTION_WORDS[r.direction] : '—'}</td>
            <td className={cellClasses()}>{USED_IN_WORDS[r.usedIn]}</td>
            <td className={cellClasses({ kind: 'count', last: true })}>{fmtColumn('count', uses.get(r.code)?.uses ?? 0)}</td>
          </tr>))}</tbody>
      </table>

      <h2 className="fr-h2">Proposed reasons</h2>
      <p className="fr-dim">What people wrote when no reason fitted. One given 10 times by 3 or more people is ready to promote.</p>
      {!proposed.length && <p className="fr-dim" data-testid="no-proposed">Nobody has written one yet.</p>}
      <ul className="fr-proposed">{proposed.map(r => (
        <Proposed key={r.code} r={r} use={uses.get(r.code)} others={rows.filter(x => x.code !== r.code && !x.retired && !x.mergedInto)}
          nextOrder={Math.max(0, ...official.map(o => o.order ?? 0)) + 1} act={act} />))}</ul>
    </div>
  )
}

function Proposed({ r, use, others, nextOrder, act }: {
  r: Row; use?: ReasonUse; others: Row[]; nextOrder: number; act: (work: () => Promise<unknown>) => Promise<void>
}) {
  const [open, setOpen] = useState<'promote' | 'merge' | null>(null)
  const [driver, setDriver] = useState(''), [direction, setDirection] = useState(''), [description, setDescription] = useState('')
  const [into, setInto] = useState('')
  const ready = readyToPromote(use)
  return (
    <li className="fr-proposed-item" data-testid={`proposed-${r.code}`}>
      <div className="fr-proposed-head">
        <RecordLink table={REASON_TABLE} rowId={r.code} name={r.label} canOpen />
        {ready && <StatusPill tone="positive" className="fr-pill">Ready to promote</StatusPill>}
        <span className="fr-dim">{use ? `${plural(use.uses, 'use')} · ${plural(use.people, 'person', 'people')}${use.firstUse ? ` · first ${fmtColumn('date', use.firstUse)}` : ''}` : 'Not used yet'}</span>
        <span className="flex-1" />
        <Button onClick={() => setOpen(open === 'promote' ? null : 'promote')}>Promote…</Button>
        <Button onClick={() => setOpen(open === 'merge' ? null : 'merge')}>Merge into…</Button>
        <Button variant="quiet" onClick={() => void act(() => retireRow(REASON_TABLE, r.code, 'Retired from the proposed reasons'))}>Retire</Button>
      </div>
      {open === 'promote' && (
        <div className="fr-proposed-form" data-testid="promote-form">
          <label className={labelClasses()}>Driver<Select value={driver} onChange={e => setDriver(e.target.value)}>
            <option value="">Pick one</option>{DRIVERS.map(d => <option key={d}>{d}</option>)}</Select></label>
          <label className={labelClasses()}>Direction<Select value={direction} onChange={e => setDirection(e.target.value)}>
            <option value="">Pick one</option><option value="more">More sales</option><option value="fewer">Fewer sales</option><option value="both">Both</option></Select></label>
          <label className={labelClasses()}>Description (shown under the reason)<TextInput value={description} onChange={e => setDescription(e.target.value)} /></label>
          <div className="fr-buttons">
            <Button variant="primary" disabled={!driver || !direction} onClick={() => void act(() => saveRow(REASON_TABLE,
              { row_id: r.code, updated_at: r.updatedAt, driver, direction, description: description.trim() || null, status: 'official', used_in: 'both', sort_order: nextOrder }))}>Make it official</Button>
            <Button variant="quiet" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </div>)}
      {open === 'merge' && (
        <div className="fr-proposed-form" data-testid="merge-form">
          <label className={labelClasses()}>Keep this reason instead<Select value={into} onChange={e => setInto(e.target.value)}>
            <option value="">Pick one</option>{others.map(o => <option key={o.code} value={o.code}>{o.label}{o.status === 'proposed' ? ' (proposed)' : ''}</option>)}</Select></label>
          <p className="fr-dim">Its uses count as the reason kept, and it is retired. The changes that gave it keep it, and read as the reason kept.</p>
          <div className="fr-buttons">
            <Button variant="primary" disabled={!into} onClick={() => void act(async () => {
              await saveRow(REASON_TABLE, { row_id: r.code, updated_at: r.updatedAt, merged_into: into })
              await retireRow(REASON_TABLE, r.code, `Merged into ${others.find(o => o.code === into)?.label ?? into}`)
            })}>Merge</Button>
            <Button variant="quiet" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </div>)}
    </li>
  )
}
