// #1508: the signed-in tester's own Act as sessions, newest first, each with when it ran, whom they acted as, its
// changes (each a link) and its own Undo. Reached from the Act as pop-up's "Your earlier sessions".
import { ActSessionsList } from '../components/ActAs'
import { usePageTitle } from '../lib/page-title'

export function ActAsSessions() {
  usePageTitle('Your Act as sessions')
  return (
    <div className="space-y-4" data-testid="act-as-sessions">
      <h1 className="pb-2 text-2xl font-semibold text-ink">Your Act as sessions</h1>
      <p className="text-sm text-ink-muted">Every session in which you acted as someone and changed something, newest first. Open one to see its changes, or to undo it.</p>
      <ActSessionsList all />
    </div>
  )
}
