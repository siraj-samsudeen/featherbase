import type { RefObject } from 'react'
import { useBlocker } from '@tanstack/react-router'
import { buttonClasses, raisedClasses } from '@featherbase/shop-floor'
import { useI18n } from '../lib/i18n'

// #1009: what a page with something to save does about leaving it unsaved, the same on every such page (the record
// form; a Table's Access page, #1466): a bar that says so and keeps Save in view, and a question before another page
// replaces this one.

/** Asks before another page (or a closed tab) loses unsaved changes. `onPurpose` is true while the page itself is
 *  going somewhere after an action, which is no one walking away. Only a different page counts: a tab or a side
 *  pane keeps the page. */
export function useLeaveGuard(unsaved: boolean, onPurpose?: RefObject<boolean>) {
  return useBlocker({
    shouldBlockFn: ({ current, next }) => unsaved && !onPurpose?.current && current.pathname !== next.pathname,
    enableBeforeUnload: () => unsaved && !onPurpose?.current,
    withResolver: true,
  })
}

/** "Unsaved changes" with Save, in view wherever the person has scrolled to. Fixed, since a page's split makes its
 *  own scroll box, which pins sticky. */
export function UnsavedBar({ onSave, saving, disabled }: { onSave: () => void; saving: boolean; disabled?: boolean }) {
  const { t } = useI18n()
  return (
    <div role="status" data-testid="form-unsaved-bar"
      className={raisedClasses('fixed bottom-4 right-4 z-40 flex items-center gap-3 px-4 py-2 max-sm:left-4 max-sm:justify-between')}>
      <span className="text-sm font-medium text-ink">{t('Unsaved changes')}</span>
      <button onClick={onSave} disabled={disabled} aria-label={saving ? undefined : t('Save changes')} className={buttonClasses({ variant: 'primary', className: 'disabled:opacity-40' })}>
        {saving ? t('Saving…') : t('Save')}
      </button>
    </div>
  )
}

/** The question the guard asks: stay, or leave without saving. */
export function LeaveQuestion({ guard, body = "Your changes to this form haven't been saved." }: { guard: ReturnType<typeof useLeaveGuard>; body?: string }) {
  const { t } = useI18n()
  if (guard.status !== 'blocked') return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/40"
      onClick={() => guard.reset()}
      onKeyDown={(e) => e.key === 'Escape' && guard.reset()}>
      <div role="dialog" aria-modal="true" aria-labelledby="unsaved-leave-title" data-testid="unsaved-leave-dialog"
        className={raisedClasses('w-full max-w-lg p-4')} onClick={(e) => e.stopPropagation()}>
        <h2 id="unsaved-leave-title" className="mb-2 text-base font-semibold text-ink">{t('Leave without saving?')}</h2>
        <p className="mb-3 text-sm text-ink-muted">{t(body)}</p>
        <div className="flex flex-wrap justify-end gap-2 [&>button]:whitespace-nowrap">
          <button autoFocus onClick={() => guard.reset()} className={buttonClasses()}>{t('Stay')}</button>
          <button onClick={() => guard.proceed()} className={buttonClasses({ variant: 'danger' })}>{t('Leave without saving')}</button>
        </div>
      </div>
    </div>
  )
}
