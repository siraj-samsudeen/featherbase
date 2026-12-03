import { beforeEach, describe, expect, it, vi } from 'vitest'

// The landing page and the section switcher (#1419): a month holds ~19,000 lines across every store, so only the
// chosen store's lines are read whole. Since #1454 every copy is read through the scoped read (listCopy), so the
// store list is the stores of the person's own places: their lines of the month, one column each.
const api = vi.hoisted(() => ({ listCopy: vi.fn(), listReview: vi.fn(), listWhere: vi.fn(), readOp: vi.fn(), getRow: vi.fn(), saveRow: vi.fn(), rowPeople: vi.fn() }))
vi.mock('../api', () => api)
import { loadState, loadStore, orgsFor } from './live'
import { agreedNumber, type Answer } from '../shared/review'

const run = (id: string) => ({ run_id: id, purpose: 'official', origin_date: '2026-11-27', horizon_from: '2026-12-01', horizon_to: '2026-12-31' })
const line = (store: string, sub: string, fc: number) => ({ run_id: 'tn_dec', store_code: `${store}-code`, store_short_code: store, subcategory_code: sub, subcategory_name: sub, forecast_value_before_tax: fc })
const org = { store: 'BIG', region: null, storeManagers: [], storeManagerIds: [], stores: {}, people: {},
  sections: [{ id: 'S1', name: 'Oils', floor: 'Ground', floorOrder: 1, teamLeaders: [] }], subcategories: { a: { section: 'S1' }, b: { section: 'S1' } } }
const rowsOf = (store: string, n: number) => Array.from({ length: n }, () => ({ store_short_code: store }))

describe('loadStore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // org_chart answers by store, each store asked getting the same chart here
    api.readOp.mockImplementation(async (_name: string, payload: { stores: { store: string }[] }) => Object.fromEntries(payload.stores.map(s => [s.store, org])))
    api.listWhere.mockResolvedValue([])
    api.listReview.mockResolvedValue([])
    api.listCopy.mockImplementation(async (table: string, fields: string[], filters: [string, string, unknown][]) => {
      if (table === 'forecasting.forecast_run') return [run('kl_dec'), run('tn_dec')]
      if (table !== 'forecasting.forecast_line_month') return []
      // the store count reads one column; the chosen store's read names it
      if (fields.length === 1) return [...rowsOf('BIG', 9), ...rowsOf('SMALL', 4), { store_short_code: null }]
      const store = filters.find(f => f[0] === 'store_short_code')?.[2]
      return [line(String(store), 'a', 100), line(String(store), 'b', 50)]
    })
  })

  it("lists the person's stores from their lines of the month and reads only the largest store's lines whole", async () => {
    const s = (await loadStore())!
    expect(api.listCopy).toHaveBeenCalledWith('forecasting.forecast_line_month', ['store_short_code'], [['run_id', 'in', ['kl_dec', 'tn_dec']]])
    expect(s.stores).toEqual(['BIG', 'SMALL'])
    expect(s.store).toBe('BIG')
    const whole = api.listCopy.mock.calls.filter(c => c[0] === 'forecasting.forecast_line_month' && c[1].length > 1)
    expect(whole).toHaveLength(1)
    expect(whole[0][2]).toEqual([['store_short_code', '=', 'BIG'], ['run_id', 'in', ['kl_dec', 'tn_dec']]])
    expect(s.sections).toMatchObject([{ section: 'Oils', subcategories: 2, fc: 150 }])
    // nothing reads a copy around the scoped read, the Runs included
    expect(api.listWhere.mock.calls.filter(c => String(c[0]).startsWith('forecasting.'))).toEqual([])
  })

  it('reads the store named when the month has it', async () => {
    await loadStore('SMALL')
    expect(api.listCopy.mock.calls.find(c => c[0] === 'forecasting.forecast_line_month' && c[1].length > 1)![2][0]).toEqual(['store_short_code', '=', 'SMALL'])
  })
})

// TASK-00017: the org_chart read takes at most 500 stores, so a longer list goes in steps of 500
describe('orgsFor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.readOp.mockImplementation(async (_name: string, payload: { stores: { store: string }[] }) => Object.fromEntries(payload.stores.map(s => [s.store, { ...org, store: s.store }])))
  })
  const stores = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)
  const sizes = () => api.readOp.mock.calls.map(c => (c[1] as { stores: unknown[] }).stores.length)
  for (const [n, steps] of [[1, [1]], [200, [200]], [500, [500]], [700, [500, 200]], [1200, [500, 500, 200]]] as const)
    it(`asks for ${n} stores in reads of ${steps.join(' + ')}`, async () => {
      const asked = stores(`N${n}X`, n)
      const charts = await Promise.all(orgsFor(asked.map(store => ({ store }))))
      expect(sizes()).toEqual(steps)
      expect(charts.map(c => c.store)).toEqual(asked)
    })
})

// #1511: the Team Leader's answer shows what the Store Manager decided on the change it sent
describe('loadState', () => {
  const RUN = { ...run('kl_dec'), run_id: 'kl_dec' }
  const lines = ['Capri', 'Swim', 'Jean', 'Shorts', 'Tops'].map(name => ({ name, fc: 100_000 })) as unknown as Parameters<typeof loadState>[3]
  const review = (sub: string, change: string | null) => ({ row_id: `r-${sub}`, run_id: 'kl_dec', subcategory_name: sub, answer: change ? 'change_proposed' : 'accepted',
    forecast_change: change, forecast_month: '2026-12-01', engine_value_before_tax: 100_000, updated_at: '2026-12-02T10:00:00Z' })
  const change = (id: string, sub: string, value: number, status: string, more: Record<string, unknown> = {}) => ({ row_id: id, subcategory_name: sub,
    changed_value_before_tax: value, set_value_before_tax: value, explanation: 'test', reasons: [], change_status: status, proposed_by_role: 'Team Leader',
    created_by: 'P-TL', decided_by: status === 'sent' ? null : 'P-SM', decision_note: null, replaces_change: null, created_at: '2026-12-02T10:00:00Z', ...more })
  const changes = [
    change('c-capri', 'Capri', 85_000, 'approved', { decided_at: '2026-12-03T09:00:00Z' }),
    change('c-swim', 'Swim', 120_000, 'replaced', { decided_at: '2026-12-03T09:00:00Z' }),
    // the Store Manager's own number in place of the Swim proposal
    change('c-swim-sm', 'Swim', 110_000, 'approved', { created_by: 'P-SM', proposed_by_role: 'Store Manager', decided_by: null, replaces_change: 'c-swim', created_at: '2026-12-03T09:00:00Z' }),
    change('c-jean', 'Jean', 90_000, 'rejected', { decision_note: 'Stock is coming', decided_at: '2026-12-03T09:00:00Z' }),
    change('c-shorts', 'Shorts', 95_000, 'sent'),
    // another person's approved change on a line this viewer only accepted
    change('c-tops', 'Tops', 130_000, 'approved', { created_by: 'P-OTHER', decided_at: '2026-12-03T09:00:00Z' }),
  ]
  beforeEach(() => {
    vi.clearAllMocks()
    api.listReview.mockImplementation(async (table: string, _fields: string[], filters: [string, string, unknown][]) => {
      if (table === 'forecasting.forecast_line_review') return [review('Capri', 'c-capri'), review('Swim', 'c-swim'), review('Jean', 'c-jean'), review('Shorts', 'c-shorts'), review('Tops', null)]
      if (table === 'forecasting.forecast_change') {
        const status = filters.find(f => f[0] === 'change_status')?.[2]
        return changes.filter(c => (Array.isArray(status) ? status.includes(c.change_status) : c.change_status === status))
      }
      return []
    })
    api.getRow.mockImplementation(async (_t: string, id: string) => changes.find(c => c.row_id === id))
    api.rowPeople.mockResolvedValue({ 'c-capri': { decided_by: { id: 'P-SM', name: 'Zainulabudeen K S' } }, 'c-swim': { decided_by: { id: 'P-SM', name: 'Zainulabudeen K S' } }, 'c-jean': { decided_by: { id: 'P-SM', name: 'Zainulabudeen K S' } } })
  })

  it("carries the Store Manager's decision on each change the viewer sent", async () => {
    const { answers } = await loadState(RUN as never, 'ATK-code', 'P-TL', lines)
    expect(answers.Capri).toMatchObject({ status: 'change_proposed', value: 85_000, decision: { state: 'approved', by: 'Zainulabudeen K S' } })
    expect(answers.Swim).toMatchObject({ status: 'change_proposed', value: 120_000, decision: { state: 'replaced', by: 'Zainulabudeen K S', value: 110_000 } })
    expect(answers.Jean).toMatchObject({ status: 'change_proposed', value: 90_000, decision: { state: 'sent_back', by: 'Zainulabudeen K S', note: 'Stock is coming' } })
    expect(answers.Shorts.decision).toBeUndefined()
    expect(answers.Tops).toMatchObject({ status: 'accepted' })
  })

  it("still shows the decisions when who decided, or the Store Manager's own number, cannot be read", async () => {
    api.rowPeople.mockRejectedValue(new Error('no'))
    const base = api.listReview.getMockImplementation()!
    api.listReview.mockImplementation(async (table: string, ...rest: unknown[]) => (table === 'forecasting.forecast_change' ? Promise.reject(new Error('no')) : base(table, ...rest)))
    const { answers } = await loadState(RUN as never, 'ATK-code', 'P-TL', lines)
    expect(answers.Capri.decision).toEqual({ state: 'approved' })
    expect(answers.Swim.decision).toEqual({ state: 'replaced' })
  })
})

describe('agreedNumber', () => {
  const a = (value: number, decision?: Answer['decision']): Answer => ({ status: 'change_proposed', value, reasons: [], note: '', ...(decision ? { decision } : {}) })
  it.each([
    ['a change waiting', a(85_000), 85_000],
    ['an approved change', a(85_000, { state: 'approved' }), 85_000],
    ['a change replaced by the Store Manager', a(120_000, { state: 'replaced', value: 110_000 }), 110_000],
    ['a replaced change whose number cannot be read', a(120_000, { state: 'replaced' }), 120_000],
    ['a change sent back', a(90_000, { state: 'sent_back', note: 'x' }), 100_000],
    ['an accepted line', { status: 'accepted', value: null, reasons: [], note: '' } as Answer, 100_000],
    ['an unanswered line', undefined, 100_000],
  ] as const)('%s', (_name, answer, want) => expect(agreedNumber(100_000, answer)).toBe(want))
})
