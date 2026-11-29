// #1466, View as made clear: the reads a tester asks as themself about the person they view. How many of a Table's
// rows the person reads, who is told the Table's total, the check of why, and the words a change is refused in.
import { describe, expect, vi } from 'vitest'
import { test } from './pg-test'
import { expectRefused, grantRole, makeTable, tableRef } from './fixtures'
import { CHECK_BUDGET_MS, type AccessCheck } from '../src/access-check'
import { assertPermission, assertDocPermission } from '../src/permissions'
import { viewAsReadOnly } from '../src/refusals'
import * as counts from '../src/table-counts'
import { runViewingAs } from '../src/view-as-context'
import type { ViewAsRows } from '../src/view-as-rows'
import { TESTER } from './view-as-app'
import { ROLE, VISITS, checkUrl, rowsUrl, viewAs, visitsWorld } from './view-as-rows-world'

describe('#1466 View as made clear: how many rows the person viewed reads', () => {
  test('not viewing as anyone: nothing is answered, and there is no check', async ({ admin, createUser }) => {
    const { asha } = await visitsWorld(admin, createUser)
    expect(await asha.get(rowsUrl())).toEqual({ reads: null, total: null, why: false })
    await expectRefused(asha.get(checkUrl()), 409, 'not viewing as anyone')
    // and someone who is no tester at all is answered the same nothing
    const nobody = await createUser({})
    expect(await nobody.get(rowsUrl())).toEqual({ reads: null, total: null, why: false })
  })

  test('the question is the tester\'s own: it is answered while every other read runs as the person', async ({ admin, createUser }) => {
    const { asha, meena } = await visitsWorld(admin, createUser)
    await viewAs(asha, meena)
    expect((await asha.get<{ row_id: string }>('/api/whoami')).row_id).toBe(meena.user)
    expect(await asha.get(rowsUrl())).toEqual({ reads: 2, total: 5, why: true })
    // by the Table's address too
    expect(await asha.get('/api/view_as/rows?table=vendor-visits')).toEqual({ reads: 2, total: 5, why: true })
  })

  test('a tester who reads every row of the Table themself is told its total, without being led to the check', async ({ admin, createUser }) => {
    const { priya, meena } = await visitsWorld(admin, createUser)
    await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Visits Reader' } })
    await grantRole(admin, { role: 'Visits Reader', table: VISITS.name, can_read: true })
    await admin.put(`${VISITS.defUrl}/row_rule`, { row_rule: { kind: 'own', whole_for: ['Visits Reader'] } })
    const whole = await createUser({ roles: [TESTER, 'Visits Reader'], fullName: 'Whole Reader' })
    await viewAs(whole, meena)
    expect(await whole.get(rowsUrl())).toEqual({ reads: 2, total: 5, why: false })
    // one who reads only some of them is not: the total would tell them of rows they cannot read
    const some = await createUser({ roles: [TESTER, ROLE], fullName: 'Some Reader' })
    await some.post(VISITS.url, { row_id: 'visit-6', note: 'secret-note' })
    await viewAs(some, meena)
    expect(await some.get(rowsUrl())).toEqual({ reads: 2, total: null, why: false })
    await viewAs(priya, meena)
    expect(await priya.get(rowsUrl())).toEqual({ reads: 2, total: null, why: false })
  })

  test('a Table the person may not read, a view, a Sub-table and a Settings Table have no count', async ({ admin, createUser }) => {
    const { asha, meena } = await visitsWorld(admin, createUser)
    await makeTable(admin, { name: 'Vr Closed', row_rule: { kind: 'all' }, columns: ['title'] })
    await admin.post('/api/table_def', { name: 'Vr Recent Visits', kind: 'view', view_of: VISITS.name, view_filters: [['note', '=', 'secret-note']] })
    await makeTable(admin, { name: 'Vr Items', kind: 'sub_table', columns: ['what'] })
    await makeTable(admin, { name: 'Vr Settings', kind: 'settings', row_rule: { kind: 'all' }, columns: ['opening_hour'] })
    await viewAs(asha, meena)
    // no grant reaches Meena on it: the list says so itself, and no total is told with it
    expect(await asha.get(rowsUrl('Vr Closed'))).toEqual({ reads: null, total: null, why: true })
    for (const table of ['Vr Recent Visits', 'Vr Items', 'Vr Settings']) expect(await asha.get(rowsUrl(table)), table).toEqual({ reads: null, total: null, why: false })
    await expectRefused(asha.get(rowsUrl('No Such Table')), 404)
  })

  test('the counts share the check\'s one length of time, and a slow one is not told', async ({ admin, createUser }) => {
    const { asha, meena } = await visitsWorld(admin, createUser)
    const staff = await createUser({ roles: [TESTER, ROLE], fullName: 'Staff Tester' })
    await viewAs(asha, meena)
    await viewAs(staff, meena)
    const given: number[] = []
    const slow = vi.spyOn(counts, 'withinTime').mockImplementation(async (_query, ms) => {
      given.push(ms)
      await new Promise((done) => setTimeout(done, 200))
      return null
    })
    try {
      expect(await asha.get<ViewAsRows>(rowsUrl())).toEqual({ reads: null, total: null, why: true })
      // the person's rows and the Table's total; a tester who is no System Manager has their own rows counted too
      expect(given).toHaveLength(2)
      expect(await staff.get<ViewAsRows>(rowsUrl())).toEqual({ reads: null, total: null, why: false })
      expect(given).toHaveLength(5)
      for (const ms of given) expect(ms).toBeLessThanOrEqual(CHECK_BUDGET_MS)
    } finally { slow.mockRestore() }
  })

  test('a count that fails for a real reason is not passed off as "may not read"', async ({ admin, createUser }) => {
    const { asha, meena } = await visitsWorld(admin, createUser)
    await viewAs(asha, meena)
    // one count fails at once; the others are still running then, and have ended by the time the failure is answered
    let begun = 0
    let ended = 0
    const broken = vi.spyOn(counts, 'withinTime').mockImplementation(async () => {
      if (begun++ === 0) throw new Error('the database went away')
      await new Promise((done) => setTimeout(done, 150))
      ended++
      return null
    })
    try {
      expect((await asha.fetch(rowsUrl())).status).toBe(500)
      expect(begun).toBe(2)
      expect(ended).toBe(1)
    } finally { broken.mockRestore() }
  })
})

describe('#1466 View as made clear: the check of why, and who may be viewed', () => {
  test('a System Manager viewing as someone is given that person\'s check, as Check access gives it', async ({ admin, createUser }) => {
    const { asha, meena } = await visitsWorld(admin, createUser)
    const before = await asha.get<AccessCheck>(`/api/access/check?person=${meena.user}&table=${encodeURIComponent(VISITS.name)}`)
    await viewAs(asha, meena)
    // Check access itself is now asked as Meena, who is no System Manager
    await expectRefused(asha.get(`/api/access/check?person=${meena.user}&table=${encodeURIComponent(VISITS.name)}`), 403)
    const answer = await asha.get<AccessCheck>(checkUrl())
    expect(answer).toEqual({ ...before, view_as: false })
    expect(answer).toMatchObject({ person: { id: meena.user, name: 'Meena' }, reads: 2, total: 5 })
    for (const secret of ['secret-note', 'visit-1']) expect(JSON.stringify(answer)).not.toContain(secret)
  })

  test('whether a named person may be viewed, and who is really signed in', async ({ admin, createUser }) => {
    const { asha, priya, meena } = await visitsWorld(admin, createUser)
    const may = async (client: typeof asha, person: string) => (await client.get<{ may: boolean }>(`/api/view_as/may?person=${encodeURIComponent(person)}`)).may
    expect(await may(asha, meena.user!)).toBe(true)
    // never a System Manager, oneself, no one, or by someone who is no tester
    expect(await may(priya, asha.user!)).toBe(false)
    expect(await may(asha, asha.user!)).toBe(false)
    expect(await may(asha, '')).toBe(false)
    expect(await may(meena, priya.user!)).toBe(false)
    await viewAs(asha, meena)
    expect(await asha.get('/api/view_as')).toMatchObject({ may: true, tester: { person: asha.user, name: 'Asha' }, viewing: { person: meena.user } })
  })
})

describe('#1466 View as made clear: a change is refused in plain words', () => {
  test('a change asked for as the person viewed says View as is read-only; a read keeps its own words', async ({ admin, createUser }) => {
    const { asha, meena } = await visitsWorld(admin, createUser)
    const viewing = { tester: asha.user!, person: meena.user!, name: 'Meena' }
    const words = 'View as is read-only: nothing is changed while you view as Meena. Exit View as to change it as yourself.'
    expect(viewAsReadOnly('Meena')).toBe(words)
    // Meena may change her visits; while she is viewed, nothing is changed in her name
    await expect(assertPermission(meena.user!, VISITS.name, 'write')).resolves.toBeUndefined()
    await runViewingAs(viewing, async () => {
      await expect(assertPermission(meena.user!, VISITS.name, 'write')).rejects.toMatchObject({ type: 'PermissionError', message: words })
      await expect(assertDocPermission(meena.user!, VISITS.name, 'delete', meena.user!)).rejects.toMatchObject({ message: words })
      await expect(assertPermission(meena.user!, VISITS.name, 'read')).resolves.toBeUndefined()
      // a Table she may not read is refused as it always is
      await expect(assertPermission(meena.user!, 'Role', 'read')).rejects.toMatchObject({ message: 'You don\'t have read permission on Role.' })
    })
  })
})
