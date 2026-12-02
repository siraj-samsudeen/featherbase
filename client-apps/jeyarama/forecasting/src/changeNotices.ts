// #1510 (Siraj, 02-Dec-2026): when a Store Manager, a category head or RB changes a forecast, the other party is told,
// in the bell; nobody approves it (their changes are final at once). A Store Manager's change tells each changed
// subcategory's category head (the most specific Merchandise Assignment, orgChart.ts); a head's or RB's tells the
// store's Store Managers. Everyone by Person id, from their Employee row. Withdraw tells the same people. A batch (one
// change_batch: several subcategories, or several days of one) is one notice per person: each line's save asks for
// the notice under the batch's key, counting the batch's lines saved so far, and the platform keeps the last one.
// Never the person who made the change; never under Act as Undo (a tester taking back their own test); never for the
// withdrawal that a revision makes of the change it replaces (the revision itself is the news).
import { orgCharts } from './orgChart'
import { HEAD_ROLES } from './shared/can'
import { inr } from './shared/model'

type Row = Record<string, unknown>
type Filter = [string, string, unknown]
export interface NoticeContext {
  user: string
  isNew: boolean
  row: Readonly<Row>
  old?: Readonly<Row>
  undo?: { session: string }
  documents: { list?(table: string, args: { fields: string[]; filters?: Filter[]; limit_page_length?: number }): Promise<Row[]>; members?: unknown }
  roles?: string[]
  baseTables?: Parameters<typeof orgCharts>[0]
  people: { notify(person: string, message: { subject: string; body: string; email?: boolean; path?: string }, options?: { key?: string }): Promise<void> }
}

const TELLS_HEADS = ['Store Manager']
const TELLS_MANAGERS: string[] = [...HEAD_ROLES, 'Chief Executive']
/** What a role is called in a notice: RB is the Chief Executive. */
const roleWord = (role: string) => (role === 'Chief Executive' ? 'RB' : role)
const signed = (v: number) => `${v > 0 ? '+' : ''}${inr(Math.round(v))}`
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

/** The save this notice is about: a new final change, or a final change withdrawn by its maker; otherwise null. */
function eventOf(ctx: NoticeContext): 'changed' | 'withdrew' | null {
  const role = String(ctx.row.proposed_by_role ?? '')
  if (ctx.undo || ![...TELLS_HEADS, ...TELLS_MANAGERS].includes(role)) return null
  if (ctx.isNew) return ctx.row.change_status === 'approved' ? 'changed' : null
  return ctx.old?.change_status === 'approved' && ctx.row.change_status === 'withdrawn' && String(ctx.row.created_by) === ctx.user ? 'withdrew' : null
}

/** The lines a notice covers: the batch's lines in this state (its own save included), or the row alone. */
async function linesOf(ctx: NoticeContext): Promise<Row[]> {
  const batch = String(ctx.row.change_batch ?? '')
  if (!batch || !ctx.documents.list) return [ctx.row]
  const rows = await ctx.documents.list('forecasting.forecast_change', { limit_page_length: 5000,
    fields: ['row_id', 'store_code', 'division_name', 'subdivision_name', 'category_name', 'subcategory_name', 'subcategory_code', 'change_scope',
      'forecast_date', 'engine_value_before_tax', 'changed_value_before_tax', 'change_status', 'created_by'],
    filters: [['change_batch', '=', batch], ['change_status', '=', ctx.row.change_status], ['created_by', '=', ctx.row.created_by]] })
  return rows.some(r => r.row_id === ctx.row.row_id) ? rows : [...rows, ctx.row]
}

/** What the lines are, in a few words: the subcategory, or the level all of them share. */
function scopeOf(lines: Row[]): string {
  for (const level of ['subcategory_name', 'category_name', 'subdivision_name', 'division_name']) {
    const names = new Set(lines.map(l => String(l[level] ?? '')))
    const [only] = names
    if (names.size === 1 && only) return only
  }
  return 'the forecast'
}
/** How many lines, when more than one: subcategories, or the days of one. */
function countOf(lines: Row[]): string {
  const subs = new Set(lines.map(l => String(l.subcategory_name)))
  if (subs.size > 1) return ` (${subs.size} subcategories)`
  return lines.length > 1 ? ` (${lines.length} days)` : ''
}

/** #1510: the after-save hook on forecasting.forecast_change. A notice that cannot be worked out (an org chart that
 *  cannot be read) never stops the change, which is final already: it is logged and nobody is told. */
export async function tellOtherParty(ctx: NoticeContext): Promise<void> {
  const kind = eventOf(ctx)
  if (!kind || !ctx.baseTables) return
  try { await tell(ctx, kind, ctx.baseTables) }
  catch (error) { console.error(`Forecasting could not tell anyone of change ${String(ctx.row.row_id)}`, error) }
}

async function tell(ctx: NoticeContext, kind: 'changed' | 'withdrew', base: NonNullable<NoticeContext['baseTables']>): Promise<void> {
  // a revision saves the new change first, then withdraws the one it replaces: only the new one is news (#1500)
  if (kind === 'withdrew' && ctx.documents.list && (await ctx.documents.list('forecasting.forecast_change', { fields: ['row_id'], limit_page_length: 1,
    filters: [['replaces_change', '=', ctx.row.row_id], ['change_status', '=', 'approved'], ['created_by', '=', ctx.row.created_by]] })).length) return
  const role = String(ctx.row.proposed_by_role)
  const lines = await linesOf(ctx)
  // each store's site code, from the Run's lines (a change names its store by its plant code)
  const shortOf = new Map<string, string>()
  for (const code of new Set(lines.map(l => String(l.store_code)))) {
    const [l] = await ctx.documents.list!('forecasting.forecast_line_month', { fields: ['store_short_code'], filters: [['store_code', '=', code]], limit_page_length: 1 })
    if (l?.store_short_code) shortOf.set(code, String(l.store_short_code))
  }
  const charts = await orgCharts(base, [...new Set(shortOf.values())].map(store => ({ store,
    sold: [...new Set(lines.filter(l => shortOf.get(String(l.store_code)) === store).map(l => String(l.subcategory_code ?? '')).filter(Boolean))] })), todayIST())
  // who is told of which lines, by Employee row
  const told = new Map<string, Row[]>()
  for (const l of lines) {
    const chart = charts[shortOf.get(String(l.store_code)) ?? '']
    if (!chart) continue
    const employees = TELLS_HEADS.includes(role) ? [chart.subcategories[String(l.subcategory_code ?? '')]?.categoryHeadId].filter((e): e is string => !!e) : chart.storeManagerIds
    for (const e of employees) told.set(e, [...(told.get(e) ?? []), l])
  }
  const ids = [...told.keys()]
  const employees = await base.list('Employee', { fields: ['row_id', 'name', 'person', 'status'], filters: [['row_id', 'in', ids]] })
  const [maker] = await base.list('Employee', { fields: ['row_id', 'name', 'person', 'status'], filters: [['person', '=', ctx.user], ['status', '=', 'Current']] })
  const who = `${String(maker?.name ?? 'Someone')} (${roleWord(role)})`
  const why = await reasonsOf(ctx)
  // one notice per Person: two Employee rows of one Person are told once, of all their lines
  const byPerson = new Map<string, Row[]>()
  for (const e of employees.filter(e => e.person && String(e.status ?? 'Current') === 'Current' && String(e.person) !== ctx.user))
    byPerson.set(String(e.person), [...new Set([...(byPerson.get(String(e.person)) ?? []), ...(told.get(String(e.row_id)) ?? [])])])
  const key = `${kind}:${String(ctx.row.change_batch || ctx.row.row_id)}`
  for (const [person, mine] of byPerson) {
    const stores = [...new Set(mine.map(l => shortOf.get(String(l.store_code)) ?? String(l.store_code)))]
    const where = `${scopeOf(mine)} at ${stores.length === 1 ? stores[0] : `${stores.length} stores`}`
    const delta = mine.reduce((s, l) => s + Number(l.changed_value_before_tax ?? 0) - Number(l.engine_value_before_tax ?? 0), 0)
    const subject = kind === 'changed' ? `${who} changed ${where}: ${signed(delta)}${countOf(mine)}` : `${who} withdrew their change to ${where}${countOf(mine)}`
    const body = kind === 'changed'
      ? [`${signed(delta)} against Feather Forecast. Their change is final; nothing for you to approve.`, ...why].join('\n')
      : 'Feather Forecast, or the change before it, counts again for these lines.'
    await ctx.people.notify(person, { subject, body, email: false, path: '/forecasting/?view=changes' }, { key })
  }
}

/** The reasons ticked (by their labels) and the comment, as lines of the notice's body. */
async function reasonsOf(ctx: NoticeContext): Promise<string[]> {
  const codes = (Array.isArray(ctx.row.reasons) ? ctx.row.reasons as Row[] : []).map(r => String(r.reason_code ?? '')).filter(Boolean)
  const labels = codes.length && ctx.documents.list
    ? new Map((await ctx.documents.list('forecasting.reason', { fields: ['row_id', 'label'], filters: [['row_id', 'in', codes]] })).map(r => [String(r.row_id), String(r.label)]))
    : new Map<string, string>()
  const comment = String(ctx.row.explanation ?? '').trim()
  return [...(codes.length ? [`Why: ${codes.map(c => labels.get(c) ?? c).join(', ')}`] : []), ...(comment ? [`Comment: ${comment}`] : [])]
}
