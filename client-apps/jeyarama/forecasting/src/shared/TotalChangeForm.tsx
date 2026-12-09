// Change a total (#1509, agreed 02-Dec-2026 from the mockup): a store's, floor's, section's or category's total,
// spread down to its subcategories as ordinary per-line changes sharing one batch. The same parts as a line's change
// form (#1500): 1 · the new total, one box taking an amount in lakh or a change in %, with valued quick picks and a
// live line; 2 · a preview of every subcategory (Feather Forecast, Now, After, Change), where lines that already
// carry a change are kept unless ticked in; 3 · why, the reasons for the way it goes; 4 · one Comment. Nothing is
// ticked for the person.
import { useEffect, useMemo, useState } from 'react'
import { Button, ChipButton, Notice, RecordLink, cellClasses, cx, deltaClasses, fmtColumn, headCellClasses, inputClasses } from '@featherbase/shop-floor'
import { inr, type Line } from './model'
import { offeredFor, reasonUses, useReasons, type Reason } from './reasons'
import { CommentBox, ReasonTiles, proposedReasonFrom } from './ReasonPicker'
import { typedNumber } from './review'
import { LINE_TABLE } from './ReviewTree'
import { batchIdOf, batchRandom, spread, totalWords, wayOfSpread, type SpreadLine, type TotalPath } from './totals'

/** What Save hands the page: each line's new number, the reasons and comment, and the batch they share. */
export interface TotalChange { items: { l: Line; value: number }[]; reasons: string[]; note: string; batch: string }

const sum = (ls: Line[], f: (l: Line) => number) => ls.reduce((t, l) => t + (f(l) || 0), 0)
const signedInr = (v: number) => fmtColumn('delta', v) || '₹0'

/** The new total a box's text asks for: an amount in lakh, or a change in % on the total's Feather Forecast (as a
 *  line's % is on its Feather Forecast, #1500). Null until it is a number; below nothing is not a total. */
export function totalFrom(text: string, fc: number): number | null {
  const t = typedNumber(text)
  const v = !t ? null : t.kind === 'amount' ? Math.round(t.value * 1e5) : Math.round(fc * (1 + t.percent / 100))
  return v == null || v < 0 ? null : v
}

export function TotalChangeForm({ path, lines, finalOf, hrefFor, aop = true, wordFor = (level: string) => level, onSave, onCancel }: {
  /** The total being changed, as levels and labels down to it. */
  path: TotalPath
  /** Its subcategories. */
  lines: Line[]
  /** A line's Final now on this page (the Final column). */
  finalOf: (l: Line) => number
  hrefFor: (l: Line) => string
  aop?: boolean
  /** How a level reads on this page (My Section says LOB and Main Category); its own name by default. */
  wordFor?: (level: string) => string
  onSave: (c: TotalChange) => Promise<void>
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  // lines with a change already are kept unless the person ticks them in
  const [included, setIncluded] = useState<Set<string>>(new Set())
  const [ticked, setTicked] = useState<string[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const reasons = useReasons()
  const [uses, setUses] = useState<ReadonlyMap<string, number>>(new Map())
  useEffect(() => {
    if (!reasons) return
    const proposed = reasons.filter(r => r.status === 'proposed' && !r.retired && !r.mergedInto).map(r => r.code)
    reasonUses(reasons, proposed).then(m => setUses(new Map([...m].map(([k, u]) => [k, u.uses]))), () => undefined)
  }, [reasons])

  const fc = sum(lines, l => l.fc), now = sum(lines, finalOf)
  const rows = useMemo(() => [...lines].sort((a, b) => b.fc - a.fc), [lines])
  const hasChange = (l: Line) => Math.round(finalOf(l)) !== Math.round(l.fc)
  const spreadLines: SpreadLine[] = rows.map(l => ({ id: l.rowId, fc: l.fc, now: finalOf(l), kept: hasChange(l) && !included.has(l.rowId) }))
  const total = totalFrom(text, fc)
  const result = total == null ? null : spread(spreadLines, total)
  const after = result && !result.problem ? result.after : null
  const way = after ? wayOfSpread(spreadLines, after) : null
  const offered: Reason[] = way ? offeredFor(reasons ?? [], way) : []
  const given = ticked.length + picked.length > 0
  const moved = after ? rows.filter(l => Math.round(after.get(l.rowId)!) !== Math.round(finalOf(l))) : []
  const ready = Boolean(after && way && moved.length && (given || note.trim()))
  const status = total == null ? (text.trim() ? 'That is not a number this box takes.' : 'Set the new total.')
    : result?.problem ?? (!way || !moved.length ? 'That leaves every line as it is: nothing to change.' : ready ? 'Ready to save.' : 'Tick a reason, or write a comment.')
  const stores = new Set(lines.map(l => l.store)).size > 1
  const level = wordFor(path.at(-1)?.[0] ?? 'Total')

  const setNumber = (next: string) => {
    const t = totalFrom(next, fc), r = t == null ? null : spread(spreadLines, t)
    if ((r && !r.problem ? wayOfSpread(spreadLines, r.after) : null) !== way) setTicked([])
    setText(next)
  }
  const toggle = (id: string) => { setIncluded(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }); setTicked([]) }
  const lakh = (v: number) => (v / 1e5).toFixed(2)
  const picks = ([['Last year', sum(lines, l => l.ly)], ...(aop ? [['AOP', sum(lines, l => l.aop)]] : []), ['−10%', fc * 0.9], ['+10%', fc * 1.1]] as [string, number][]).filter(([, v]) => v > 0)

  const save = async () => {
    if (!after || !ready) return
    setSaving(true); setProblem(null)
    try {
      const written = !given && note.trim() ? [await proposedReasonFrom(note, reasons)] : []
      // every line not kept, whether its number moves or goes back to Feather Forecast
      const items = rows.filter(l => !spreadLines.find(s => s.id === l.rowId)!.kept).map(l => ({ l, value: after.get(l.rowId)! }))
        .filter(i => Math.round(i.value) !== Math.round(finalOf(i.l)))
      await onSave({ items, reasons: [...ticked, ...picked, ...written], note: note.trim(), batch: batchIdOf(path, batchRandom()) })
    } catch (e) { setProblem(`Not saved: ${(e as Error).message}`) } finally { setSaving(false) }
  }

  const id = `fr-total-${path.map(p => p[1]).join('-').replace(/[^A-Za-z0-9-]/g, '_')}`
  const H = ['Subcategory', 'Feather Forecast', 'Now', 'After', 'Change'] as const
  return (
    <div className="fr-form fr-change fr-total" onClick={e => e.stopPropagation()} data-testid="total-form">
      <div className="fr-change-head">
        <b>Change the total · {totalWords(path.map(([lv, label]): [string, string] => [wordFor(lv), label]))}</b>
        <span className="fr-dim">Feather Forecast {inr(fc)} · Final now {inr(now)} · {lines.length} subcategories</span>
      </div>

      <section className="fr-step" aria-labelledby={`${id}-1`}>
        <h5 id={`${id}-1`}><label htmlFor={`${id}-value`}>1 · Your new total</label></h5>
        <input id={`${id}-value`} className={cx(inputClasses(), 'fr-number')} inputMode="decimal" autoComplete="off" value={text} onChange={e => setNumber(e.target.value)}
          placeholder="e.g. 115.50 or −5%" aria-describedby={`${id}-hint`} />
        <div id={`${id}-hint`} className="fr-dim fr-hint">Type the amount in lakh, like 115.50 · or a change, like 10% or −5%</div>
        {picks.length > 0 && <div className="fr-picks">{picks.map(([label, v]) => (
          <ChipButton key={label} onClick={() => setNumber(lakh(v))}>{label} <span className="fr-dim">{inr(v)}</span></ChipButton>))}</div>}
        <div className="fr-live" data-testid="total-result">{total != null
          ? <>{inr(fc)} → <b>{inr(total)}</b> <span className={deltaClasses(total - fc)}>{signedInr(total - fc)}</span></>
          : <span className="fr-dim">Feather Forecast {inr(fc)}</span>}</div>
      </section>

      <section className="fr-step" aria-labelledby={`${id}-2`}>
        <h5 id={`${id}-2`}>2 · Preview: each subcategory, in proportion to Feather Forecast</h5>
        <div className="fr-total-preview">
          <table className="w-full border-separate border-spacing-0" data-testid="total-preview">
            <thead><tr>{H.map((h, i) => <th key={h} className={headCellClasses({ kind: i === 0 ? 'text' : i === 4 ? 'delta' : 'money', first: i === 0, last: i === H.length - 1 })}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(l => {
              const s = spreadLines.find(x => x.id === l.rowId)!, to = after?.get(l.rowId)
              return (
                <tr key={l.rowId} data-n={l.name} data-kept={s.kept || undefined}>
                  <td className={cellClasses({ kind: 'text', first: true, density: 'compact' })}>
                    <RecordLink table={LINE_TABLE} rowId={l.rowId} name={l.name} href={hrefFor(l)} />{stores && <span className="fr-dim"> · {l.store}</span>}
                    {hasChange(l) && <label className="fr-kept"><input type="checkbox" checked={!s.kept} onChange={() => toggle(l.rowId)} aria-label={`Include ${l.name}${stores ? ` at ${l.store}` : ''}`} />{s.kept ? <i>kept</i> : 'included'}</label>}
                  </td>
                  <td className={cellClasses({ kind: 'money', density: 'compact' })}>{inr(l.fc)}</td>
                  <td className={cellClasses({ kind: 'money', density: 'compact' })}>{inr(finalOf(l))}</td>
                  <td className={cellClasses({ kind: 'money', density: 'compact', className: 'font-semibold' })}>{to == null ? '' : inr(to)}</td>
                  <td className={cellClasses({ kind: 'delta', last: true, density: 'compact', className: deltaClasses(to == null ? 0 : to - l.fc) })}>{to == null ? '' : fmtColumn('delta', to - l.fc)}</td>
                </tr>)
            })}</tbody>
            <tfoot><tr data-n="total">
              <td className={cellClasses({ kind: 'text', first: true, density: 'compact', className: 'font-semibold' })}>{level} total</td>
              <td className={cellClasses({ kind: 'money', density: 'compact' })}>{inr(fc)}</td>
              <td className={cellClasses({ kind: 'money', density: 'compact' })}>{inr(now)}</td>
              <td className={cellClasses({ kind: 'money', density: 'compact', className: 'font-semibold' })} data-testid="total-after">{after ? inr([...after.values()].reduce((t, v) => t + v, 0)) : ''}</td>
              <td className={cellClasses({ kind: 'delta', last: true, density: 'compact' })}>{after ? fmtColumn('delta', [...after.values()].reduce((t, v) => t + v, 0) - fc) : ''}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      <section className="fr-step" aria-labelledby={`${id}-3`}>
        <h5 id={`${id}-3`}>{way ? `3 · Why ${way} sales? Tick any that apply` : '3 · Why? Set the new total first'}</h5>
        {way && (reasons && !offered.length
          ? <Notice tone="caution">No reasons are set up for {way} sales yet; write a comment, and ask your administrator.</Notice>
          : <ReasonTiles offered={offered} picked={ticked} onToggle={c => setTicked(p => (p.includes(c) ? p.filter(x => x !== c) : [...p, c]))} />)}
      </section>

      <section className="fr-step">
        <CommentBox label="4 · Comment" labelClassName="fr-step-label" reasons={reasons} uses={uses} comment={note} onComment={setNote} picked={picked} onPick={setPicked} given={given}
          placeholder="If no reason above fits, say why here. One comment covers every line of this change." />
      </section>

      <div className="fr-dim" role="status" data-testid="total-status">{problem ?? status}</div>
      <div className="fr-buttons">
        <Button variant="primary" disabled={!ready} loading={saving} onClick={() => void save()}>{moved.length ? `Save the change to ${moved.length} ${moved.length === 1 ? 'subcategory' : 'subcategories'}` : 'Save the change'}</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}
