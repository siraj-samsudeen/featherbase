// The Changes page's rows (#1467): every change on the month's lines, final or waiting, as the people whose changes
// are final see each other's, and the questions asked about them. Pure: the page reads the rows (the platform keeps
// each reader to their own places), this file shapes them. No React and no fetching.
import type { RowPeople, RowPerson } from '../api'
import { rolesOn, type LineAt, type Person } from '../shared/can'
import type { Chain } from '../shared/chainData'
import type { ChangeRow } from '../shared/chainWrites'
import { hash } from '../shared/madeUpChain'
import { parseBatch, totalWords } from '../shared/totals'

/** Where a change stands: waiting for the Store Manager; final (made by someone whose change is final, or approved
 *  by the Store Manager, as sent or with their own number); or sent back. */
export type Standing = 'waiting' | 'final' | 'approved' | 'replaced' | 'sent_back'
export interface FeedChange {
  id: string
  /** The line, as the change Tables key it (Run, plant code, subcategory), and its row in the Run's copy. */
  runId: string; storeCode: string; subcategory: string; category: string; lineRowId: string | null
  /** Its store (site code and name) and section, as people read them. */
  store: string; storeName: string; section: string
  /** Who made it, by name; on a real Run also their Person id and the platform's label for them (#1498). The made-up
   *  chain has no Person ids, so it names people by name only. */
  by: string; byId?: string; byPerson?: RowPerson; role: string
  /** When it was made (ISO). */
  at: string
  /** Feather Forecast, and what the change makes the month. */
  from: number; to: number
  reasons: string[]; why: string
  standing: Standing
  /** Who decided it (approved, replaced or sent back), by name and on a real Run as labelled, and their note when they sent it back. */
  decidedBy: string | null; decidedByPerson?: RowPerson; note: string | null
  /** Where the line sits, for the rule (shared/can.ts): whether the viewer may ask about it. */
  line: LineAt
  /** #1509: the change to a total it is one line of (shared/totals.ts). */
  batch?: string
}
/** A question about a change: who asked it and who it is put to by name, and on a real Run by Person id and label
 *  (#1498); the answer likewise. */
export interface FeedQuestion {
  id: string; change: string; text: string; askedBy: string; askedOf: string; askedAt: string
  askedById?: string; askedOfId?: string; askedByPerson?: RowPerson; askedOfPerson?: RowPerson
  answer: { text: string; by: string; byId?: string; byPerson?: RowPerson } | null
}

/** A line as the feed needs it: its row, where it sits, and its names. */
export interface FeedLine { rowId: string; store: string; storeName: string; section: string; category: string; at: LineAt }
export const feedKey = (runId: unknown, storeCode: unknown, subcategory: unknown) => `${String(runId)}\u0000${String(storeCode)}\u0000${String(subcategory)}`

const STANDING: Record<string, (r: ChangeRow) => Standing | null> = {
  sent: () => 'waiting',
  approved: r => (r.decided_by ? 'approved' : 'final'),
  rejected: () => 'sent_back',
  // replaced by the Store Manager's own number (their number is its own row); one its sender replaced is gone
  replaced: r => (r.decided_by ? 'replaced' : null),
}

/** The feed, newest first: every change that stands or waits. Withdrawn changes and ones their sender replaced are
 *  gone; a change whose line is not among `lines` still shows, by the names its own row carries. `people`: who is
 *  named on each row (created_by, decided_by), as POST /api/row_people answers (#1498). */
export function feedFrom(rows: (ChangeRow & { category_name?: string | null; reasons?: { reason_code: string }[] })[], lines: Map<string, FeedLine>, people: RowPeople = {}): FeedChange[] {
  const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v))
  return rows.flatMap((r): FeedChange[] => {
    const standing = STANDING[r.change_status]?.(r)
    if (!standing) return []
    const l = lines.get(feedKey(r.run_id, r.store_code, r.subcategory_name))
    const by = people[r.row_id]?.created_by, decider = r.decided_by ? people[r.row_id]?.decided_by : undefined
    return [{ id: r.row_id, runId: r.run_id, storeCode: r.store_code, subcategory: r.subcategory_name, category: l?.category ?? String(r.category_name ?? ''), lineRowId: l?.rowId ?? null,
      store: l?.store ?? r.store_code, storeName: l?.storeName ?? '', section: l?.section ?? '', by: by?.name ?? 'Unknown person', byId: r.created_by, ...(by ? { byPerson: by } : {}), role: String(r.proposed_by_role ?? ''), at: String(r.created_at ?? ''),
      from: num(r.engine_value_before_tax), to: num(r.changed_value_before_tax), reasons: (r.reasons ?? []).map(x => x.reason_code), why: r.explanation, standing,
      decidedBy: r.decided_by ? decider?.name ?? 'Unknown person' : null, ...(decider ? { decidedByPerson: decider } : {}), note: r.decision_note, line: l?.at ?? { store: r.store_code, section: null, head: null },
      ...(parseBatch(r.change_batch) ? { batch: r.change_batch! } : {}) }]
  }).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
}

/** One entry of the Changes page: a change, or a change to a total (#1509) with its lines. A batch's figures are its
 *  lines' added up; its maker, reasons, comment and standing are its first line's (one reason set covers it). */
export type Entry = { kind: 'one'; change: FeedChange }
  | { kind: 'batch'; batch: string; words: string; changes: FeedChange[]; first: FeedChange; from: number; to: number; standing: Standing }
export function entriesOf(changes: FeedChange[]): Entry[] {
  const out: Entry[] = [], at = new Map<string, Extract<Entry, { kind: 'batch' }>>()
  for (const c of changes) {
    if (!c.batch) { out.push({ kind: 'one', change: c }); continue }
    const e = at.get(c.batch)
    if (e) { e.changes.push(c); e.from += c.from; e.to += c.to; continue }
    const made: Extract<Entry, { kind: 'batch' }> = { kind: 'batch', batch: c.batch, words: totalWords(parseBatch(c.batch)!.path), changes: [c], first: c, from: c.from, to: c.to, standing: c.standing }
    at.set(c.batch, made); out.push(made)
  }
  return out
}

/** The changes a person sees where the page itself must choose (the made-up chain, or an administrator viewing as
 *  someone): those on the lines they cover. RB covers every line; a Store Manager their store's, a category head's
 *  changes there included; a head their subcategories', a Store Manager's changes there included. */
export const seenBy = (person: Person | null, changes: FeedChange[]): FeedChange[] => (person ? changes.filter(c => rolesOn(person, c.line).length > 0) : changes)

export const STANDING_WORDS: Record<Standing, string> = { waiting: 'Waiting for approval', final: 'Final', approved: 'Approved', replaced: 'Replaced', sent_back: 'Sent back' }
export type Filter = 'all' | 'waiting' | 'final'
export const FILTERS: { id: Filter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'waiting', label: 'Waiting for approval' }, { id: 'final', label: 'Final' }]
/** A filter's changes: waiting, or everything that now stands as the line's number. */
export const filtered = (changes: FeedChange[], f: Filter): FeedChange[] =>
  f === 'all' ? changes : f === 'waiting' ? changes.filter(c => c.standing === 'waiting') : changes.filter(c => c.standing === 'final' || c.standing === 'approved')

// ---- MADE-UP DATA: the feed on the made-up chain (no real store, person or figure) --------------------------------
const MADE_UP_WHY = ['Wedding season orders are in; the counter is already taking bookings.', 'The supplier confirmed half the range only.', 'A new display bay opens on 05-Dec.',
  'Prices drop 10% from 01-Dec.', 'Last December had a one-day sale that will not repeat.', 'School reopening pushes this up every year.']
const MADE_UP_REASONS = [['customers_asking'], ['stock_short'], ['display_space'], ['price_changed'], ['last_month_one_off'], ['event_or_festival']]

/** The made-up chain's changes: its proposals waiting with Store Managers, and final changes by Selvi (Store Manager, Lakeside), Bina (category head) and Kumar
 *  (RB); with two questions, one answered. */
export function madeUpFeed(chain: Chain): { changes: FeedChange[]; questions: FeedQuestion[] } {
  const byRow = new Map(chain.lines.map(l => [l.rowId, l]))
  const of = (rowId: string) => {
    const l = byRow.get(rowId)!
    return { runId: l.runId ?? 'made_up', storeCode: l.storeCode ?? l.store, subcategory: l.name, category: l.category, lineRowId: l.rowId, store: l.store, storeName: l.storeName, section: l.section,
      line: { store: l.store, section: l.sectionId ?? null, head: l.headId ?? null } as LineAt, from: l.fc }
  }
  const sent = chain.proposals.map((p, i): FeedChange => ({ ...of(p.line), id: p.id, by: p.by, role: p.role,
    at: `${p.sentOn}T${String(9 + (i % 8)).padStart(2, '0')}:${String((i * 17) % 60).padStart(2, '0')}:00+05:30`, to: p.proposed, reasons: p.reasons, why: p.note,
    standing: p.state === 'waiting' ? 'waiting' : p.state === 'approved' ? 'approved' : 'sent_back', decidedBy: p.state === 'waiting' ? null : 'Selvi', note: p.backReason ?? null }))
  const taken = new Set(chain.proposals.map(p => p.line))
  const pick = (test: (l: Chain['lines'][number]) => boolean, n: number) => chain.lines.filter(l => !taken.has(l.rowId) && l.fc > 150000 && test(l)).sort((a, b) => hash(a.rowId) - hash(b.rowId)).slice(0, n)
  const final = (lines: Chain['lines'], by: string, role: string, dayOf: number): FeedChange[] => lines.map((l, i) => {
    taken.add(l.rowId)
    const k = Math.floor(hash(`${l.rowId}|w`) * MADE_UP_WHY.length), up = [0, 2, 5].includes(k), pct = (6 + Math.round(hash(`${l.rowId}|fp`) * 18)) / 100
    return { ...of(l.rowId), id: `CHG-${by}-${i + 1}`, by, role, at: `2026-11-${String(dayOf + i).padStart(2, '0')}T${String(10 + i * 2).padStart(2, '0')}:${String((i * 23 + 5) % 60).padStart(2, '0')}:00+05:30`,
      to: Math.round(l.fc * (1 + (up ? pct : -pct)) / 1000) * 1000, reasons: MADE_UP_REASONS[k], why: MADE_UP_WHY[k], standing: 'final', decidedBy: null, note: null }
  })
  const selvi = final(pick(l => l.store === 'LKS' && l.subdivision === 'Men', 1).concat(pick(l => l.store === 'LKS' && l.subdivision === 'Girls', 1)), 'Selvi', 'Store Manager', 26)
  const bina = final([...pick(l => l.store === 'LKS' && l.headId === 'made-up-bina', 2), ...pick(l => l.store === 'HLV' && l.headId === 'made-up-bina', 1)], 'Bina', 'Category Head', 25)
  const kumar = final(pick(l => l.store === 'MRN', 1).concat(pick(l => l.store === 'LKS' && l.division === 'Home', 1)), 'Kumar', 'Chief Executive', 27)
  const changes = [...sent, ...selvi, ...bina, ...kumar].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const questions: FeedQuestion[] = [
    ...(bina[0] ? [{ id: 'Q-1', change: bina[0].id, text: 'This is one of my busiest sections. What is your number based on?', askedBy: 'Selvi', askedOf: 'Bina', askedAt: '2026-11-26T11:20:00+05:30',
      answer: { text: 'The buyer and I went through the December range line by line on 24-Nov; this is what the confirmed stock supports.', by: 'Bina' } }] : []),
    ...(selvi[1] ? [{ id: 'Q-2', change: selvi[1].id, text: 'What is this number based on? My plan for the category has it closer to Feather Forecast.', askedBy: 'Bina', askedOf: 'Selvi', askedAt: '2026-11-27T15:05:00+05:30', answer: null }] : []),
  ]
  return { changes, questions }
}
