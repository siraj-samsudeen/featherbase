// #1497: whether the page only looks. While a tester views as someone (View as, look-only), the server refuses every
// change ("View as is read-only"). The pages still draw what the person may do, so the tester sees their page as it
// is; the first touch of a write control (a button that changes something, or a field of a form that would) is
// stopped before anything is typed, and says so (shared/LookOnly.tsx). Read from the same /api/view_as the bar
// reads, once while the app is open; the server's refusal stays the safety net.

export interface Viewing {
  /** View as is on and only looks: a write control explains instead of working. */
  lookOnly: boolean
  /** The signed-in tester holds an Act as role: they are offered Act as. */
  mayAct: boolean
  /** Whom they view: their Person row and name. */
  person?: string
  name?: string
}

/** What /api/view_as says, as the pages read it. Someone who may not view as anyone is never look-only. */
export function viewingOf(state: unknown): Viewing {
  const s = (state ?? {}) as { may?: unknown; mode?: unknown; viewing?: { acting?: unknown; person?: unknown; name?: unknown } | null }
  if (s.may !== true) return { lookOnly: false, mayAct: false }
  const v = s.viewing
  return { lookOnly: !!v && v.acting !== true, mayAct: s.mode === 'act',
    ...(v && typeof v.person === 'string' ? { person: v.person, name: typeof v.name === 'string' ? v.name : 'this person' } : {}) }
}

let load: Promise<Viewing> | null = null
/** Asked once; a failed answer counts as not viewing (the server still refuses a change made while viewing). */
export const loadViewing = (): Promise<Viewing> => (load ??= fetch('/api/view_as', { credentials: 'same-origin' })
  .then(r => (r.ok ? r.json() : {}))
  .then(viewingOf, () => { load = null; return viewingOf(null) }))

/** For tests: forget the answer, as a new page would. */
export const forgetViewing = () => { load = null }

/** Act as the person now viewed (the bar's Switch, to the same person): the platform starts acting, and every tab on
 *  this sign-in reloads, as the bar's own picker does. */
export async function actAs(person: string): Promise<void> {
  const r = await fetch('/api/view_as/start', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ person, switch: true }) })
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? 'Could not act as them. Try again.')
  try { window.localStorage.setItem('featherbase.view-as.changed', String(Date.now())) } catch { /* private window: this tab only */ }
  window.location.reload()
}

/** Marks a part of a page whose buttons and fields change something (#1497). */
export const WRITE_ATTRIBUTE = 'data-fc-write'
const CONTROL = 'button, a[href], input, textarea, select, [role="button"], [role="checkbox"], [contenteditable="true"]'
const TYPING = 'input, textarea, select, [contenteditable="true"]'

/** Whether a click on `target` would start a change: a control inside a write part (a record's link still opens it). */
export function isWriteControl(target: Element | null): boolean {
  const part = target?.closest(`[${WRITE_ATTRIBUTE}]`)
  const control = target?.closest(CONTROL)
  return !!part && !!control && part.contains(control) && !target!.closest('a[data-record-link]')
}
/** Whether focus on `target` would start typing into a write part. */
export const isWriteField = (target: Element | null): boolean => !!target?.closest(`[${WRITE_ATTRIBUTE}]`) && !!target.closest(TYPING) && isWriteControl(target)
