import type { ReactNode } from 'react'
import { touchTargetClasses } from './Button'
import { tagClasses } from './Chip'
import { Select } from './Field'
import { X } from './icons'
import { cx } from './cx'

/**
 * Several values picked from a known list (#1466: the columns a rule names, the roles that read every row).
 * Each picked value is a tag with a Remove button; the list of what is left adds another, and goes when nothing
 * is left. `renderPicked` draws a picked value that is a record as its RecordLink. `empty` is what it says when
 * the list has nothing to offer at all.
 */
export function PickMany<T extends string>({ label, options, value, onChange, addLabel, renderPicked, empty, className }: {
  /** Names the group, and each Remove button: "Remove Host from Also theirs when named in". */
  label: string
  options: { value: T; label: string }[]
  value: readonly T[]
  onChange: (value: T[]) => void
  /** The list's own first line: "Add a role". */
  addLabel: string
  renderPicked?: (value: T, label: string) => ReactNode
  empty?: ReactNode
  className?: string
}) {
  const labelOf = (picked: T) => options.find((option) => option.value === picked)?.label ?? picked
  const left = options.filter((option) => !value.includes(option.value))
  if (!options.length && !value.length) return <p className={cx('text-sm text-ink-muted', className)}>{empty}</p>
  return (
    <div role="group" aria-label={label} className={cx('flex flex-wrap items-center gap-2', className)}>
      {value.map((picked) => (
        <span key={picked} className={tagClasses('gap-1.5 py-1 text-sm')} data-picked={picked}>
          {renderPicked ? renderPicked(picked, labelOf(picked)) : labelOf(picked)}
          <button type="button" aria-label={`Remove ${labelOf(picked)}`} onClick={() => onChange(value.filter((v) => v !== picked))}
            className={touchTargetClasses('inline-flex rounded-full text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus')}>
            <X aria-hidden size={14} />
          </button>
        </span>
      ))}
      {left.length > 0 && (
        <Select aria-label={addLabel} value="" wrapperClassName="w-56 max-w-full"
          onChange={(event) => { if (event.target.value) onChange([...value, event.target.value as T]) }}>
          <option value="">{addLabel}</option>
          {left.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      )}
    </div>
  )
}
