// #1515: the app keeps the month's Run while it is open (App.tsx chainLoads), and each move between pages opens the
// next page from it. A decision saved on one page is written into that kept Run, so the next page shows it saved.
import { describe, expect, it } from 'vitest'
import type { Chain } from './chainData'
import type { ProposalItem } from './review'
import { keepDecision } from './decisions'

const proposal = (id: string, o: Partial<ProposalItem> = {}) => ({ id, line: `L-${id}`, by: 'Anisha', role: 'Team Leader', section: 'Sarees', sentOn: '2026-12-03',
  forecast: 1_000_000, proposed: 1_500_000, reasons: [], note: '', change: { kind: 'value', value: 1_500_000 }, state: 'waiting', ...o }) as unknown as ProposalItem
const chainOf = (...proposals: ProposalItem[]) => ({ lines: [], sections: [], people: [], proposals }) as unknown as Chain
/** The proposals the next page opens with: read from the kept Run, as a fresh mount does. */
const nextPage = (chain: Chain) => chain.proposals

describe('a decision is kept in the Run the next page opens from (#1515)', () => {
  it('an approval reads Approved on the next page', () => {
    const chain = chainOf(proposal('P1'), proposal('P2'))
    keepDecision(chain, 'P1', { state: 'approved', final: 1_500_000 })
    expect(nextPage(chain).find(p => p.id === 'P1')).toMatchObject({ state: 'approved', final: 1_500_000 })
    expect(nextPage(chain).find(p => p.id === 'P2')?.state).toBe('waiting')
  })
  it('a send back reads Sent back, with its reason', () => {
    const chain = chainOf(proposal('P1'))
    keepDecision(chain, 'P1', { state: 'sent_back', backReason: 'Stock is late' })
    expect(nextPage(chain)[0]).toMatchObject({ state: 'sent_back', backReason: 'Stock is late' })
  })
  it('an undo reads Waiting for you again', () => {
    const chain = chainOf(proposal('P1', { state: 'approved', final: 1_200_000 }))
    keepDecision(chain, 'P1', { state: 'waiting', final: undefined, backReason: undefined })
    expect(nextPage(chain)[0]).toMatchObject({ state: 'waiting', final: undefined })
  })
})
