// #1467: every role × action of the one rule the pages and the server share. Made-up people: at Lakeside (LKS) Devi
// is section staff and Asha the Team Leader of Girls Bottoms, Farid the Floor Manager of its floor, Deepa the
// Department Manager of its department, Selvi the Store Manager; Sam manages Hillview (HLV). Bina heads the Girls
// Bottom category, Sunil the Girls subdivision, Dev the Fashion division, Mira all merchandise; Kumar is RB.
import { describe, expect, it } from 'vitest'
import { ACTIONS, ROLES, can, changeGoes, decidesSomewhere, mayChangeTotal, roleFor, roleForTotal, rolesOn, seesChanges, waitsForApproval, type Action, type LineAt, type Person, type Role } from './can'

const GIRLS = 'LKS-girls-bottoms', SAREES = 'LKS-sarees'
/** Girls Jean at Lakeside: in Girls Bottoms, Bina's subcategory. */
const line: LineAt = { store: 'LKS', section: GIRLS, head: 'E-bina', headRole: 'Category Head' }
const PEOPLE: Record<Role, Person> = {
  'Staff': { employees: ['E-devi'], jobs: [{ role: 'Staff', store: 'LKS', sections: [GIRLS] }] },
  'Team Leader': { employees: ['E-asha'], jobs: [{ role: 'Team Leader', store: 'LKS', sections: [GIRLS] }] },
  'Floor Manager': { employees: ['E-farid'], jobs: [{ role: 'Floor Manager', store: 'LKS', sections: [GIRLS, 'LKS-girls-tops'] }] },
  'Department Manager': { employees: ['E-deepa'], jobs: [{ role: 'Department Manager', store: 'LKS', sections: [GIRLS, 'LKS-boys'] }] },
  'Store Manager': { employees: ['E-selvi'], jobs: [{ role: 'Store Manager', store: 'LKS' }] },
  'Category Head': { employees: ['E-bina'], jobs: [{ role: 'Category Head' }] },
  'Subdivision Head': { employees: ['E-sunil'], jobs: [{ role: 'Subdivision Head' }] },
  'Division Head': { employees: ['E-dev'], jobs: [{ role: 'Division Head' }] },
  'Merchandising Head': { employees: ['E-mira'], jobs: [{ role: 'Merchandising Head' }] },
  'Chief Executive': { employees: ['E-kumar'], jobs: [{ role: 'Chief Executive' }] },
}
/** The same line as each head's own: the line names whose subcategory it is. */
const own = (role: Role): LineAt => role === 'Subdivision Head' ? { ...line, head: 'E-sunil', headRole: role } : role === 'Division Head' ? { ...line, head: 'E-dev', headRole: role }
  : role === 'Merchandising Head' ? { ...line, head: 'E-mira', headRole: role } : line

// the table as built: on a line of their own area, who may do what
const Y = true, N = false
const TABLE: Record<Role, Record<Action, boolean>> = {
  'Staff': { change: Y, approve: N, send_back: N, ask: Y, explain_day: Y },
  'Team Leader': { change: Y, approve: N, send_back: N, ask: Y, explain_day: Y },
  'Floor Manager': { change: Y, approve: N, send_back: N, ask: Y, explain_day: Y },
  'Department Manager': { change: Y, approve: N, send_back: N, ask: Y, explain_day: Y },
  'Store Manager': { change: Y, approve: Y, send_back: Y, ask: Y, explain_day: Y },
  'Category Head': { change: Y, approve: N, send_back: N, ask: Y, explain_day: N },
  'Subdivision Head': { change: Y, approve: N, send_back: N, ask: Y, explain_day: N },
  'Division Head': { change: Y, approve: N, send_back: N, ask: Y, explain_day: N },
  'Merchandising Head': { change: Y, approve: N, send_back: N, ask: Y, explain_day: N },
  'Chief Executive': { change: Y, approve: N, send_back: N, ask: Y, explain_day: N },
}

describe('can(person, action, line): every role × action (#1467)', () => {
  for (const role of ROLES) for (const action of ACTIONS)
    it(`${role} · ${action} on a line of their own: ${TABLE[role][action] ? 'yes' : 'no'}`, () => {
      expect(can(PEOPLE[role], action, own(role))).toBe(TABLE[role][action])
    })

  it('sends a change to the Store Manager from anyone under them; a Store Manager\'s, a head\'s and RB\'s is final', () => {
    for (const role of ROLES) expect([role, changeGoes(PEOPLE[role], own(role))]).toEqual([role, ['Staff', 'Team Leader', 'Floor Manager', 'Department Manager'].includes(role) ? 'waits' : 'final'])
    expect(waitsForApproval('Floor Manager')).toBe(true)
    expect(waitsForApproval('Store Manager')).toBe(false)
  })

  it('gives nobody but RB anything outside their own area', () => {
    const elsewhere: LineAt = { store: 'HLV', section: 'HLV-men', head: 'E-other' }
    for (const role of ROLES) for (const action of ACTIONS)
      expect([role, action, can(PEOPLE[role], action, elsewhere)]).toEqual([role, action, role === 'Chief Executive' && TABLE[role][action]])
  })
  it('keeps the store\'s team to their own sections of their own store', () => {
    const sarees: LineAt = { store: 'LKS', section: SAREES, head: null }
    for (const role of ['Staff', 'Team Leader', 'Floor Manager', 'Department Manager'] as Role[]) for (const action of ACTIONS) expect(can(PEOPLE[role], action, sarees)).toBe(false)
    // the Store Manager still covers it; the Floor Manager covers the other section of their floor
    expect(can(PEOPLE['Store Manager'], 'approve', sarees)).toBe(true)
    expect(can(PEOPLE['Floor Manager'], 'change', { ...line, section: 'LKS-girls-tops' })).toBe(true)
    // the same section's row id at another store is not theirs
    expect(can(PEOPLE['Team Leader'], 'change', { ...line, store: 'HLV' })).toBe(false)
  })
  it('lets only the line\'s own store\'s Store Manager decide', () => {
    const sam: Person = { employees: ['E-sam'], jobs: [{ role: 'Store Manager', store: 'HLV' }] }
    for (const action of ['approve', 'send_back', 'change', 'ask', 'explain_day'] as Action[]) expect(can(sam, action, line)).toBe(false)
    expect(can(sam, 'approve', { ...line, store: 'HLV' })).toBe(true)
  })
  it('gives a head only the subcategories that are theirs today, at every store', () => {
    expect(can(PEOPLE['Category Head'], 'change', { store: 'HLV', section: null, head: 'E-bina' })).toBe(true)
    expect(can(PEOPLE['Category Head'], 'change', { ...line, head: 'E-sunil' })).toBe(false)
    expect(can(PEOPLE['Category Head'], 'change', { ...line, head: null })).toBe(false)
    // a namesake is another Employee row
    expect(can({ employees: ['E-bina-2'], jobs: [{ role: 'Category Head' }] }, 'change', line)).toBe(false)
  })
  it('leaves a line placed in no section to the Store Manager, its head and RB', () => {
    const loose: LineAt = { store: 'LKS', section: null, head: 'E-bina' }
    expect(ROLES.filter(r => can(PEOPLE[r], 'change', loose))).toEqual(['Store Manager', 'Category Head', 'Chief Executive'])
  })

  it('a category head on a section\'s page looks only: no button, even on their own subcategory', () => {
    for (const action of ACTIONS) expect([action, can(PEOPLE['Category Head'], action, line, 'section')]).toEqual([action, false])
    expect(changeGoes(PEOPLE['Category Head'], line, 'section')).toBeNull()
    // RB too; the section's own people and its Store Manager act there
    for (const action of ACTIONS) expect(can(PEOPLE['Chief Executive'], action, line, 'section')).toBe(false)
    expect(ROLES.filter(r => can(PEOPLE[r], 'change', own(r), 'section'))).toEqual(['Staff', 'Team Leader', 'Floor Manager', 'Department Manager', 'Store Manager'])
  })

  it('acts in the most senior role that may: a Team Leader who also manages the store changes at once and decides', () => {
    const both: Person = { employees: ['E-ravi'], jobs: [{ role: 'Team Leader', store: 'LKS', sections: [GIRLS] }, { role: 'Store Manager', store: 'LKS' }] }
    expect(rolesOn(both, line)).toEqual(['Store Manager', 'Team Leader'])
    expect(roleFor(both, 'change', line)).toBe('Store Manager')
    expect(changeGoes(both, line)).toBe('final')
    // a head who is also the section's Team Leader acts on its page as the Team Leader
    const headAndLeader: Person = { employees: ['E-bina'], jobs: [{ role: 'Category Head' }, { role: 'Team Leader', store: 'LKS', sections: [GIRLS] }] }
    expect(roleFor(headAndLeader, 'change', line)).toBe('Category Head')
    expect(roleFor(headAndLeader, 'change', line, 'section')).toBe('Team Leader')
  })
  it('gives someone with no job, or nobody, nothing', () => {
    for (const action of ACTIONS) { expect(can({ employees: ['E-x'], jobs: [] }, action, line)).toBe(false); expect(can(null, action, line)).toBe(false) }
  })
  it('shows Changes to the people whose changes are final, and Approvals to Store Managers', () => {
    expect(ROLES.filter(r => seesChanges(PEOPLE[r]))).toEqual(['Store Manager', 'Category Head', 'Subdivision Head', 'Division Head', 'Merchandising Head', 'Chief Executive'])
    expect(ROLES.filter(r => decidesSomewhere(PEOPLE[r]))).toEqual(['Store Manager'])
  })
})

// #1509: who changes which total. A Store Manager their store, its floors and sections; a head their category; the
// store's team a category within their own sections; RB anything; nobody else. Each line under the total must be one they may change.
describe('changing a total (#1509)', () => {
  const other: LineAt = { store: 'HLV', section: 'HLV-girls', head: 'E-other', headRole: 'Category Head' }
  it('a Store Manager: their own store, floor or section, never a category or another store', () => {
    const p = PEOPLE['Store Manager']
    for (const level of ['Store', 'Floor', 'Section'] as const) expect(mayChangeTotal(p, level, [line, { ...line, section: SAREES }])).toBe(true)
    expect(mayChangeTotal(p, 'Category', [line])).toBe(false)
    expect(mayChangeTotal(p, 'Store', [line, other])).toBe(false)
    expect(roleForTotal(p, 'Floor', line)).toBe('Store Manager')
  })
  it('a category head: their category, across their stores, never a store or a category that is partly someone else\'s', () => {
    const p = PEOPLE['Category Head']
    expect(mayChangeTotal(p, 'Category', [line, { ...line, store: 'HLV' }])).toBe(true)
    expect(mayChangeTotal(p, 'Store', [line])).toBe(false)
    expect(mayChangeTotal(p, 'Category', [line, other])).toBe(false)
  })
  it('RB: any total', () => {
    for (const level of ['Region', 'Store', 'Floor', 'Section', 'Division', 'Subdivision', 'Category'] as const) expect(mayChangeTotal(PEOPLE['Chief Executive'], level, [line, other])).toBe(true)
  })
  it("the store's team: an LOB's, main category's or category's total in their own sections (My Section), never a store, floor or section", () => {
    for (const role of ['Staff', 'Team Leader', 'Floor Manager', 'Department Manager'] as const) {
      for (const level of ['Division', 'Subdivision', 'Category'] as const) {
        expect(mayChangeTotal(PEOPLE[role], level, [line, line])).toBe(true)
        expect(roleForTotal(PEOPLE[role], level, line)).toBe(role)
        expect(mayChangeTotal(PEOPLE[role], level, [line, { ...line, section: SAREES }])).toBe(false)
      }
      for (const level of ['Store', 'Floor', 'Section'] as const) expect(mayChangeTotal(PEOPLE[role], level, [line])).toBe(false)
      // a category that reaches into a section that is not theirs, or another store, is not theirs to change
      expect(mayChangeTotal(PEOPLE[role], 'Category', [line, { ...line, section: SAREES }])).toBe(false)
      expect(mayChangeTotal(PEOPLE[role], 'Category', [line, { ...line, store: 'HLV' }])).toBe(false)
    }
  })
  it('anyone else: none', () => {
    expect(mayChangeTotal(null, 'Store', [line])).toBe(false)
    expect(mayChangeTotal(null, 'Category', [line])).toBe(false)
    expect(mayChangeTotal(PEOPLE['Chief Executive'], 'Store', [])).toBe(false)
  })
  it('someone who is both a head and the Store Manager changes the store total as its Store Manager', () => {
    const both: Person = { employees: ['E-bina'], jobs: [{ role: 'Category Head' }, { role: 'Store Manager', store: 'LKS' }] }
    expect(roleForTotal(both, 'Store', line)).toBe('Store Manager')
    expect(roleForTotal(both, 'Category', line)).toBe('Category Head')
  })
})
