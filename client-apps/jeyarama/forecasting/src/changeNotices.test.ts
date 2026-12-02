// #1510 (Siraj, 02-Dec-2026): when a Store Manager, a category head or RB changes a forecast, the other party is told.
// No approval. One notice per batch, never one per line; Withdraw tells the same people; never the person who made it.
import { describe, expect, it } from 'vitest'
import { afterSave, type SavedContext } from './server'

// ATK (store 9001): Meena is its Store Manager (two Store Managers share the name Meena elsewhere: people are by Person).
// Kurti (category CAT-K) is headed by Kavya; Kurti Long (C2) has its own head, Hari, the most specific row.
// Jeans (CAT-J) by Jai. Ravi is RB, the Chief Executive.
const ORG: Record<string, Record<string, unknown>[]> = {
  Site: [{ row_id: 'ATK', name: 'ATK', operating_region: 'R' }, { row_id: 'BLR', name: 'BLR', operating_region: 'R' }],
  Section: [], 'Store Floor': [], 'Section Subcategory': [],
  'Job Assignment': [{ employee: 'E_SM', job: 'Store Manager', site: 'ATK', starts_on: '2026-01-01', ends_on: null },
    { employee: 'E_SM2', job: 'Store Manager', site: 'BLR', starts_on: '2026-01-01', ends_on: null }],
  'Merchandise Assignment': [
    { employee: 'E_CH', responsibility: 'Category head', category: 'CAT-K', starts_on: '2026-01-01', ends_on: null },
    { employee: 'E_HARI', responsibility: 'Category head', subcategory: 'C2', starts_on: '2026-01-01', ends_on: null },
    { employee: 'E_JAI', responsibility: 'Category head', category: 'CAT-J', starts_on: '2026-01-01', ends_on: null }],
  Subcategory: [{ row_id: 'C1', category: 'CAT-K' }, { row_id: 'C2', category: 'CAT-K' }, { row_id: 'C3', category: 'CAT-J' }],
  Employee: [{ row_id: 'E_SM', name: 'Meena', person: 'u_meena', status: 'Current' }, { row_id: 'E_SM2', name: 'Meena', person: 'u_meena2', status: 'Current' },
    { row_id: 'E_CH', name: 'Kavya', person: 'u_kavya', status: 'Current' }, { row_id: 'E_HARI', name: 'Hari', person: 'u_hari', status: 'Current' },
    { row_id: 'E_JAI', name: 'Jai', person: 'u_jai', status: 'Current' }, { row_id: 'E_RB', name: 'Ravi', person: 'u_rb', status: 'Current' }],
}
const matches = (r: Record<string, unknown>, filters: [string, string, unknown][] = []) =>
  filters.every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v))
const baseTables = { list: async (table: string, args: { filters?: [string, string, unknown][] }) => (ORG[table] ?? []).filter(r => matches(r, args.filters)) }

const line = (code: string, name: string, category: string, engine: number, changed: number, extra: Record<string, unknown> = {}) => ({
  row_id: `chg-${code}`, run_id: 'r', store_code: '9001', store_short_code: 'ATK', division_name: 'Ladies', subdivision_name: 'Ethnic', category_name: category,
  subcategory_name: name, subcategory_code: code, change_scope: 'month', engine_value_before_tax: engine, changed_value_before_tax: changed,
  change_status: 'approved', explanation: 'Stock arrives late', reasons: [{ reason_code: 'late_stock' }], change_batch: null, ...extra })
const REASONS = [{ row_id: 'late_stock', reason_code: 'late_stock', label: 'Stock arriving late' }]

function run(user: string, role: string, row: Record<string, unknown>, { old, saved = [], undo }: { old?: Record<string, unknown>; saved?: Record<string, unknown>[]; undo?: boolean } = {}) {
  const sent: { person: string; subject: string; body: string; email?: boolean; path?: string; key?: string }[] = []
  const withRole = { ...row, proposed_by_role: role, created_by: old?.created_by ?? user }
  const ctx: SavedContext = { user, roles: ['Forecasting Member'], isNew: !old, row: withRole, old: old ? { ...withRole, ...old } : undefined,
    ...(undo ? { undo: { session: 'act_1' } } : {}),
    documents: { members: async () => [], list: async (table, args) => {
      if (table === 'forecasting.reason') return REASONS
      if (table === 'forecasting.forecast_line_month') return [{ store_short_code: 'ATK', store_code: '9001' }, { store_short_code: 'BLR', store_code: '9002' }].filter(r => matches(r, args.filters))
      if (table === 'forecasting.forecast_change') return [...saved, withRole].map(r => ({ ...r, created_by: withRole.created_by, proposed_by_role: role })).filter(r => matches(r, args.filters))
      return []
    } },
    baseTables,
    people: { notify: async (person, message, options) => { sent.push({ person, ...message, key: options?.key }) } } }
  return afterSave['forecasting.forecast_change'](ctx).then(() => sent)
}

describe('who is told of a forecast change', () => {
  it("a Store Manager's change tells the subcategory's category head, the most specific row winning, by Person", async () => {
    expect((await run('u_meena', 'Store Manager', line('C1', 'Kurti Short', 'Kurti', 100000, 80000))).map(n => n.person)).toEqual(['u_kavya'])
    expect((await run('u_meena', 'Store Manager', line('C2', 'Kurti Long', 'Kurti', 100000, 80000))).map(n => n.person)).toEqual(['u_hari'])
  })
  it("a category head's change, or RB's, tells the store's Store Manager by Person (not the other Meena)", async () => {
    expect((await run('u_kavya', 'Category Head', line('C1', 'Kurti Short', 'Kurti', 100000, 80000))).map(n => n.person)).toEqual(['u_meena'])
    expect((await run('u_rb', 'Chief Executive', line('C1', 'Kurti Short', 'Kurti', 100000, 80000))).map(n => n.person)).toEqual(['u_meena'])
  })
  it('a change sent for approval, by someone under the Store Manager, tells nobody here', async () => {
    expect(await run('u_tl', 'Team Leader', line('C1', 'Kurti Short', 'Kurti', 100000, 80000, { change_status: 'sent' }))).toEqual([])
  })
  it('never tells the person who made the change', async () => {
    // here Meena also heads Kurti: her own change tells her nobody
    const both = { ...ORG, 'Merchandise Assignment': [{ employee: 'E_SM', responsibility: 'Category head', category: 'CAT-K', starts_on: '2026-01-01', ends_on: null }] }
    const saved = ORG['Merchandise Assignment']
    ORG['Merchandise Assignment'] = both['Merchandise Assignment']
    try { expect(await run('u_meena', 'Store Manager', line('C1', 'Kurti Short', 'Kurti', 100000, 80000))).toEqual([]) }
    finally { ORG['Merchandise Assignment'] = saved }
  })
  it('a notice that cannot be worked out never stops the change: an org chart that cannot be read tells nobody', async () => {
    const list = baseTables.list
    baseTables.list = async () => { throw new Error('The org chart is down') }
    try { await expect(run('u_meena', 'Store Manager', line('C1', 'Kurti Short', 'Kurti', 1, 2))).resolves.toEqual([]) }
    finally { baseTables.list = list }
  })
  it("says who changed what, by how much against Feather Forecast, why, and links to the Changes page; bell only", async () => {
    const [n] = await run('u_meena', 'Store Manager', line('C1', 'Kurti Short', 'Kurti', 248000, 210000))
    expect(n).toMatchObject({ subject: 'Meena (Store Manager) changed Kurti Short at ATK: −₹38,000', email: false, path: '/forecasting/?view=changes', key: 'changed:chg-C1' })
    expect(n.body).toContain('Stock arriving late')
    expect(n.body).toContain('Stock arrives late')
  })
})

describe('a batch is one notice', () => {
  it("each line's save asks for one notice under the batch's key, counting the batch's lines saved so far", async () => {
    const first = line('C1', 'Kurti Short', 'Kurti', 300000, 285000, { change_batch: 'b1' })
    const second = line('C2', 'Kurti Long', 'Kurti', 200000, 190000, { change_batch: 'b1' })
    const sent = await run('u_rb', 'Chief Executive', second, { saved: [first] })
    expect(sent).toEqual([expect.objectContaining({ person: 'u_meena', key: 'changed:b1', subject: 'Ravi (RB) changed Kurti at ATK: −₹25,000 (2 subcategories)' })])
  })
  it("a Store Manager's batch tells each head once, of their own lines", async () => {
    const lines = [line('C1', 'Kurti Short', 'Kurti', 100000, 90000, { change_batch: 'b2' }), line('C2', 'Kurti Long', 'Kurti', 100000, 90000, { change_batch: 'b2' }),
      line('C3', 'Jeans Slim', 'Jeans', 100000, 90000, { change_batch: 'b2' })]
    const sent = await run('u_meena', 'Store Manager', lines[2], { saved: lines.slice(0, 2) })
    expect(sent.map(n => [n.person, n.subject])).toEqual([
      ['u_kavya', 'Meena (Store Manager) changed Kurti Short at ATK: −₹10,000'],
      ['u_hari', 'Meena (Store Manager) changed Kurti Long at ATK: −₹10,000'],
      ['u_jai', 'Meena (Store Manager) changed Jeans Slim at ATK: −₹10,000']])
    expect(new Set(sent.map(n => n.key))).toEqual(new Set(['changed:b2']))
  })
  it('a batch over several days of one subcategory counts its days', async () => {
    const days = [1, 2, 3].map(d => line('C1', 'Kurti Short', 'Kurti', 10000, 12000, { row_id: `d${d}`, change_scope: 'day', forecast_date: `2026-12-0${d}`, change_batch: 'b3' }))
    const [n] = await run('u_kavya', 'Category Head', days[2], { saved: days.slice(0, 2) })
    expect(n.subject).toBe('Kavya (Category Head) changed Kurti Short at ATK: +₹6,000 (3 days)')
  })
})

describe('withdraw', () => {
  it('a final change withdrawn by its maker tells the same people', async () => {
    const row = line('C1', 'Kurti Short', 'Kurti', 100000, 80000, { change_status: 'withdrawn' })
    const sent = await run('u_kavya', 'Category Head', row, { old: { change_status: 'approved' } })
    expect(sent).toEqual([expect.objectContaining({ person: 'u_meena', key: 'withdrew:chg-C1', subject: 'Kavya (Category Head) withdrew their change to Kurti Short at ATK' })])
  })
  it('a change revised by its maker (the new one replaces it, then it is withdrawn) tells only of the new one', async () => {
    const newer = line('C1', 'Kurti Short', 'Kurti', 100000, 70000, { row_id: 'chg-new', replaces_change: 'chg-C1' })
    const row = line('C1', 'Kurti Short', 'Kurti', 100000, 80000, { change_status: 'withdrawn' })
    expect(await run('u_kavya', 'Category Head', row, { old: { change_status: 'approved' }, saved: [newer] })).toEqual([])
  })
  it('a batch withdrawn tells once, counting its lines', async () => {
    const lines = [line('C1', 'Kurti Short', 'Kurti', 1, 1, { change_batch: 'b4', change_status: 'withdrawn' }), line('C2', 'Kurti Long', 'Kurti', 1, 1, { change_batch: 'b4', change_status: 'withdrawn' })]
    const sent = await run('u_rb', 'Chief Executive', lines[1], { old: { change_status: 'approved' }, saved: [lines[0]] })
    expect(sent).toEqual([expect.objectContaining({ person: 'u_meena', key: 'withdrew:b4', subject: 'Ravi (RB) withdrew their change to Kurti at ATK (2 subcategories)' })])
  })
  it('a decision on a sent change, and Act as Undo, tell nobody', async () => {
    expect(await run('u_meena', 'Team Leader', line('C1', 'Kurti Short', 'Kurti', 1, 1), { old: { change_status: 'sent', created_by: 'u_tl' } })).toEqual([])
    expect(await run('u_meena', 'Store Manager', line('C1', 'Kurti Short', 'Kurti', 1, 1, { retired_at: '2026-12-02' }), { undo: true })).toEqual([])
  })
})
