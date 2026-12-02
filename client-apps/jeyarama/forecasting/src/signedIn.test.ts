import { describe, expect, it } from 'vitest'
import { signedIn } from './signedIn'

type Row = Record<string, unknown>
// made-up: psn_a signs in and is employee E1 (current) and E0 (left); E1 is a Director at head office; E2 is the
// Managing Director; E3 was a Director whose job ended; E4 holds a Director job but has left
const TABLES: Record<string, Row[]> = {
  Employee: [
    { row_id: 'E0', name: 'Asha', person: 'psn_a', status: 'Left' },
    { row_id: 'E1', name: 'Asha', person: 'psn_a', status: 'Current' },
    { row_id: 'E2', name: 'Kumar', person: 'psn_k', status: 'Current' },
    { row_id: 'E3', name: 'Lena', person: 'psn_l', status: 'Current' },
    { row_id: 'E4', name: 'Omar', person: 'psn_o', status: 'Left' },
    { row_id: 'E5', name: 'Ravi', person: 'psn_r', status: 'Current' },
    { row_id: 'E6', name: 'Lena', person: 'psn_c', status: 'Current' },
  ],
  'Job Assignment': [
    { employee: 'E1', job: 'Director', starts_on: '2024-01-01', ends_on: null },
    { employee: 'E2', job: 'Managing Director', starts_on: '2024-01-01', ends_on: null },
    { employee: 'E3', job: 'Director', starts_on: '2024-01-01', ends_on: '2026-11-27' },
    { employee: 'E4', job: 'Director', starts_on: '2024-01-01', ends_on: null },
    { employee: 'E5', job: 'Store Manager', site: 'LKS', starts_on: '2024-01-01', ends_on: null },
    { employee: 'E3', job: 'Store Manager', starts_on: '2024-01-01', ends_on: '2026-11-27' },
    { employee: 'E6', job: 'Chief Operating Officer', starts_on: '2024-01-01', ends_on: null },
  ],
}
let running = 0
const base = {
  list: async (table: string, args: { filters?: [string, string, unknown][]; limit_start?: number; limit_page_length?: number }) => {
    if (running++) throw new Error('Base Table helpers must be awaited one at a time')
    await new Promise(r => setTimeout(r, 0))
    running--
    const start = args.limit_start ?? 0
    return (TABLES[table] ?? []).filter(r => (args.filters ?? []).every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v))).slice(start, start + (args.limit_page_length ?? 20))
  },
}

describe('who is signed in, on the org chart (#1438)', () => {
  it('passes the signed-in person and their roles from the read to the org chart', async () => {
    const { reads } = await import('./server')
    expect(await reads.signed_in({ user: 'psn_x', roles: ['System Manager'], baseTables: base })).toMatchObject({ admin: true, orgChart: true })
    expect(await reads.signed_in({ user: 'psn_a', baseTables: base })).toMatchObject({ admin: false, employees: ['E1'] })
  })

  it("finds the person's current Employee rows by their Person, and their own Chief Executive job today", async () => {
    expect(await signedIn(base, 'psn_a', [], '2026-11-28')).toEqual({ id: 'psn_a', admin: false, orgChart: true, employees: ['E1'], chiefs: [{ id: 'E1', name: 'Asha', job: 'Director' }], decides: false,
      person: { employees: ['E1'], jobs: [{ role: 'Chief Executive', area: 'every store' }] }, names: ['Asha'], changes: true })
  })

  it('gives a Store Manager no Chief Executive job, and someone with no Employee row nothing', async () => {
    // a Store Manager today decides sent changes (Approvals in the sidebar); nobody else does
    expect(await signedIn(base, 'psn_r', [], '2026-11-28')).toEqual({ id: 'psn_r', admin: false, orgChart: true, employees: ['E5'], chiefs: [], decides: true,
      person: { employees: ['E5'], jobs: [{ role: 'Store Manager', store: 'LKS', area: 'LKS' }] }, names: ['Ravi'], changes: true })
    expect(await signedIn(base, 'psn_nobody', [], '2026-11-28')).toEqual({ id: 'psn_nobody', admin: false, orgChart: true, employees: [], chiefs: [], decides: false, person: { employees: [], jobs: [] }, names: [], changes: false })
  })

  it('names the signed-in person by their Person id, so a page knows "me" by id (#1498)', async () => {
    expect((await signedIn(base, 'psn_a', [], '2026-11-28')).id).toBe('psn_a')
  })
  it('a Store Manager job that has ended decides nothing', async () => {
    expect((await signedIn(base, 'psn_l', [], '2026-11-28')).decides).toBe(false)
  })

  it("gives an administrator every Chief Executive today, the Managing Director first; not an ended job or a leaver's", async () => {
    const got = await signedIn(base, 'Administrator', [], '2026-11-28')
    expect(got.admin).toBe(true)
    expect(got.decides).toBe(true)
    expect(got.chiefs.map(c => c.id)).toEqual(['E2', 'E1', 'E6'])
    expect((await signedIn(base, 'psn_x', ['System Manager'], '2026-11-27')).chiefs.map(c => c.id)).toEqual(['E2', 'E1', 'E3', 'E6'])
  })

  it('knows no one on an instance without the org chart, but still knows an administrator', async () => {
    expect(await signedIn(undefined, 'psn_a', [], '2026-11-28')).toEqual({ id: 'psn_a', admin: false, orgChart: false, employees: [], chiefs: [], decides: false, person: { employees: [], jobs: [] }, names: [], changes: false })
    expect(await signedIn({ ...base, available: async () => false }, 'psn_a', ['System Manager'], '2026-11-28')).toEqual({ id: 'psn_a', admin: true, orgChart: false, employees: [], chiefs: [], decides: true, person: { employees: [], jobs: [] }, names: [], changes: true })
  })
})

// #1467: the signed-in person's jobs, as the one rule reads them (shared/can.ts). Made-up Lakeside (LKS): Girls and
// Boys are on the first floor, Sarees on the ground floor; the Kids department holds Girls and Boys.
describe("the signed-in person's jobs today (#1467)", () => {
  const T: Record<string, Row[]> = {
    Employee: [['E1', 'Devi', 'p_staff'], ['E2', 'Asha', 'p_tl'], ['E3', 'Farid', 'p_fm'], ['E4', 'Deepa', 'p_dm'], ['E5', 'Selvi', 'p_sm'], ['E6', 'Bina', 'p_head'], ['E7', 'Kumar', 'p_rb'], ['E8', 'Nila', 'p_loose']]
      .map(([row_id, name, person]) => ({ row_id, name, person, status: 'Current' })),
    Section: [
      { row_id: 'LKS-Girls', name: 'Girls', site: 'LKS', floor: 'LKS-1F', status: 'Active' }, { row_id: 'LKS-Boys', name: 'Boys', site: 'LKS', floor: 'LKS-1F', status: 'Active' },
      { row_id: 'LKS-Sarees', name: 'Sarees', site: 'LKS', floor: 'LKS-GF', status: 'Active' }, { row_id: 'LKS-Old', name: 'Old', site: 'LKS', floor: 'LKS-1F', status: 'Closed' },
      // another store's section on the same floor id never counts: the store on the job decides
      { row_id: 'HLV-Girls', name: 'Girls', site: 'HLV', floor: 'LKS-1F', status: 'Active' },
    ],
    'Job Assignment': [
      { employee: 'E1', job: 'Staff', site: 'LKS', section: 'LKS-Girls', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E2', job: 'Team Leader', site: 'LKS', section: 'LKS-Girls', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E3', job: 'Floor Manager', site: 'LKS', floor: 'LKS-1F', section: null, starts_on: '2026-01-01', ends_on: null },
      { employee: 'E4', job: 'Department Manager', site: 'LKS', section: null, starts_on: '2026-01-01', ends_on: null },
      { employee: 'E5', job: 'Store Manager', site: 'LKS', section: null, starts_on: '2026-01-01', ends_on: null },
      { employee: 'E7', job: 'Managing Director', site: 'HO', section: null, starts_on: '2026-01-01', ends_on: null },
      // section staff with no section, and a Team Leader of a closed section, cover nothing
      { employee: 'E8', job: 'Staff', site: 'LKS', section: null, starts_on: '2026-01-01', ends_on: null },
      { employee: 'E8', job: 'Team Leader', site: 'LKS', section: 'LKS-Old', starts_on: '2026-01-01', ends_on: null },
    ],
    Department: [{ row_id: 'D-Kids', store: 'LKS', manager: 'E4', starts_on: '2026-01-01', ends_on: null }, { row_id: 'D-Gone', store: 'LKS', manager: 'E4', starts_on: '2026-01-01', ends_on: '2026-10-31' }],
    'Department Section': [
      { store: 'LKS', department: 'D-Kids', section: 'LKS-Girls', starts_on: '2026-01-01', ends_on: null }, { store: 'LKS', department: 'D-Kids', section: 'LKS-Boys', starts_on: '2026-01-01', ends_on: null },
      { store: 'LKS', department: 'D-Kids', section: 'LKS-Sarees', starts_on: '2026-01-01', ends_on: '2026-11-01' }, { store: 'LKS', department: 'D-Gone', section: 'LKS-Sarees', starts_on: '2026-01-01', ends_on: null },
    ],
    'Merchandise Assignment': [
      { employee: 'E6', responsibility: 'Category head', operating_region: 'Kerala', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E6', responsibility: 'Subdivision head', operating_region: 'Tamil Nadu', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E6', responsibility: 'Division head', operating_region: 'Kerala', starts_on: '2026-01-01', ends_on: '2026-11-28' },
      { employee: 'E6', responsibility: 'Buyer', operating_region: 'Kerala', starts_on: '2026-01-01', ends_on: null },
    ],
  }
  let busy = 0
  const org = { list: async (table: string, args: { filters?: [string, string, unknown][] }) => {
    if (busy++) throw new Error('Base Table helpers must be awaited one at a time')
    await new Promise(r => setTimeout(r, 0)); busy--
    return (T[table] ?? []).filter(r => (args.filters ?? []).every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v)))
  } }
  const jobs = async (user: string, base: Parameters<typeof signedIn>[0] = org) => (await signedIn(base, user, [], '2026-11-28')).person.jobs

  it('gives everyone under the Store Manager the sections their job covers, at their own store', async () => {
    expect(await jobs('p_staff')).toEqual([{ role: 'Staff', store: 'LKS', sections: ['LKS-Girls'], area: 'LKS · Girls' }])
    expect(await jobs('p_tl')).toEqual([{ role: 'Team Leader', store: 'LKS', sections: ['LKS-Girls'], area: 'LKS · Girls' }])
    // a Floor Manager: the open sections of their floor at their store
    expect(await jobs('p_fm')).toEqual([{ role: 'Floor Manager', store: 'LKS', sections: ['LKS-Girls', 'LKS-Boys'], area: 'LKS · Girls, Boys' }])
    // a Department Manager: the sections linked today to the departments they manage today
    expect(await jobs('p_dm')).toEqual([{ role: 'Department Manager', store: 'LKS', sections: ['LKS-Girls', 'LKS-Boys'], area: 'LKS · Girls, Boys' }])
    expect(await jobs('p_loose')).toEqual([])
  })
  it('gives a Store Manager the store, a head their levels, and a Chief Executive job every store', async () => {
    expect(await jobs('p_sm')).toEqual([{ role: 'Store Manager', store: 'LKS', area: 'LKS' }])
    expect(await jobs('p_head')).toEqual([{ role: 'Category Head', area: 'Kerala' }, { role: 'Subdivision Head', area: 'Tamil Nadu' }])
    expect(await jobs('p_rb')).toEqual([{ role: 'Chief Executive', area: 'every store' }])
  })
  it('says who sees Changes and who decides: the people whose changes are final, and Store Managers', async () => {
    const flags = async (user: string) => (({ changes, decides }) => ({ changes, decides }))(await signedIn(org, user, [], '2026-11-28'))
    expect(await flags('p_tl')).toEqual({ changes: false, decides: false })
    expect(await flags('p_dm')).toEqual({ changes: false, decides: false })
    expect(await flags('p_sm')).toEqual({ changes: true, decides: true })
    expect(await flags('p_head')).toEqual({ changes: true, decides: false })
    expect(await flags('p_rb')).toEqual({ changes: true, decides: false })
  })
  it('gives a Department Manager no section where the instance has no departments to read', async () => {
    expect(await jobs('p_dm', { ...org, available: async (table: string) => !table.startsWith('Department') })).toEqual([])
  })
})
