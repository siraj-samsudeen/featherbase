// #1514: each row of the Store Manager's Approvals says where its own change stands. A subcategory can carry an
// older approved change and a newer one waiting (a Team Leader changed it after the approval, or proposed again
// after a send back); the approved row must not read "Waiting for you". Made-up chain (store LKS, Selvi), rendered
// to markup (no browser): the page's first paint, on its Approvals tab.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { madeUpChain } from '../shared/madeUpChain'
import { decidesSomewhere, seesChanges } from '../shared/can'
import { personOf } from '../shared/seat'
import type { SignedIn } from '../shared/chainPage'
import { StoreManagerReview } from './StoreManagerReview'

// the kit's icons (lucide, through its icons.ts) load the repo's other copy of React, whose hooks the markup render
// here cannot run: each icon draws nothing
vi.mock('../../../../../packages/shop-floor/src/icons', async original =>
  Object.fromEntries(Object.keys(await original<object>()).map(name => [name, () => null])))

afterEach(() => { vi.unstubAllGlobals() })

describe('the Approvals tab (#1514)', () => {
  it("gives each row its own change's state, not its subcategory's newest", () => {
    vi.stubGlobal('window', { location: { search: '?tab=approvals', pathname: '/' }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {} })
    const chain = madeUpChain()
    const selvi = chain.people.find(p => p.id === 'made-up-selvi')!
    const person = personOf(selvi)
    const me: SignedIn = { id: selvi.id, admin: false, orgChart: true, employees: [selvi.id], chiefs: [], decides: decidesSomewhere(person), person, names: [selvi.name], changes: seesChanges(person) }
    const waiting = chain.proposals.find(p => p.state === 'waiting' && chain.lines.find(l => l.rowId === p.line)?.store === 'LKS')!
    // the same subcategory's earlier change, already approved, listed before the newer one that waits
    const approved = { ...waiting, id: 'approved-earlier', state: 'approved' as const, proposed: waiting.forecast + 5_000, final: waiting.forecast + 5_000 }
    const html = renderToStaticMarkup(<StoreManagerReview chain={{ ...chain, proposals: [approved, ...chain.proposals] }} person={selvi} admin={false} me={me}
      hrefFor={() => '#'} openLine={null} onOpenLine={() => {}} />)
    const row = (id: string) => html.match(new RegExp(`<tr[^>]*data-key="${id}"[^>]*>([\\s\\S]*?)</tr>`))?.[1] ?? ''
    expect(row(waiting.id)).toContain('Waiting for you')
    expect(row('approved-earlier')).toContain('Approved')
    expect(row('approved-earlier')).not.toContain('Waiting for you')
  })
})
