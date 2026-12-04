// #1498: the Changes page names who made and who decided each change with the platform's label, read in one
// POST /api/row_people per Table: a change a tester saved while acting as Tara reads "Tara · by Sam (acting)".
// Made-up people and lines. Rendered to markup (no browser): the page's first paint, before any effect runs.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { rowPeople } from '../api'
import type { ChangeRow } from '../shared/chainWrites'
import { Changes } from './Changes'
import { feedFrom, feedKey, type FeedLine } from './feed'

const row = (o: Partial<ChangeRow>): ChangeRow => ({ row_id: 'C1', updated_at: '', created_at: '2026-11-26T10:00:00Z', run_id: 'r', store_code: '9001', subcategory_name: 'Kids Jean', change_scope: 'month',
  change_method: 'set_value', change_percent: null, set_value_before_tax: 80000, engine_value_before_tax: 100000, changed_value_before_tax: 80000, explanation: 'Stock is late',
  change_status: 'sent', created_by: 'u_tara', proposed_by_role: 'Team Leader', decided_by: null, decision_note: null, replaces_change: null, ...o })
const lines = new Map<string, FeedLine>([[feedKey('r', '9001', 'Kids Jean'), { rowId: 'L1', store: 'North', storeName: 'North Gate', section: 'Kids', category: 'Kids Bottom', at: { store: 'North', section: 'N-Kids', head: null } }]])
const tara = { id: 'u_tara', name: 'Tara', can_open: true }, omar = { id: 'u_omar', name: 'Omar', can_open: true }, sam = { id: 'u_sam', name: 'Sam', can_open: true }

afterEach(() => { vi.unstubAllGlobals() })
/** The platform's answer to POST /api/row_people, and every body it was sent. */
function stubRowPeople(answer: Record<string, unknown>) {
  const sent: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: { body: string }) => {
    sent.push({ path, ...JSON.parse(init.body) })
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }))
  return sent
}
const page = (feed: ReturnType<typeof feedFrom>, me = 'u_lena') => renderToStaticMarkup(
  <Changes month="December 2026" who="Lena" changes={feed} questions={[]} actor={null} me={me} hrefFor={() => undefined} onAsk={() => {}} onAnswer={() => {}} />)
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'")

describe('the Changes page names people by the platform\'s label (#1498)', () => {
  it('asks the platform who is named on the changes once, for both person columns', async () => {
    const sent = stubRowPeople({})
    await rowPeople('forecasting.forecast_change', ['C1', 'C2'], ['created_by', 'decided_by'])
    expect(sent).toEqual([{ path: '/api/row_people', table: 'forecasting.forecast_change', rows: ['C1', 'C2'], columns: ['created_by', 'decided_by'] }])
  })
  it('shows a change made while acting as "<person> · by <tester> (acting)"', async () => {
    stubRowPeople({ C1: { created_by: { ...tara, acting: { tester: sam } } } })
    const people = await rowPeople('forecasting.forecast_change', ['C1'], ['created_by', 'decided_by'])
    const html = page(feedFrom([row({})], lines, people))
    expect(text(html)).toContain('Tara · by Sam (acting)')
  })
  it('names who decided a change with the same label', async () => {
    stubRowPeople({ C1: { created_by: tara, decided_by: { ...omar, acting: { tester: sam } } } })
    const people = await rowPeople('forecasting.forecast_change', ['C1'], ['created_by', 'decided_by'])
    const html = text(page(feedFrom([row({ change_status: 'approved', decided_by: 'u_omar' })], lines, people)))
    expect(html).toContain('Approved by Omar · by Sam (acting)')
  })
  it('knows the viewer\'s own change by Person id, not by name', () => {
    const feed = feedFrom([row({})], lines, { C1: { created_by: tara } })
    expect(text(page(feed, 'u_tara'))).toContain('You')
    // another Tara is not "You"
    expect(text(page(feed, 'u_tara2'))).not.toMatch(/\bYou\b/)
  })
  it('keeps the mark on "You": while Sam acts as Tara, Tara\'s page says Sam made it (staging, 03-Dec-2026)', () => {
    const feed = feedFrom([row({})], lines, { C1: { created_by: { ...tara, acting: { tester: sam } } } })
    expect(text(page(feed, 'u_tara'))).toContain('You · by Sam (acting)')
  })
})

describe('a change to a total (#1509)', () => {
  it('shows as one entry naming the total and its lines, with the maker labelled by the platform (acting mark included)', () => {
    const B = 'T~ab12cd~Store=North/Floor=Ground%20floor'
    const feed = feedFrom([row({ row_id: 'x1', change_status: 'approved', change_batch: B }), row({ row_id: 'x2', change_status: 'approved', change_batch: B, subcategory_name: 'Kids Shirt' })], lines,
      { x1: { created_by: { ...tara, acting: { tester: sam } } }, x2: { created_by: { ...tara, acting: { tester: sam } } } })
    const html = text(page(feed))
    expect(html).toContain('Change to Store North · Floor Ground floor')
    expect(html).toContain('2 subcategories · one batch')
    expect(html).toContain('Tara · by Sam (acting)')
    // closed: its lines are not drawn until opened
    expect(html).not.toContain('Kids Shirt')
  })
})
