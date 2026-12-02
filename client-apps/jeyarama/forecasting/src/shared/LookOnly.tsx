// #1497: while View as only looks, the pages draw no write action (shared/seat.ts); this one line, above every page,
// says why, and for a tester who holds an Act as role offers Act as, which reopens the bar's picker.
import { Notice } from '@featherbase/shop-floor'
import { useViewing } from './useMe'
import { openViewAsPicker } from './viewing'
import './forecasting.css'

export function LookOnlyLine() {
  const viewing = useViewing()
  if (!viewing?.lookOnly) return null
  return (
    <div data-testid="look-only-line">
      <Notice>Viewing only.{viewing.mayAct && <> To change things as this person, use{' '}
        <button type="button" className="fr-link" data-testid="look-only-act-as" onClick={openViewAsPicker}>Act as</button>.</>}</Notice>
    </div>
  )
}
