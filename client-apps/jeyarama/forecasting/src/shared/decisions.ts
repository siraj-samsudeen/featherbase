import type { Chain } from './chainData'
import type { ProposalItem } from './review'

/** A saved decision written into the Run the app keeps while it is open (App.tsx), so the next page, which opens from
 *  that Run, shows it saved without a reload (#1515). */
export function keepDecision(chain: Chain, id: string, patch: Partial<ProposalItem>) {
  chain.proposals = chain.proposals.map(x => (x.id === id ? { ...x, ...patch } : x))
}
