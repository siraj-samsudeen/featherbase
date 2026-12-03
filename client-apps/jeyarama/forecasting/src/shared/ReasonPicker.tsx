// The reason picker (#1500 C10, C11, C13, and the 02-Dec design update): the official reasons for the way the number
// went, as tiles with real tick boxes in an equal two-column grid (one column on a phone), and one Comment box that,
// from 3 letters on, suggests the reasons others wrote. Picking a suggestion links that reason and clears the box.
// Nothing is ever ticked for a person (an owner rule). The change form and Explain A Day both draw this.
import { useId, useState } from 'react'
import { StatusPill, cx, inputClasses, labelClasses } from '@featherbase/shop-floor'
import { ApiError, saveRow } from '../api'
import { REASON_TABLE, labelOf, proposedReasonRow, refreshReasons, suggestionsFor, type Reason } from './reasons'

/** The tiles: one per offered reason, its label and the line under it. */
export function ReasonTiles({ offered, picked, onToggle }: { offered: Reason[]; picked: string[]; onToggle: (code: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1" data-testid="reason-tiles">
      {offered.map(r => {
        const on = picked.includes(r.code)
        return (
          <label key={r.code} data-testid={`reason-${r.code}`} className={cx('flex cursor-pointer items-start gap-2.5 rounded-control px-3 py-2.5',
            on ? 'bg-action-tint outline-2 outline-action' : 'bg-subtle hover:bg-hover')}>
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-action" checked={on} onChange={() => onToggle(r.code)} />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-ink">{r.label}</span>
              {r.description && <span className="block text-[12.5px] text-ink-muted">{r.description}</span>}
            </span>
          </label>
        )
      })}
    </div>
  )
}

/**
 * The Comment: always shown; its tag says Required while no reason is given, Optional after (the server's rule too).
 * As the person types, the proposed reasons others wrote that match are offered; a picked one shows as a chip with ×.
 */
export function CommentBox({ reasons, uses, comment, onComment, picked, onPick, given, label = 'Comment', labelClassName, placeholder }: {
  reasons: Reason[] | null; uses?: ReadonlyMap<string, number>
  comment: string; onComment: (text: string) => void
  /** The proposed reasons picked from the suggestions. */
  picked: string[]; onPick: (codes: string[]) => void
  /** Whether a reason is given (a tile ticked, or a suggestion picked): the comment is then optional. */
  given: boolean
  label?: string; placeholder?: string
  /** The label's look, where the box is a step of a form (its heading). */
  labelClassName?: string
}) {
  const id = useId()
  const [focus, setFocus] = useState(false)
  const hits = suggestionsFor(reasons ?? [], comment, uses).filter(r => !picked.includes(r.code)).slice(0, 5)
  return (
    <div>
      <div className="flex items-center gap-2">
        <label className={labelClassName ?? labelClasses()} htmlFor={id}>{label}</label>
        <span data-testid="comment-tag"><StatusPill tone={given ? 'neutral' : 'caution'} className="fr-pill">{given ? 'Optional' : 'Required'}</StatusPill></span>
      </div>
      {picked.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5" data-testid="picked-proposed">
          {picked.map(code => (
            <span key={code} className="inline-flex items-center gap-1 rounded-full bg-action-tint px-2.5 py-0.5 text-[13px] text-action">
              {labelOf(reasons, code)}
              <button type="button" aria-label={`Remove ${labelOf(reasons, code)}`} className="cursor-pointer text-ink-muted hover:text-ink"
                onClick={() => onPick(picked.filter(c => c !== code))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <textarea id={id} rows={2} className={cx(inputClasses(), 'h-auto min-h-16 w-full py-2')} value={comment} placeholder={placeholder}
          aria-autocomplete="list" onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
          onChange={e => onComment(e.target.value)} data-testid="comment" />
        {focus && hits.length > 0 && (
          <ul role="listbox" aria-label="Reasons others wrote" data-testid="comment-suggestions"
            className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-control bg-raised py-1 shadow-lg">
            {hits.map(r => (
              <li key={r.code} role="option" aria-selected={false}>
                <button type="button" className="flex w-full cursor-pointer items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-hover"
                  onMouseDown={e => e.preventDefault()} onClick={() => { onPick([...picked, r.code]); onComment('') }}>
                  <span className="text-ink">{r.label}</span>
                  <span className="shrink-0 text-[12.5px] text-ink-subtle">written {uses?.get(r.code) ?? 0}× · pick to use it</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/**
 * What a person wrote, as the reason the next person is offered (#1500, design update): a new proposed reason from
 * their words, when they gave no reason; the same words as a reason already there are that reason. Its row id.
 */
export async function proposedReasonFrom(text: string, reasons: Reason[] | null): Promise<string> {
  const row = proposedReasonRow(text), label = row.label
  const same = (rs: Reason[] | null) => rs?.find(r => !r.retired && r.label.toLowerCase() === label.toLowerCase())?.code
  const known = same(reasons)
  if (known) return known
  try {
    const saved = await saveRow(REASON_TABLE, row) as { row_id?: string; data?: { row_id?: string } }
    void refreshReasons()
    return String(saved.row_id ?? saved.data?.row_id)
  } catch (e) {
    // someone wrote the same words a moment ago: theirs is the reason
    const again = e instanceof ApiError ? same(await refreshReasons()) : undefined
    if (again) return again
    throw e
  }
}
