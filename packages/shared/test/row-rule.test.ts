import { describe, expect, it } from 'vitest'
import { ROW_RULE_KINDS, rowRuleSchema, policyNarrowing, rowRuleSentence, rowRuleWords, ruleWordsText } from '../src/row-rule'

describe('#1459 a row rule is one of a closed set of kinds', () => {
  it('reads each kind, and nothing else', () => {
    for (const rule of [
      { kind: 'all' }, { kind: 'administrators' }, { kind: 'own' }, { kind: 'own', columns: ['owner'], whole_for: ['Head Office'] },
      { kind: 'places', columns: { store: 'store_code' } }, { kind: 'through', column: 'project' },
    ]) expect(rowRuleSchema.parse(rule)).toEqual(rule)
    expect(ROW_RULE_KINDS).toEqual(['all', 'own', 'places', 'through', 'administrators'])
    for (const bad of [
      { kind: 'everybody' }, { kind: 'all', whole_for: ['Head Office'] }, { kind: 'own', columns: [] }, { kind: 'own', columns: ['owner', 'owner'] },
      { kind: 'own', whole_for: ['Head Office', 'Head Office'] }, { kind: 'places', columns: {} }, { kind: 'places' }, { kind: 'through' },
      { kind: 'through', column: 'Not A Column' }, { kind: 'own', extra: true },
    ]) expect(rowRuleSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })

  // #1466: the Access page shows the reason beside the choice, so a rule half made says what is missing.
  it('says what a rule half made is missing', () => {
    const reason = (rule: unknown) => rowRuleSchema.safeParse(rule).error?.issues[0]?.message
    expect(reason({ kind: 'through' })).toBe('Choose the column the rows are read through')
    expect(reason({ kind: 'places', columns: {} })).toBe('Choose a column for at least one kind of place')
  })

  it('says each rule in a few words', () => {
    expect(rowRuleWords(null)).toBe('No rule: System Managers only')
    expect(rowRuleWords(undefined)).toBe('No rule: System Managers only')
    expect(rowRuleWords({ kind: 'all' })).toBe('Every row')
    expect(rowRuleWords({ kind: 'administrators' })).toBe('System Managers only')
    expect(rowRuleWords({ kind: 'own' })).toBe('Own rows')
    expect(rowRuleWords({ kind: 'own', columns: ['owner', 'assignee'], whole_for: ['Head Office'] }))
      .toBe('Own rows (created, or named in owner, assignee); every row for Head Office')
    expect(rowRuleWords({ kind: 'places', columns: { store: 'store_code', subcategory: 'subcategory_code' } }))
      .toBe('Within the person\'s places (store: store_code, subcategory: subcategory_code)')
    expect(rowRuleWords({ kind: 'through', column: 'project', whole_for: ['Head Office', 'Audit'] })).toBe('Through project; every row for Head Office, Audit')
  })

  // #1466: the sentence the Access page shows under the choices, as they are made.
  it('says each rule as a sentence, with the Table\'s own names', () => {
    const names = {
      column: (name: string) => ({ host: 'Host', visited_by: 'Visited by', store_code: 'Store code', vendor: 'Vendor' })[name] ?? name,
      target: (column: string) => (column === 'vendor' ? { table: 'Vendor', name: 'Vendors' } : undefined),
    }
    const say = (rule: Parameters<typeof rowRuleSentence>[0]) => ruleWordsText(rowRuleSentence(rule, names))
    expect(say(null)).toBe('No rule yet. Only System Managers read its rows.')
    expect(say(undefined)).toBe('No rule yet. Only System Managers read its rows.')
    expect(say({ kind: 'all' })).toBe('Everyone who reaches this Table reads every row.')
    expect(say({ kind: 'administrators' })).toBe('Only System Managers read its rows.')
    expect(say({ kind: 'own' })).toBe('A person reads the rows they created. System Managers always read every row.')
    expect(say({ kind: 'own', columns: ['host'] })).toBe('A person reads the rows they created, or where they are named in Host. System Managers always read every row.')
    expect(say({ kind: 'own', columns: ['visited_by', 'host', 'other'], whole_for: ['Store Manager'] }))
      .toBe('A person reads the rows they created, or where they are named in Visited by, Host or other. Those holding Store Manager read every row. System Managers always read every row.')
    expect(say({ kind: 'places', columns: { store: 'store_code', section: 'section' }, whole_for: ['Head Office', 'Audit'] }))
      .toBe('A person reads the rows within their places on the org chart, by store (Store code) and section (section), and the rows they created. Those holding Head Office or Audit read every row. System Managers always read every row.')
    expect(say({ kind: 'through', column: 'vendor' })).toBe('A person reads the rows whose Vendor is a Vendors row they can read. System Managers always read every row.')
    expect(say({ kind: 'through', column: 'project' })).toBe('A person reads the rows whose project is a row they can read. System Managers always read every row.')
  })

  it('leaves System Manager out of the roles that read every row: the last sentence says it (#1466)', () => {
    const say = (rule: Parameters<typeof rowRuleSentence>[0]) => ruleWordsText(rowRuleSentence(rule))
    expect(say({ kind: 'own', whole_for: ['Store Manager', 'System Manager'] }))
      .toBe('A person reads the rows they created. Those holding Store Manager read every row. System Managers always read every row.')
    expect(say({ kind: 'own', whole_for: ['System Manager'] })).toBe('A person reads the rows they created. System Managers always read every row.')
  })

  it('never says every row where an app policy narrows the rows (#1466)', () => {
    const say = (rule: Parameters<typeof rowRuleSentence>[0], policy: { shared: string | null; follows: string | null }) => ruleWordsText(rowRuleSentence(rule, { policy }))
    expect(policyNarrowing({ shared: null, follows: null })).toBeNull()
    expect(policyNarrowing(null)).toBeNull()
    // a policy that only names roles narrows no rows
    expect(say({ kind: 'all' }, { shared: null, follows: null })).toBe('Everyone who reaches this Table reads every row.')
    expect(say({ kind: 'all' }, { shared: 'Shared', follows: null }))
      .toBe('Everyone who reaches this Table reads the rows the app’s access policy leaves them: the rows marked Shared and the rows they created. It narrows System Managers too.')
    expect(say({ kind: 'all' }, { shared: 'Shared', follows: 'Project' }))
      .toBe('Everyone who reaches this Table reads the rows the app’s access policy leaves them: the rows marked Shared and the rows they created; a row with a Project is read as that row is. It narrows System Managers too.')
    expect(say({ kind: 'own', whole_for: ['Lead'] }, { shared: null, follows: 'Project' }))
      .toBe('A person reads the rows they created. Those holding Lead read every row. The app’s access policy narrows these further, for System Managers too: a row is read as its Project is.')
    expect(say({ kind: 'administrators' }, { shared: 'Shared', follows: null })).toBe('Only System Managers read its rows. The app’s access policy narrows these further, for System Managers too: the rows marked Shared and the rows they created.')
  })

  it('says what is still to choose, for a rule half made', () => {
    expect(ruleWordsText(rowRuleSentence({ kind: 'places', columns: {} }))).toBe('Choose the column each kind of place is read from.')
    expect(ruleWordsText(rowRuleSentence({ kind: 'places' }))).toBe('Choose the column each kind of place is read from.')
    expect(ruleWordsText(rowRuleSentence({ kind: 'through' }))).toBe('Choose the column that says which row each row belongs to.')
    expect(ruleWordsText(rowRuleSentence({ kind: 'own', columns: [], whole_for: [] }))).toBe('A person reads the rows they created. System Managers always read every row.')
  })

  it('names each role and Table as a record, so a page can link it', () => {
    expect(rowRuleSentence({ kind: 'own', whole_for: ['Store Manager'] })).toContainEqual({ record: { table: 'Role', row: 'Store Manager', name: 'Store Manager' } })
    expect(rowRuleSentence({ kind: 'through', column: 'vendor' }, { target: () => ({ table: 'Vendor', name: 'Vendors' }) }))
      .toContainEqual({ record: { table: 'Table', row: 'Vendor', name: 'Vendors' } })
  })
})
