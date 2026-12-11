// The Changes page (#1467, the owner's rules of 29-Nov-2026): every change on the month's lines, final or waiting,
// with who made it, when, the line, from what to what, and why. The people whose changes are final see each other's
// here and ask about them. A question is a forecast_question about the change; the person who made the change sees
// it at the top of this page and answers it there. "Ask a question" is drawn only where the rule says the viewer may
// ask about that line (shared/can.ts). The page knows only these shapes; who keeps them is the caller's.
import { Fragment, useState, type ReactNode } from 'react'
import type { RowPerson } from '../api'
import { ActingBy, Button, Notice, PageHeader, RecordLink, RowPersonLabel, Segmented, StatusPill, TABLE_CLASSES, cellClasses, cx, deltaClasses, fmtColumn, headCellClasses, inputClasses, type ColumnKind } from '@featherbase/shop-floor'
import { can, type Person } from '../shared/can'
import { day, inr } from '../shared/model'
import { when } from '../shared/review'
import { useReasons } from '../shared/reasons'
import { PersonLink, ReasonChips, StoreLink } from '../shared/records'
import { LINE_TABLE } from '../shared/ReviewTree'
import { FILTERS, STANDING_WORDS, entriesOf, filtered, type Entry, type FeedChange, type FeedQuestion, type Filter, type Standing } from './feed'
import '../shared/forecasting.css'
import './changes.css'
import { Writes } from '@featherbase/shop-floor'

const TONE: Record<Standing, 'caution' | 'positive' | 'neutral'> = { waiting: 'caution', final: 'positive', approved: 'positive', replaced: 'neutral', sent_back: 'neutral' }
/** "26-Nov-2026, 11:20" in India. */
const stamp = (iso: string) => (iso.length > 10 ? `${day(iso.slice(0, 10))}, ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))}` : iso ? day(iso) : '—')
/** A person named on a change: the platform's label (with the Act as mark) on a real Run, else their name. */
type Named = (name: string, labelled?: RowPerson) => ReactNode
const standingWords = (c: FeedChange, named: Named): ReactNode => c.standing === 'approved' ? <>Approved by {named(c.decidedBy ?? '', c.decidedByPerson)}</>
  : c.standing === 'replaced' ? <>Replaced by {named(c.decidedBy ?? '', c.decidedByPerson)}'s number</>
    : c.standing === 'sent_back' ? <>Sent back by {named(c.decidedBy ?? '', c.decidedByPerson)}</> : STANDING_WORDS[c.standing]

/** A box to write a question or an answer in, with its two buttons. */
function Write({ label, placeholder, send, onSend, onCancel }: { label: string; placeholder: string; send: string; onSend: (text: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState('')
  return (
    <div className="fr-numrow cg-write">
      <input className={inputClasses('min-w-72 flex-1')} type="text" autoFocus aria-label={label} placeholder={placeholder} value={draft} onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && draft.trim()) onSend(draft.trim()); if (e.key === 'Escape') onCancel() }} />
      <Button variant="primary" onClick={() => { if (draft.trim()) onSend(draft.trim()) }}>{send}</Button>
      <Button onClick={onCancel}>Cancel</Button>
    </div>
  )
}

export function Changes({ month, who, changes, questions, actor, me, people = {}, hrefFor, onAsk, onAnswer, problem = null }: {
  /** The Run's month, as people read it ("December 2026"). */
  month: string
  /** Who the page is for, in words ("Selvi · Store Manager · LKS"). */
  who: string
  changes: FeedChange[]; questions: FeedQuestion[]
  /** Whose buttons are drawn (the rule's person), and who the viewer is: their Person id on a real Run (#1498), their
   *  name on the made-up chain, which has no ids. */
  actor: Person | null; me: string
  /** The made-up chain's people → their Employee rows, for their links (a real Run's people carry the platform's label). */
  people?: Record<string, string>
  /** Where a change's line opens, for the viewer; none when they have no page that shows it. */
  hrefFor: (c: FeedChange) => string | undefined
  onAsk: (c: FeedChange, text: string) => void
  onAnswer: (q: FeedQuestion, text: string) => void
  /** Why the last save, or a read, failed. */
  problem?: string | null
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [asking, setAsking] = useState<string | null>(null)
  const [answering, setAnswering] = useState<string | null>(null)
  // #1509: the changes to a total opened to their lines
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const reasons = useReasons()
  const byId = new Map(changes.map(c => [c.id, c]))
  const shown = filtered(changes, filter)
  // questions put to the viewer about their own changes, still open: the first thing they see
  // the viewer, by Person id where the row names one, else (the made-up chain) by name
  const isMe = (name: string, id?: string) => (id ? id === me : name === me)
  const forMe = questions.filter(q => isMe(q.askedOf, q.askedOfId) && !q.answer && byId.has(q.change))
  const person: Named = (name, labelled) => (labelled ? <RowPersonLabel person={labelled} /> : <PersonLink id={people[name]} name={name} />)
  // "You", and while a tester acts as you, who really did it (#1496: no place names only the person acted as)
  const you = (labelled?: RowPerson) => <>You{labelled?.acting && <ActingBy tester={labelled.acting.tester} person={labelled.name} />}</>
  const line = (c: FeedChange) => <RecordLink table={LINE_TABLE} rowId={c.lineRowId ?? c.id} name={c.subcategory} href={hrefFor(c)} canOpen={!!c.lineRowId && !!hrefFor(c)} />
  const head = (text: string, i: number, n: number, kind: ColumnKind) => <th key={text} className={headCellClasses({ kind, first: i === 0, last: i === n - 1 })}>{text}</th>
  // #1500, #1501: Feather Forecast, Final and Change as their own columns, aligned by what they hold; no %
  const HEADINGS: [string, ColumnKind][] = [['Subcategory', 'text'], ['Changed by', 'person'], ['Feather Forecast', 'money'], ['Final', 'money'], ['Change', 'delta'], ['Why', 'text'], ['Where it stands', 'status']]
  const thread = (q: FeedQuestion) => (
    <div key={q.id} className="fr-thread cg-thread" data-testid="change-question">
      <div className="fr-msg"><div className="fr-who"><span className="fr-avatar">{q.askedBy.slice(0, 1)}</span>{isMe(q.askedBy, q.askedById) ? you(q.askedByPerson) : person(q.askedBy, q.askedByPerson)} asked {isMe(q.askedOf, q.askedOfId) ? 'you' : person(q.askedOf, q.askedOfPerson)} · {when(q.askedAt)}</div>{q.text}</div>
      {q.answer
        ? <div className="fr-msg fr-reply"><div className="fr-who"><span className="fr-avatar" style={{ background: 'var(--color-ink-muted)' }}>{q.answer.by.slice(0, 1)}</span>{isMe(q.answer.by, q.answer.byId) ? you(q.answer.byPerson) : person(q.answer.by, q.answer.byPerson)} · answered</div>{q.answer.text}</div>
        : isMe(q.askedOf, q.askedOfId)
          ? answering === q.id
            ? <Writes><Write label={`Your answer to ${q.askedBy}`} placeholder="Your answer" send="Send answer" onSend={t => { onAnswer(q, t); setAnswering(null) }} onCancel={() => setAnswering(null)} /></Writes>
            : <Writes><div><Button variant="primary" onClick={() => setAnswering(q.id)}>Answer</Button></div></Writes>
          : <div className="fr-waiting">Waiting for {person(q.askedOf, q.askedOfPerson)} to answer.</div>}
    </div>)

  /** One change's row, and its questions under it; a line of a batch sits indented under the batch (#1509). */
  const changeRow = (c: FeedChange, inBatch = false) => {
            const cell = (first = false, last = false, className = '') => cellClasses({ first, last, className })
            // a question put to the viewer and still open is at the top of the page, not here again
            const mine = isMe(c.by, c.byId), about = questions.filter(q => q.change === c.id && !forMe.includes(q))
            // one rule for the button, the server's own; nobody asks themselves
            const mayAsk = !mine && can(actor, 'ask', c.line)
            return (
              <Fragment key={c.id}>
                <tr data-key={c.id} data-standing={c.standing} className={inBatch ? 'cg-batchline' : undefined}>
                  <td className={cell(true)}><span className="cg-name">{line(c)}</span><span className="fr-dim cg-sub"><StoreLink code={c.store} name={c.storeName ? `${c.store} ${c.storeName}` : c.store} />{c.section ? ` · ${c.section}` : ''}</span></td>
                  <td className={cell()}><span className="cg-name">{mine ? you(c.byPerson) : person(c.by, c.byPerson)}</span><span className="fr-dim cg-sub">{c.role}</span><span className="fr-dim cg-sub cg-when">{stamp(c.at)}</span></td>
                  <td className={cellClasses({ kind: 'money', className: 'cg-num' })}>{inr(c.from)}</td>
                  <td className={cellClasses({ kind: 'money', className: 'cg-num font-semibold' })}>{inr(c.to)}</td>
                  <td className={cellClasses({ kind: 'delta', className: cx('cg-num', deltaClasses(c.to - c.from)) })} data-testid="change-delta">{fmtColumn('delta', c.to - c.from)}</td>
                  <td className={cell(false, false, 'cg-why')}>{c.reasons.length > 0 && <span className="cg-reasons"><ReasonChips codes={c.reasons} reasons={reasons} /></span>}{c.why?.trim() ? <span>“{c.why}”</span> : null}
                    {c.standing === 'sent_back' && c.note ? <span className="fr-dim cg-sub">Sent back: “{c.note}”</span> : null}</td>
                  <td className={cell(false, true, 'cg-act')}><StatusPill tone={TONE[c.standing]} className="fr-pill">{standingWords(c, person)}</StatusPill>
                    {mayAsk && asking !== c.id && <Writes><div><Button onClick={() => setAsking(c.id)}>Ask a question</Button></div></Writes>}</td>
                </tr>
                {(about.length > 0 || asking === c.id) && <tr className="cg-under"><td colSpan={HEADINGS.length} className="cg-undercell">
                  {about.map(thread)}
                  {asking === c.id && <Writes><Write label={`Your question to ${c.by} about ${c.subcategory}`} placeholder={`Ask ${c.by} about this change`} send="Send question"
                    onSend={t => { onAsk(c, t); setAsking(null) }} onCancel={() => setAsking(null)} /></Writes>}
                </td></tr>}
              </Fragment>)
  }
  /** #1509: a change to a total as one entry: the total, how many lines, the figures added up, the reasons and
   *  comment once; opened, its lines under it. */
  const batchRows = (e: Extract<Entry, { kind: 'batch' }>) => {
    const c = e.first, open = opened.has(e.batch), cell = (first = false, last = false, className = '') => cellClasses({ first, last, className })
    const flip = () => setOpened(s => { const n = new Set(s); if (n.has(e.batch)) n.delete(e.batch); else n.add(e.batch); return n })
    return (
      <Fragment key={e.batch}>
        <tr data-key={e.batch} data-batch data-standing={e.standing} className="cg-batch">
          <td className={cell(true)}><button type="button" className="fr-link cg-name" aria-expanded={open} onClick={flip}>{open ? '▾' : '▸'} Change to {e.words}</button>
            <span className="fr-dim cg-sub">{e.changes.length} {e.changes.length === 1 ? 'subcategory' : 'subcategories'} · one batch</span></td>
          <td className={cell()}><span className="cg-name">{isMe(c.by, c.byId) ? you(c.byPerson) : person(c.by, c.byPerson)}</span><span className="fr-dim cg-sub">{c.role}</span><span className="fr-dim cg-sub cg-when">{stamp(c.at)}</span></td>
          <td className={cellClasses({ kind: 'money', className: 'cg-num' })}>{inr(e.from)}</td>
          <td className={cellClasses({ kind: 'money', className: 'cg-num font-semibold' })}>{inr(e.to)}</td>
          <td className={cellClasses({ kind: 'delta', className: cx('cg-num', deltaClasses(e.to - e.from)) })} data-testid="change-delta">{fmtColumn('delta', e.to - e.from)}</td>
          <td className={cell(false, false, 'cg-why')}>{c.reasons.length > 0 && <span className="cg-reasons"><ReasonChips codes={c.reasons} reasons={reasons} /></span>}{c.why?.trim() ? <span>“{c.why}”</span> : null}</td>
          <td className={cell(false, true, 'cg-act')}><StatusPill tone={TONE[e.standing]} className="fr-pill">{standingWords(c, person)}</StatusPill></td>
        </tr>
        {open && e.changes.map(x => changeRow(x, true))}
      </Fragment>)
  }

  return (
    <div className="fr flex flex-col" data-testid="changes-page">
      <PageHeader title={`Changes · ${month}`} status={who} count={`${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`} />
      {problem && <Notice tone="caution" className="mb-3">{problem}</Notice>}
      {forMe.length > 0 && (
        <section className="cg-forme" data-testid="questions-for-you">
          <h2 className="fr-sec">Questions for you <span className="fr-dim">{forMe.length} about {forMe.length === 1 ? 'a change' : 'changes'} you made</span></h2>
          {forMe.map(q => { const c = byId.get(q.change)!; return (
            <div key={q.id} className="cg-forme-item">
              <div className="cg-forme-line">{line(c)} <span className="fr-dim">· <StoreLink code={c.store} name={c.store} /> · you changed {inr(c.from)} to {inr(c.to)}</span></div>
              {thread(q)}
            </div>) })}
        </section>)}
      <div className="cg-bar">
        <Segmented label="Which changes" value={filter} onChange={setFilter} options={FILTERS.map(f => ({ value: f.id, label: `${f.label} (${filtered(changes, f.id).length})` }))} />
        <span className="fr-dim">Newest first. A Store Manager's, a category head's and RB's change is final at once; anyone under a Store Manager sends theirs for approval.</span>
      </div>
      <div className="fr-scroll">
        <table className={cx(TABLE_CLASSES, 'cg-table')} data-testid="changes-table">
          <thead><tr>{HEADINGS.map(([t, kind], i) => head(t, i, HEADINGS.length, kind))}</tr></thead>
          <tbody>{entriesOf(shown).map(e => e.kind === 'one' ? changeRow(e.change) : batchRows(e))}</tbody>
        </table>
        {!shown.length && <p className="fr-dim cg-none">{changes.length ? 'No changes of this kind.' : 'Nobody has changed a line you can see this month.'}</p>}
      </div>
    </div>
  )
}
