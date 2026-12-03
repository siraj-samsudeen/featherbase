// #1467: the Changes page's rows. Made-up people on the made-up chain: Selvi manages Lakeside (LKS), Bina heads
// Women and Girls at the Kerala stores, Kumar is RB.
import { describe, expect, it } from 'vitest'
import { can } from '../shared/can'
import type { ChangeRow } from '../shared/chainWrites'
import { madeUpChain } from '../shared/madeUpChain'
import { personOf } from '../shared/seat'
import type { RowPeople } from '../api'
import { entriesOf, feedFrom, feedKey, filtered, madeUpFeed, seenBy, type FeedLine } from './feed'

const row = (o: Partial<ChangeRow>): ChangeRow => ({ row_id: 'C', updated_at: '', created_at: '2026-11-26T10:00:00Z', run_id: 'r', store_code: '9001', subcategory_name: 'Kids Jean', change_scope: 'month',
  change_method: 'set_value', change_percent: null, set_value_before_tax: 80000, engine_value_before_tax: 100000, changed_value_before_tax: 80000, explanation: 'Stock is late',
  change_status: 'sent', created_by: 'u_tara', proposed_by_role: 'Team Leader', decided_by: null, decision_note: null, replaces_change: null, ...o })
// who is named on each row, as POST /api/row_people answers (#1498): Tara made the changes, Omar decided them
const tara = { id: 'u_tara', name: 'Tara', can_open: true }, omar = { id: 'u_omar', name: 'Omar', can_open: true }
const people = (ids: string[]): RowPeople => Object.fromEntries(ids.map(id => [id, { created_by: id === 'b' ? omar : tara, decided_by: omar }]))
const lines = new Map<string, FeedLine>([[feedKey('r', '9001', 'Kids Jean'), { rowId: 'L1', store: 'North', storeName: 'North Gate', section: 'Kids', category: 'Kids Bottom', at: { store: 'North', section: 'N-Kids', head: 'E3' } }]])

describe('the Changes feed (#1467)', () => {
  it('lists every change that stands or waits, newest first, with who, when, the line, from what to what, and why', () => {
    const feed = feedFrom([
      row({ row_id: 'a', created_at: '2026-11-25T09:00:00Z' }),
      row({ row_id: 'b', created_at: '2026-11-27T09:00:00Z', change_status: 'approved', created_by: 'u_omar', proposed_by_role: 'Store Manager', reasons: [{ reason_code: 'stock_short' }] } as Partial<ChangeRow>),
    ], lines, people(['a', 'b']))
    expect(feed.map(c => c.id)).toEqual(['b', 'a'])
    expect(feed[0]).toMatchObject({ by: 'Omar', role: 'Store Manager', at: '2026-11-27T09:00:00Z', subcategory: 'Kids Jean', store: 'North', storeName: 'North Gate', section: 'Kids', lineRowId: 'L1',
      from: 100000, to: 80000, why: 'Stock is late', reasons: ['stock_short'], standing: 'final', line: { store: 'North', section: 'N-Kids', head: 'E3' } })
    expect(feed[1]).toMatchObject({ by: 'Tara', role: 'Team Leader', standing: 'waiting' })
  })
  it('names who made a change and who decided it by Person, with the label the platform gives them (#1498)', () => {
    const marked = { ...tara, acting: { tester: { id: 'u_sam', name: 'Sam', can_open: true } } }
    const [c] = feedFrom([row({ row_id: 'a', change_status: 'approved', decided_by: 'u_omar' })], lines, { a: { created_by: marked, decided_by: omar } })
    expect(c).toMatchObject({ by: 'Tara', byId: 'u_tara', byPerson: marked, decidedBy: 'Omar', decidedByPerson: omar })
  })
  it('says where each stands: waiting, final, approved, replaced by the Store Manager\'s number, or sent back; a withdrawn one is gone', () => {
    const standing = (o: Partial<ChangeRow>) => feedFrom([row(o)], lines)[0]?.standing ?? null
    expect(standing({ change_status: 'sent' })).toBe('waiting')
    expect(standing({ change_status: 'approved' })).toBe('final')
    expect(standing({ change_status: 'approved', decided_by: 'u_omar' })).toBe('approved')
    expect(standing({ change_status: 'replaced', decided_by: 'u_omar' })).toBe('replaced')
    expect(standing({ change_status: 'rejected', decided_by: 'u_omar', decision_note: 'No' })).toBe('sent_back')
    // its sender's own next change replaced it, or they took it back, or it was never sent
    for (const change_status of ['replaced', 'withdrawn', 'draft']) expect(standing({ change_status })).toBeNull()
  })
  it('still shows a change whose line is not in the Run\'s copy, by its own row; nobody may ask about it but RB and its store\'s people', () => {
    const [c] = feedFrom([row({ subcategory_name: 'Gone' })], lines)
    expect(c).toMatchObject({ subcategory: 'Gone', lineRowId: null, line: { store: '9001', section: null, head: null } })
  })
  it('filters to the waiting ones, or to what now stands', () => {
    const feed = feedFrom([row({ row_id: 'a' }), row({ row_id: 'b', change_status: 'approved' }), row({ row_id: 'c', change_status: 'approved', decided_by: 'u_omar' }), row({ row_id: 'd', change_status: 'rejected', decided_by: 'u_omar' })], lines)
    expect(filtered(feed, 'all')).toHaveLength(4)
    expect(filtered(feed, 'waiting').map(c => c.id)).toEqual(['a'])
    expect(filtered(feed, 'final').map(c => c.id).sort()).toEqual(['b', 'c'])
  })

  describe('on the made-up chain: who sees whose', () => {
    const chain = madeUpChain(), { changes, questions } = madeUpFeed(chain)
    const person = (id: string) => personOf(chain.people.find(p => p.id === id)!)
    const selvi = person('made-up-selvi'), bina = person('made-up-bina'), kumar = person('made-up-kumar')
    it('RB sees every change', () => {
      expect(seenBy(kumar, changes)).toHaveLength(changes.length)
      expect(new Set(changes.map(c => c.role))).toEqual(new Set(['Team Leader', 'Floor Manager', 'Department Manager', 'Store Manager', 'Category Head', 'Chief Executive']))
    })
    it('a Store Manager sees their store\'s, a category head\'s and RB\'s there included, and no other store\'s', () => {
      const seen = seenBy(selvi, changes)
      expect(seen.every(c => c.store === 'LKS')).toBe(true)
      expect(seen).toHaveLength(changes.filter(c => c.store === 'LKS').length)
      for (const by of ['Selvi', 'Bina', 'Kumar', 'Farid', 'Deepa']) expect([by, seen.some(c => c.by === by)]).toEqual([by, true])
    })
    it('a category head sees their subcategories\', a Store Manager\'s there included, at every store of theirs', () => {
      const seen = seenBy(bina, changes)
      expect(seen.every(c => c.line.head === 'made-up-bina')).toBe(true)
      expect(seen.some(c => c.by === 'Selvi')).toBe(true)
      expect(new Set(seen.map(c => c.store)).size).toBeGreaterThan(1)
      // nothing of Men or Home, which are not hers
      expect(seen.some(c => c.by === 'Kumar' && c.section === 'Kitchen')).toBe(false)
    })
    it('lets each ask about the changes they see, and puts the question to the person who made the change', () => {
      for (const p of [selvi, bina, kumar]) expect(seenBy(p, changes).every(c => can(p, 'ask', c.line))).toBe(true)
      for (const q of questions) expect(changes.find(c => c.id === q.change)!.by).toBe(q.askedOf)
    })
  })
})

// #1509: a change to a total is one entry, opening to its lines
describe('a change to a total on the Changes page (#1509)', () => {
  const B = 'T~ab12cd~Store=North'
  const feed = feedFrom([
    row({ row_id: 'x1', change_status: 'approved', created_by: 'u_omar', proposed_by_role: 'Store Manager', change_batch: B, created_at: '2026-12-02T09:00:01Z', engine_value_before_tax: 100000, changed_value_before_tax: 95000 }),
    row({ row_id: 'x2', change_status: 'approved', created_by: 'u_omar', proposed_by_role: 'Store Manager', change_batch: B, created_at: '2026-12-02T09:00:02Z', subcategory_name: 'Kids Shirt', engine_value_before_tax: 50000, changed_value_before_tax: 47500 }),
    row({ row_id: 'solo', created_at: '2026-12-01T09:00:00Z' }),
    // a day range's batch is not a total: its changes stay their own entries
    row({ row_id: 'day', created_at: '2026-11-30T09:00:00Z', change_batch: 'L1:2026-12-01:2026-12-03' }),
  ], lines, people(['x1', 'x2', 'solo', 'day']))
  it('folds the lines of one batch into one entry, its figures added up, newest first among the others', () => {
    const entries = entriesOf(feed)
    expect(entries.map(e => e.kind === 'batch' ? `batch:${e.changes.length}` : e.change.id)).toEqual(['batch:2', 'solo', 'day'])
    const b = entries[0]
    if (b.kind !== 'batch') throw new Error('not a batch')
    expect(b).toMatchObject({ batch: B, words: 'Store North', from: 150000, to: 142500, standing: 'final' })
    expect(b.first.by).toBe('Tara')
    expect(b.changes.map(c => c.id).sort()).toEqual(['x1', 'x2'])
  })
  it('counts a batch once in each filter', () => {
    expect(entriesOf(filtered(feed, 'final')).length).toBe(1)
  })
})
