// An answer on a subcategory (TL-30, TL-31; #1500 C7–C12, agreed 02-Dec-2026 from the redesign mockup): accept the
// forecast, or change it one question at a time. 1 · what is changing (the whole month, or some days: scope only);
// 2 · your number, one box taking an amount or a change in %, with quick picks that show their values; 3 · why more
// sales, or why fewer, with only the reasons for that way; 4 · a comment, required until a reason is given. Save,
// Withdraw (back to Feather Forecast, when there is a change to take back) and Cancel. Once answered, the answer
// shows with Change, which reopens the form filled in (#1495). Nothing is ever ticked for the person.
import { useEffect, useState } from 'react'
import { Button, ChipButton, Notice, Segmented, cx, inputClasses, labelClasses } from '@featherbase/shop-floor'
import { count, day, inr, type Line } from './model'
import { REASONS_FAILED, offeredFor, reasonUses, useReasonsState, type Reason, type SalesWay } from './reasons'
import { CommentBox, ReasonTiles, proposedReasonFrom } from './ReasonPicker'
import { ReasonList } from './records'
import { changeWords, daysBetween, formFrom, monthAfter, typedNumber, type Answer, type ChangeSpec, type Header, type Proposal } from './review'

/** The kinds of change a page offers: a month to a ₹ number; a month by %; some days. */
export type ChangeMode = 'month_value' | 'month_percent' | 'days'

/** The way a number goes from Feather Forecast: more sales, fewer, or none (it is Feather Forecast). */
export const wayOf = (after: number | null, fc: number): SalesWay | null =>
  after == null || Math.round(after) === Math.round(fc) ? null : after > fc ? 'more' : 'fewer'

export function ChangeForm({ l, answer, month, onAccept, onPropose, onWithdraw, modes = ['month_value'], canAccept = true, aop = false,
  title = 'Your answer', sendLabel = 'Send to Store Manager', doneWords = 'You proposed', doneTail = ' to your Store Manager' }: {
  l: Line; answer?: Answer; month: Header['month']; onAccept?: () => void; onPropose: (p: Proposal) => void | Promise<void>
  /** Takes the person's change on this line back to Feather Forecast (#1500 C12); offered only when they have one. */
  onWithdraw?: () => void
  /** The kinds of change offered: some days only when 'days' is among them; a % month only when 'month_percent' is. */
  modes?: ChangeMode[]
  /** A Team Leader accepts or changes; a manager only changes (their own number). */
  canAccept?: boolean
  /** AOP among the quick picks. */
  aop?: boolean
  title?: string; sendLabel?: string
  /** How a sent change reads: "You proposed ₹X (N pcs) to your Store Manager." */
  doneWords?: string; doneTail?: string
}) {
  const [redo, setRedo] = useState(false)
  const [changing, setChanging] = useState(false)
  const [scope, setScope] = useState<'month' | 'days'>('month')
  const [text, setText] = useState('')
  const [from, setFrom] = useState(''), [to, setTo] = useState('')
  const [ticked, setTicked] = useState<string[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // the reasons people may give: the database's list, the one Save is checked against
  const { reasons, failed: reasonsFailed } = useReasonsState()
  const [uses, setUses] = useState<ReadonlyMap<string, number>>(new Map())
  useEffect(() => {
    if (!changing || !reasons) return
    const proposed = reasons.filter(r => r.status === 'proposed' && !r.retired && !r.mergedInto).map(r => r.code)
    reasonUses(reasons, proposed).then(m => setUses(new Map([...m].map(([k, u]) => [k, u.uses]))), () => undefined)
  }, [changing, reasons])
  const unitPrice = l.fc / l.fq
  const first = `${month.year}-${String(new Date(`${month.name} 1, ${month.year}`).getMonth() + 1).padStart(2, '0')}-01`
  const last = `${first.slice(0, 8)}${String(month.days).padStart(2, '0')}`
  const hasChange = answer?.status === 'change_proposed'
  // the person's number now: their change, else Feather Forecast
  const now = hasChange && answer?.value != null ? answer.value : l.fc
  const isProposed = (code: string) => reasons?.find(r => r.code === code)?.status === 'proposed'
  // Change on a saved change opens the form with it filled in (#1495): its scope, its number, its days and reasons
  const fill = (a: Answer) => {
    const f = formFrom(a)
    setScope(f.mode === 'days' && modes.includes('days') ? 'days' : 'month')
    setText(f.mode === 'month_value' ? f.value : f.mode === 'month_percent' ? `${Number(f.value) > 0 ? '+' : ''}${f.value}%`
      : f.dayBy === 'percent' ? `${Number(f.value) > 0 ? '+' : ''}${f.value}%` : f.value)
    setFrom(f.mode === 'days' ? f.from : ''); setTo(f.mode === 'days' ? f.to : '')
    setTicked(f.reasons.filter(c => !isProposed(c))); setPicked(f.reasons.filter(isProposed)); setNote(f.note)
  }

  if (answer && !redo) {
    // #1511: what the Store Manager decided on the change sent; an approved change can still be changed (the owner,
    // 03-Dec-2026): the new one goes for approval again
    const d = answer.status === 'change_proposed' ? answer.decision : undefined
    const who = d?.by ?? 'Your Store Manager'
    const pcs = (v: number) => `${inr(v)} (${count(v / unitPrice)} pcs)`
    return <>
      <h4>{title}</h4>
      <Notice tone={answer.status === 'accepted' || d?.state === 'approved' || d?.state === 'replaced' ? 'positive' : d?.state === 'sent_back' ? 'caution' : 'info'}>
        {answer.status === 'accepted' ? `You accepted the forecast of ${inr(l.fc)}.` : `${doneWords} ${pcs(answer.value ?? 0)}${doneTail}.`}
        {answer.change && answer.change.scope === 'day' ? ` ${changeWords(answer.change, inr, day)}.` : ''}
        {answer.reasons.length ? <>{' '}<ReasonList codes={answer.reasons} reasons={reasons} />.</> : ''}{answer.note ? ` “${answer.note}”` : ''}{' '}
        {d && <b data-testid="decision">{d.state === 'approved' ? `${who} approved it.`
          : d.state === 'replaced' ? `${who} approved it with their own number${d.value != null ? `, ${pcs(d.value)}` : ''}.`
            : `${who} sent it back${d.note ? `: “${d.note}”` : ''}. Feather Forecast stands.`}</b>}{d ? ' ' : ''}
        <button type="button" className="fr-link" onClick={e => {
          e.stopPropagation(); setRedo(true)
          if (answer.status === 'change_proposed') { fill(answer); setChanging(true) } else setChanging(!canAccept)
        }}>{d?.state === 'sent_back' ? 'Propose again' : 'Change'}</button>
      </Notice>
    </>
  }

  // what is being entered, as a change; null until it is complete
  const typed = typedNumber(text)
  const days = scope === 'days' && from ? daysBetween(from, to && to >= from ? to : from) : []
  const batch = days.length > 1 ? { batch: `${l.rowId}:${from}:${to}` } : {}
  const entered: ChangeSpec | null = !typed ? null
    : scope === 'month'
      ? typed.kind === 'amount' ? { scope: 'month', method: 'set_value', value: Math.round(typed.value * 1e5) }
        // a page without a % month keeps the ₹ number the % comes to
        : modes.includes('month_percent') ? { scope: 'month', method: 'percent', percent: typed.percent }
          : { scope: 'month', method: 'set_value', value: Math.round(l.fc * (1 + typed.percent / 100)) }
      : !days.length ? null
        : typed.kind === 'percent' ? { scope: 'day', method: 'percent', percent: typed.percent, days, ...batch }
          : { scope: 'day', method: 'set_value', value: Math.round(typed.value), days, ...batch }
  // a month can't go below nothing: a negative ₹ or a cut past −100% is not a change (−100% closes it)
  const possible = entered && !('percent' in entered && entered.percent! < -100) && monthAfter(l.fc, month.days, entered) >= 0
  const spec = possible ? entered : null
  const after = spec ? monthAfter(l.fc, month.days, spec) : null
  const way = wayOf(after, l.fc)
  const offered: Reason[] = way ? offeredFor(reasons ?? [], way) : []
  const given = ticked.length + picked.length > 0
  const ready = Boolean(spec && way && (given || note.trim()))
  const status = !spec ? (text.trim() ? 'That is not a number this box takes.' : 'Set your number.')
    : !way ? 'That is Feather Forecast: nothing to change.' : ready ? 'Ready to save.' : 'Tick a reason, or write a comment.'

  const reset = () => { setChanging(false); setText(''); setFrom(''); setTo(''); setTicked([]); setPicked([]); setNote(''); setProblem(null); setScope('month') }
  const stop = (f: () => void) => (e: { stopPropagation: () => void }) => { e.stopPropagation(); f() }
  // a new number the other way clears the reasons ticked: a reason is for one way only (nothing is ticked for you)
  const setNumber = (next: string) => {
    const t = typedNumber(next)
    const a = t && scope === 'month' ? monthAfter(l.fc, month.days, t.kind === 'amount' ? { scope: 'month', method: 'set_value', value: Math.round(t.value * 1e5) } : { scope: 'month', method: 'percent', percent: t.percent }) : after
    if (wayOf(a, l.fc) !== way) setTicked([])
    setText(next)
  }
  const lakh = (v: number) => (v / 1e5).toFixed(2)
  const picks: [string, number][] = scope !== 'month' ? [] : ([['Last year', l.ly], ['Last month', l.r31], ...(aop && l.aop ? [['AOP', l.aop]] : []),
    ['−10%', l.fc * 0.9], ['+10%', l.fc * 1.1]] as [string, number][]).filter(([, v]) => v > 0)
  const save = async () => {
    if (!spec || after == null || !ready) return
    setSaving(true); setProblem(null)
    try {
      // words written with no reason given are the reason the next person is offered (a proposed reason)
      const written = !given && note.trim() ? [await proposedReasonFrom(note, reasons)] : []
      // a ₹ month change on a page with one kind keeps the shape it always had; the other kinds carry their spec
      const plain = spec.scope === 'month' && spec.method === 'set_value' && modes.length === 1
      await onPropose({ value: after, reasons: [...ticked, ...picked, ...written], note: note.trim(), ...(plain ? {} : { change: spec }) })
      reset(); setRedo(false)
    } catch (e) { setProblem(`Not saved: ${(e as Error).message}`) } finally { setSaving(false) }
  }

  return <>
    <h4>{title}</h4>
    <div className="fr-buttons">
      {canAccept && onAccept && <Button variant={changing ? 'secondary' : 'primary'} onClick={stop(() => { reset(); setRedo(false); onAccept() })}>I accept the forecast</Button>}
      {(canAccept || !changing) && <Button variant={changing ? 'primary' : 'secondary'} onClick={stop(() => setChanging(true))}>I want to change the forecast</Button>}
    </div>
    {changing && (
      <div className="fr-form fr-change-form" onClick={e => e.stopPropagation()} data-testid="change-form">
        <div className="fr-change-head">
          <b>{l.name} · {month.name}</b>
          <span className="fr-dim">Feather Forecast {inr(l.fc)} · your number now {inr(now)}</span>
        </div>

        <section className="fr-step" aria-labelledby={`fr-s1-${l.rowId}`}>
          <h5 id={`fr-s1-${l.rowId}`}>1 · What are you changing?</h5>
          {modes.includes('days')
            ? <Segmented label="What are you changing?" value={scope} onChange={v => { setScope(v); setText(''); setTicked([]) }}
              options={[{ value: 'month', label: 'Whole month' }, { value: 'days', label: 'Some days' }]} />
            : <span className="fr-dim">The whole month</span>}
          {scope === 'days' && <div className="fr-numrow">
            <label className={labelClasses()} htmlFor={`fr-from-${l.rowId}`}>From</label>
            <input id={`fr-from-${l.rowId}`} className={inputClasses()} type="date" min={first} max={last} value={from} onChange={e => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value) }} />
            <label className={labelClasses()} htmlFor={`fr-to-${l.rowId}`}>to</label>
            <input id={`fr-to-${l.rowId}`} className={inputClasses()} type="date" min={from || first} max={last} value={to} onChange={e => setTo(e.target.value)} />
          </div>}
        </section>

        <section className="fr-step" aria-labelledby={`fr-s2-${l.rowId}`}>
          <h5 id={`fr-s2-${l.rowId}`}><label htmlFor={`fr-value-${l.rowId}`}>2 · Your number</label></h5>
          <input id={`fr-value-${l.rowId}`} className={cx(inputClasses(), 'fr-number')} inputMode="decimal" autoComplete="off" value={text} onChange={e => setNumber(e.target.value)}
            placeholder={scope === 'month' ? 'e.g. 89.91 or +10%' : 'e.g. 38000 or −5%'} aria-describedby={`fr-hint-${l.rowId}`} />
          <div id={`fr-hint-${l.rowId}`} className="fr-dim fr-hint">{scope === 'month'
            ? 'Type the amount in lakh, like 89.91 · or a change, like 10% or −5%'
            : 'Type each day’s amount in rupees, like 38000 · or a change, like 10% or −5%'}</div>
          {picks.length > 0 && <div className="fr-picks">{picks.map(([label, v]) => (
            <ChipButton key={label} onClick={stop(() => setNumber(lakh(v)))}>{label} <span className="fr-dim">{inr(v)}</span></ChipButton>))}</div>}
          <div className="fr-live" data-testid="change-result">{after != null && way
            ? <>{inr(l.fc)} → <b>{inr(after)}</b> <span className={way === 'more' ? 'text-positive' : 'text-negative'}>{way === 'more' ? '▲ more sales' : '▼ fewer sales'}</span>
              {scope === 'days' && <span className="fr-dim"> · {days.length} day{days.length === 1 ? '' : 's'}</span>}</>
            : <span className="fr-dim">Feather Forecast {inr(l.fc)}</span>}</div>
        </section>

        <section className="fr-step" aria-labelledby={`fr-s3-${l.rowId}`}>
          <h5 id={`fr-s3-${l.rowId}`}>{way ? `3 · Why ${way === 'more' ? 'more' : 'fewer'} sales? Tick any that apply` : '3 · Why? Set your number first'}</h5>
          {way && (reasonsFailed ? <Notice tone="negative">{REASONS_FAILED}</Notice> : reasons && !offered.length
            ? <Notice tone="caution">No reasons are set up for {way} sales yet; write a comment, and ask your administrator.</Notice>
            : <ReasonTiles offered={offered} picked={ticked} onToggle={c => setTicked(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c]))} />)}
        </section>

        <section className="fr-step">
          <CommentBox label="4 · Comment" labelClassName="fr-step-label" reasons={reasons} uses={uses} comment={note} onComment={setNote} picked={picked} onPick={setPicked} given={given}
            placeholder="If no reason above fits, say why here. Reasons others have written appear as you type: pick one instead of retyping it." />
        </section>

        <div className="fr-dim" role="status" data-testid="change-status">{problem ?? status}</div>
        <div className="fr-buttons">
          <Button variant="primary" disabled={!ready} loading={saving} onClick={() => void save()}>{sendLabel}</Button>
          {hasChange && onWithdraw && <Button onClick={() => { reset(); setRedo(false); onWithdraw() }}>Withdraw · back to {inr(l.fc)}</Button>}
          {/* back to the saved answer, if there is one (#1495) */}
          <Button onClick={() => { reset(); setRedo(false) }}>Cancel</Button>
        </div>
      </div>)}
  </>
}
