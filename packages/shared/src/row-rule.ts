import { z } from 'zod'

// #1459: who reads which rows of a Table. Every Table declares one rule from this closed set; a Table that declares
// none is read by System Managers only. A grant still decides who reaches the Table and with which operations; the
// rule decides which of its rows. Places (#1454) are one kind among these.

const column = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)
const distinct = (values: string[]) => new Set(values).size === values.length
/** Roles that read every row whatever the rule says (a head-office role on a Table about places, say). */
const wholeFor = z.array(z.string().min(1)).min(1).refine(distinct, 'Each role is named once').optional()

export const rowRuleSchema = z.discriminatedUnion('kind', [
  /** Every row, to whoever a grant reaches. */
  z.object({ kind: z.literal('all') }).strict(),
  /** The rows a person created, and those naming them in one of `columns` (References to Person). */
  z.object({ kind: z.literal('own'), columns: z.array(column).min(1).refine(distinct, 'Each column is named once').optional(), whole_for: wholeFor }).strict(),
  /** The rows within the person's places on the org chart: scope filter → column. A row they wrote is theirs too. */
  z.object({
    kind: z.literal('places'),
    columns: z.record(column, column).refine((columns) => Object.keys(columns).length > 0, 'Choose a column for at least one kind of place'),
    whole_for: wholeFor,
  }).strict(),
  /** The rows whose `column` (a Reference) names a row the person can read. */
  z.object({ kind: z.literal('through'), column: z.string({ error: 'Choose the column the rows are read through' }).pipe(column), whole_for: wholeFor }).strict(),
  /** System Managers only. */
  z.object({ kind: z.literal('administrators') }).strict(),
])
export type RowRule = z.infer<typeof rowRuleSchema>
export const ROW_RULE_KINDS = ['all', 'own', 'places', 'through', 'administrators'] as const

/** The rule in a few words, for the screens and reports that list Tables' rules. */
export function rowRuleWords(rule: RowRule | null | undefined): string {
  if (!rule) return 'No rule: System Managers only'
  const whole = 'whole_for' in rule && rule.whole_for?.length ? `; every row for ${rule.whole_for.join(', ')}` : ''
  switch (rule.kind) {
    case 'all': return 'Every row'
    case 'own': return `Own rows${rule.columns?.length ? ` (created, or named in ${rule.columns.join(', ')})` : ''}${whole}`
    case 'places': return `Within the person's places (${Object.entries(rule.columns).map(([filter, col]) => `${filter}: ${col}`).join(', ')})${whole}`
    case 'through': return `Through ${rule.column}${whole}`
    case 'administrators': return 'System Managers only'
  }
}

/** #1466: a rule while it is being chosen on the Access page: its kind, with whatever has been picked so far. */
export interface RowRuleDraft {
  kind: RowRule['kind']
  columns?: readonly string[] | Readonly<Record<string, string>>
  column?: string
  whole_for?: readonly string[]
}
/** One piece of a rule's sentence: words, or a record (a role, a Table) a page shows as a link. */
export type RuleWord = string | { record: { table: string; row: string; name: string } }
/** The Table's own names for what a rule names: a column's label, and the Table a `through` column points at. */
export interface RowRuleNames {
  column?: (name: string) => string
  target?: (column: string) => { table: string; name: string } | undefined
  /** The app's access policy on the Table, by its columns' labels: it narrows the rows whatever the rule says. */
  policy?: PolicyColumns | null
}
/** The labels of an access policy's shared mark and of the row it follows. */
export interface PolicyColumns { shared: string | null; follows: string | null }

/** Which rows an app's access policy leaves a person, in words, or null when it narrows no rows (it only names roles).
 *  It applies to everyone, a System Manager included. */
export function policyNarrowing(policy: PolicyColumns | null | undefined): string | null {
  if (!policy || (!policy.shared && !policy.follows)) return null
  if (!policy.shared) return `a row is read as its ${policy.follows} is`
  return `the rows marked ${policy.shared} and the rows they created${policy.follows ? `; a row with a ${policy.follows} is read as that row is` : ''}`
}

const listed = <T>(items: readonly T[], last: string): (T | string)[] =>
  items.flatMap((item, i) => (i === 0 ? [item] : [i === items.length - 1 ? ` ${last} ` : ', ', item]))

/** The rule as a sentence, in the order a person reads it: which rows, then who reads every row. It follows a rule
 *  half made, saying what is still to choose. The Access page shows it; a record in it is a link there. */
export function rowRuleSentence(rule: RowRuleDraft | null | undefined, names: RowRuleNames = {}): RuleWord[] {
  if (!rule) return ['No rule yet. Only System Managers read its rows.']
  const narrowing = policyNarrowing(names.policy)
  const further = narrowing ? ` The app’s access policy narrows these further, for System Managers too: ${narrowing}.` : ''
  if (rule.kind === 'all')
    return [narrowing ? `Everyone who reaches this Table reads the rows the app’s access policy leaves them: ${narrowing}. It narrows System Managers too.` : 'Everyone who reaches this Table reads every row.']
  if (rule.kind === 'administrators') return [`Only System Managers read its rows.${further}`]
  const label = (name: string) => names.column?.(name) ?? name
  const words: RuleWord[] = []
  if (rule.kind === 'own') {
    const named = Array.isArray(rule.columns) ? (rule.columns as readonly string[]) : []
    words.push(`A person reads the rows they created${named.length ? `, or where they are named in ${listed(named.map(label), 'or').join('')}` : ''}.`)
  } else if (rule.kind === 'places') {
    const mapping = Object.entries(rule.columns && !Array.isArray(rule.columns) ? (rule.columns as Record<string, string>) : {})
    if (!mapping.length) return ['Choose the column each kind of place is read from.']
    words.push(`A person reads the rows within their places on the org chart, by ${listed(mapping.map(([place, column]) => `${place} (${label(column)})`), 'and').join('')}, and the rows they created.`)
  } else {
    if (!rule.column) return ['Choose the column that says which row each row belongs to.']
    const target = names.target?.(rule.column)
    words.push(`A person reads the rows whose ${label(rule.column)} is a `)
    if (target) words.push({ record: { table: 'Table', row: target.table, name: target.name } }, ' ')
    words.push('row they can read.')
  }
  // System Manager is not named among them: the last sentence says it
  const whole = (rule.whole_for ?? []).filter((role) => role !== 'System Manager')
  if (whole.length)
    words.push(' Those holding ', ...listed(whole.map((role): RuleWord => ({ record: { table: 'Role', row: role, name: role } })), 'or'), ' read every row.')
  words.push(narrowing ? further : ' System Managers always read every row.')
  return words
}

/** The sentence as plain words, where links cannot go. */
export function ruleWordsText(words: readonly RuleWord[]): string {
  return words.map((word) => (typeof word === 'string' ? word : word.record.name)).join('')
}
