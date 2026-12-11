// The managers' review pages as a story (#1419): each page on the made-up chain beside a grey block where the
// Featherbase shell goes, as the agreed prototypes draw it. Open with the app's Vite dev server at
// /chain-story.html?page=store-review | category-review | rb-review | changes (and &tab=…). No server, no sign-in;
// the real pages sit in the shell at /forecasting/?view=<page>. ?as=<made-up id> (made-up-selvi, made-up-bina,
// made-up-kumar) shows the page as that person signed in sees it, buttons and all (#1467); without it, as an
// administrator. &look=1 views the page as View as does, for viewing only (#1497); &act=1 as a tester who may act.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Card, EmptyState, RecordPagesProvider } from '@featherbase/shop-floor'
import { paintTheme } from '@featherbase/shop-floor/theme'
import { StoreManagerReview } from '../storeManager/StoreManagerReview'
import { CategoryHeadReview } from '../categoryHead/CategoryHeadReview'
import { RbReview } from '../rb/RbReview'
import { ownerOf, type ChainPageProps, type SignedIn } from './chainPage'
import { decidesSomewhere, seesChanges } from './can'
import { personOf } from './seat'
import { MadeUpChanges } from '../changes/ChangesPage'
import { madeUpChain } from './madeUpChain'
import { LookOnly } from '@featherbase/shop-floor'
import '../style.css'

paintTheme('light')
const PAGES = { 'store-review': StoreManagerReview, 'category-review': CategoryHeadReview, 'rb-review': RbReview } as const
const q = new URLSearchParams(location.search)
const key = (q.get('page') ?? 'rb-review') as keyof typeof PAGES
const Page = PAGES[key] ?? RbReview
const href = (rowId: string) => { const x = new URLSearchParams(location.search); x.set('line', rowId); return `?${x}` }
const chain = madeUpChain()
// no sign-in here: ?as=<made-up id> is that person signed in; without it the story views each page as an administrator would
const viewed = chain.people.find(p => p.id === q.get('as'))
const me: SignedIn = viewed
  ? (person => ({ id: viewed.id, admin: false, orgChart: true, employees: [viewed.id], chiefs: [], decides: decidesSomewhere(person), person, names: [viewed.name], changes: seesChanges(person) }))(personOf(viewed))
  : { id: 'Administrator', admin: true, orgChart: false, employees: [], chiefs: [], decides: true, person: { employees: [], jobs: [] }, names: [], changes: true }
// #1497: View as for viewing only, with the tester's Act as recorded on the page instead of a server's
const look = q.get('look') === '1'
const acted = async (person: string) => { document.documentElement.dataset.actedAs = person }
const owner = ownerOf(key in PAGES ? key : 'rb-review', chain, me, null)
const lineHref = (page: string, store: string, line: string) => `?${new URLSearchParams({ page, line, ...(page === 'store-review' ? { store } : {}), ...(viewed ? { as: viewed.id } : {}) })}`
const props: ChainPageProps = {
  chain, person: 'person' in owner ? owner.person : null, admin: me.admin, me,
  hrefFor: l => href(l.rowId), openLine: q.get('line'),
  onOpenLine: rowId => { const x = new URLSearchParams(location.search); if (rowId) x.set('line', rowId); else x.delete('line'); history.replaceState(null, '', `?${x}`) },
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div style={{ display: 'grid', gridTemplateColumns: '240px minmax(0,1fr)', minHeight: '100vh' }}>
      <div aria-label="Featherbase shell (platform, not drawn)" style={{ display: 'flex', justifyContent: 'center', paddingTop: '40vh', background: 'var(--color-fill-hover)', color: 'var(--color-ink-subtle)', fontSize: 13, fontWeight: 500 }}>Featherbase shell</div>
      <main style={{ minWidth: 0, margin: 8, background: 'var(--color-surface)', borderRadius: 12, padding: 16, boxShadow: 'var(--shadow-panel)' }}>
        {look && <LookOnly viewing={{ lookOnly: true, mayAct: q.get('act') === '1', person: viewed?.id ?? 'made-up', name: viewed?.name ?? 'the administrator' }} act={acted} />}
        <RecordPagesProvider pageFor={(table, rowId) => (table === 'forecasting.forecast_line_month' ? href(rowId) : undefined)}>
          {q.get('page') === 'changes' ? <MadeUpChanges as={viewed?.id ?? null} lineHref={lineHref} />
            : 'missing' in owner ? <Card><EmptyState title={owner.missing.title} body={owner.missing.body} /></Card> : <Page {...props} />}
        </RecordPagesProvider>
      </main>
    </div>
  </StrictMode>)
