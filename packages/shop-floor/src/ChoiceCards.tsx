import { useId } from 'react'
import { cx } from './cx'

/**
 * A few mutually exclusive choices that each need a line of explanation (#1466: which rows a Table's readers
 * read). Each choice is a card with a title and a detail; the chosen one is aria-pressed, so its look is never
 * the only signal. A card is named by its title and described by its detail. `value` may be null: nothing is chosen yet. `disabled` shows the choice without offering to
 * change it, faded as a disabled Button is. The focus ring is the one a Select draws. For choices a word says, use Segmented.
 */
export function ChoiceCards<T extends string>({ label, options, value, onChange, disabled = false, className }: {
  label: string
  options: { value: T; title: string; detail?: string }[]
  value: T | null
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <div role="group" aria-label={label} className={cx('grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2', className)}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} disabled={disabled}
          aria-labelledby={`${id}-${option.value}`} aria-describedby={option.detail ? `${id}-${option.value}-detail` : undefined}
          onClick={() => onChange(option.value)}
          className="flex min-h-control flex-col items-start gap-0.5 rounded-control bg-fill px-3 py-2 text-left transition-colors hover:bg-fill-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-fill aria-pressed:disabled:hover:bg-action-tint focus-visible:outline-[1.5px] focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-focus aria-pressed:bg-action-tint aria-pressed:ring-[1.5px] aria-pressed:ring-action motion-reduce:transition-none"
        >
          <span id={`${id}-${option.value}`} className="text-sm font-medium text-ink">{option.title}</span>
          {option.detail && <span id={`${id}-${option.value}-detail`} className="text-[12.5px] text-ink-subtle">{option.detail}</span>}
        </button>
      ))}
    </div>
  )
}
