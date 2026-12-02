// #1497: whether the page only looks. While a tester views as someone (View as, look-only), the server refuses every
// change ("View as is read-only"), so the pages draw none of their write actions: a page never offers what will be
// refused after the person has typed. Acting as someone (Act as) changes things as them, so the actions show. Read
// from the same /api/view_as the bar reads, once while the app is open; the server's refusal stays the safety net.

export interface Viewing {
  /** View as is on and only looks: draw no write action. */
  lookOnly: boolean
  /** The signed-in tester holds an Act as role: the look-only line offers Act as. */
  mayAct: boolean
}

/** What /api/view_as says, as the pages read it. Someone who may not view as anyone is never look-only. */
export function viewingOf(state: unknown): Viewing {
  const s = (state ?? {}) as { may?: unknown; mode?: unknown; viewing?: { acting?: unknown } | null }
  if (s.may !== true) return { lookOnly: false, mayAct: false }
  return { lookOnly: !!s.viewing && s.viewing.acting !== true, mayAct: s.mode === 'act' }
}

let load: Promise<Viewing> | null = null
/** Asked once; a failed answer counts as not viewing (the server still refuses a change made while viewing). */
export const loadViewing = (): Promise<Viewing> => (load ??= fetch('/api/view_as', { credentials: 'same-origin' })
  .then(r => (r.ok ? r.json() : {}))
  .then(viewingOf, () => { load = null; return viewingOf(null) }))

/** For tests: forget the answer, as a new page would. */
export const forgetViewing = () => { load = null }

/** The bar's picker opens on Ctrl/⌘+Shift+K (the platform's ViewAs.tsx), wherever the page is. */
export function openViewAsPicker() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'K', ctrlKey: true, shiftKey: true, bubbles: true }))
}
