// Featherbase runtime hook API v1. The server, not the page, decides who may do what on a review row:
//   - who is acting is the signed-in person (ctx.user, a Person id), never a name in the request body. Under Act as the
//     platform runs the request as the person acted as, so ctx.user is that person and the platform records the tester
//     (#1498). Nobody acts for someone else here: an administrator with no place on the org chart is refused;
//   - a row names people by Person id only (two staff share names): who made it is its created_by, who decided a change
//     its decided_by, who a question was put to its asked_of, who answered it its answered_by; the server fills the
//     last two from ctx.user, whatever the page sent, and the pages draw each id with the platform's label;
//   - the signed-in person is their Person on the live org chart (signedIn.ts, #1430): their Employee rows and today's
//     jobs, and a row is theirs to write only where the one rule says so (shared/can.ts, #1467: the rule the pages
//     draw their buttons by; reviewer(), below);
//   - a line's figures come from the Run's read-only copy (forecast_line_month), never from the page;
//   - a row is retired only by Act as Undo (ctx.undo), which takes back what a tester did while acting (#1498).
import { orgChart, orgCharts, type OrgChart } from './orgChart'
import { noticesFor } from './notices'
import { livePerson, signedIn } from './signedIn'
import { roleFor, roleForTotal, rolesOn, waitsForApproval, type Action, type LineAt, type Page } from './shared/can'
import { parseBatch, type TotalLevel } from './shared/totals'
import { myPlaces, plantsIn } from './scoped'

type Row = Record<string, unknown>
type Filter = [string, string, unknown]
export interface Context {
  /** The signed-in person's Person id; under Act as, the person acted as. */
  user: string
  roles: string[]
  isNew: boolean
  row: Row
  old?: Row
  documents: {
    members(table: string): Promise<{ row_id: string; full_name: string }[]>
    list?(table: string, args: { fields: string[]; filters?: Filter[]; limit_start?: number; limit_page_length?: number }): Promise<Row[]>
  }
  reject(message: string, fields?: Record<string, string>): never
  /** The instance's own Tables the app declares reading (#1428): the live org chart. Absent where the instance has none. */
  baseTables?: Parameters<typeof orgChart>[0] & { available?(table: string, columns?: string[]): Promise<boolean> }
  /** #1498: set when Act as Undo retires a row a tester made while acting (the session undone); absent on any other save. */
  undo?: { session: string }
}
/** Someone acting on a line: their name (for messages only) and job, and the place they review. */
interface Who { name: string; role: string; reportsTo: string | null; area: string
  /** Their Employee rows, when found on the live org chart by their Person (#1430): the checks below match these, not the name. */
  employees?: string[] }

/** #1498 decision 4: a save that retires a row is Act as Undo's alone. True when this save is such an Undo (the
 *  Table's other rules are then skipped: Undo takes back what the tester did, whatever it was); refused when a row is
 *  retired any other way. */
function undoRetires(ctx: Context, refusal: string): boolean {
  if (!ctx.row.retired_at || ctx.old?.retired_at) return false
  if (ctx.undo) return true
  return ctx.reject(refusal)
}

// ---- the Team Leader review (#1419): forecast_change, forecast_line_review, forecast_question -------------
// A row names its line by the warehouse's own key (run, store, subcategory); the server reads that line from
// forecasting.forecast_line_month and decides from it: who may act on it (shared/can.ts), and what Feather
// Forecast said, so the engine figure stored with a change is the Run's, never the page's.
const LINE_KEY = ['run_id', 'store_code', 'division_name', 'subdivision_name', 'category_name', 'subcategory_name']
async function lineOf(ctx: Context): Promise<Row> {
  const { row } = ctx
  const [line] = await ctx.documents.list!('forecasting.forecast_line_month', {
    fields: ['row_id', ...LINE_KEY, 'store_short_code', 'subcategory_code', 'forecast_month', 'forecast_value_before_tax', 'forecast_qty'],
    filters: [['run_id', '=', row.run_id], ['store_code', '=', row.store_code], ['subcategory_name', '=', row.subcategory_name]], limit_page_length: 1 })
  if (!line) ctx.reject(`${String(row.subcategory_name || 'That line')} is not in Run ${String(row.run_id || '')}`)
  for (const k of LINE_KEY) row[k] = line[k] // the key is the Run's, whatever the page sent
  // #1454: the line's subcategory code, which places the row for who may read it (null for a line merged from several)
  row.subcategory_code = line.subcategory_code ?? null
  return line
}
/** Where a line of the Run (a copy row: its store by site code) sits today, from the live org chart (#1428): the
 *  section the line's subcategory is in, or for a section's day the section it names, and whose subcategory it is.
 *  A line merged from several codes is in no section and is nobody's. */
async function whereIs(ctx: Context, line: Row, row: Row): Promise<{ at: LineAt; sectionName: string | null }> {
  const store = String(line.store_short_code)
  // the line's own code too (#1465), so a subcategory placed in no section keeps its head, as the pages show it
  const org = await orgChart(ctx.baseTables!, store, todayIST(), line.subcategory_code ? [String(line.subcategory_code)] : [])
  const sub = row.subcategory_name && line.subcategory_code ? org.subcategories[String(line.subcategory_code)] : undefined
  const section = row.subcategory_name ? org.sections.find(s => s.id === sub?.section) : org.sections.find(s => s.name === row.section_name)
  return { at: { store, section: section?.id ?? null, head: sub?.categoryHeadId ?? null, ...(sub?.headRole ? { headRole: sub.headRole } : {}) }, sectionName: section?.name ?? null }
}
/** Who does this on a line (#1467): the signed-in person (ctx.user), in the role the one rule gives them there
 *  (shared/can.ts, the same rule the pages draw their buttons by), or the save is refused. `page`: the section's own
 *  page, where only the store's people act. `row`: the row that names the line (the saved one when a change moves).
 *  `total`: the line is one of a change to a total at this level (#1509), which the role must change totals at. */
async function reviewer(ctx: Context, line: Row, action: Action, { page, row = ctx.row, total }: { page?: Page; row?: Row; total?: TotalLevel } = {}): Promise<Who> {
  const live = await livePerson(ctx.baseTables, ctx.user, todayIST())
  // a real instance whose org chart can't be read lets no one act
  if (!live) ctx.reject('The org chart cannot be read just now, so the forecast cannot be changed; try again shortly')
  // the signed-in person is who their Person is on the live org chart (#1430): their Employee rows and today's jobs,
  // never a name looked up; an administrator with no Employee row is refused like anyone else (#1498)
  if (!live.employees.length) ctx.reject('Your sign-in is not linked to an employee on the org chart')
  const name = live.names.join(' / ') || 'You'
  if (!live.jobs.length) ctx.reject(`${name} has no forecasting job on the org chart today`)
  const who = (role: string): Who => ({ name, role, reportsTo: null, area: live.jobs.find(j => j.role === role)?.area ?? '', employees: live.employees })
  // a Store Manager and the Chief Executive cover a line by its store alone; anyone else by where it sits today
  const store = String(line.store_short_code)
  const pick = (at: LineAt) => (total ? roleForTotal(live, total, at) : roleFor(live, action, at, page))
  const byStore = pick({ store, section: null, head: null })
  if (byStore) return who(byStore)
  // an org chart that can't be read places no line: nobody acts on it from a section or as its head
  const { at, sectionName } = await whereIs(ctx, line, row).catch((): never => ctx.reject('The org chart cannot be read just now, so the forecast cannot be changed; try again shortly'))
  const role = pick(at)
  if (!role) {
    // #1509: someone who may change the line on its own, but not a total at this level
    const alone = total && roleFor(live, action, at, page)
    if (alone) ctx.reject(`A ${alone} does not change a ${total} total`)
    const covers = rolesOn(live, at)
    const what = WORDS[action]
    if (covers.length) ctx.reject(action === 'approve' || action === 'send_back' ? `The Store Manager decides a sent change; ${name} is a ${covers[0]}`
      : page === 'section' ? `A ${covers[0]} looks at a section's page and changes from their own review; only the section's own people and its Store Manager answer here`
        : `A ${covers[0]} does not ${what}`)
    return ctx.reject(`${name} covers ${[...new Set(live.jobs.map(j => j.area))].join(', ')}; ${store} · ${String(line.subcategory_name ?? ctx.row.section_name ?? '')} is outside it`)
  }
  // a day explanation is filed under the section the org chart gives, whatever the page sent
  if ('section_name' in ctx.row && sectionName && waitsForApproval(role)) ctx.row.section_name = sectionName
  return who(role)
}
// ---- the one list of reasons (#1500): forecasting.reason ---------------------------------------------------
type Way = 'more' | 'fewer'
/** The reason codes a row gives: its reasons sub-table, as sent ({ reason_code } rows). */
const codesOf = (reasons: unknown) => (Array.isArray(reasons) ? reasons.map(r => String((r as Row)?.reason_code ?? '')).filter(Boolean) : [])
/**
 * A change or a day explanation gives at least one reason or a comment (#1500 C11), and each reason is one that may
 * be given here: in the list and not retired or merged; an official one fitting the way the number went (its
 * direction, or both) and used in changes, unless a day is being explained; a proposed one (written by someone in
 * a comment) fits either way.
 */
async function checkReasons(ctx: Context, reasons: unknown, way: Way, { explaining, comment, field }: { explaining: boolean; comment: unknown; field: string }) {
  const codes = codesOf(reasons)
  if (!codes.length && !String(comment ?? '').trim()) ctx.reject('Tick a reason, or write a comment', { [field]: 'Required' })
  if (!codes.length) return
  if (new Set(codes).size !== codes.length) ctx.reject('A reason is given once')
  const rows = await ctx.documents.list!('forecasting.reason', { fields: ['row_id', 'label', 'direction', 'used_in', 'status', 'merged_into'],
    filters: [['row_id', 'in', codes]], limit_page_length: codes.length })
  for (const code of codes) {
    const r = rows.find(x => x.row_id === code)
    if (!r) ctx.reject(`${code} is not a reason that can be given now`)
    if (r.merged_into) ctx.reject(`${String(r.label)} was merged into another reason: give that one`)
    if (r.status !== 'official') continue
    // a direction not filled in yet (a reason carried over from change_reason) fits both ways
    if (r.direction && r.direction !== way && r.direction !== 'both') ctx.reject(`${String(r.label)} is a reason for ${way === 'more' ? 'fewer' : 'more'} sales`)
    if (r.used_in === 'explaining_a_day' && !explaining) ctx.reject(`${String(r.label)} explains a day; it is not a reason to change a forecast`)
  }
}

/** A reason row (#1500 B5, B6): anyone in Forecasting may add one by writing it in a comment, and it is a proposed
 *  reason, its words alone; a System Manager promotes it (driver, direction, description, official), merges it into
 *  another (merged_into, then retired) or edits an official one. The same words as a reason already there are that
 *  reason, not a new one. */
async function prepareReason(ctx: Context) {
  const { row } = ctx
  const label = String(row.label ?? '').trim().replace(/\s+/g, ' ')
  if (label.length < 3) ctx.reject('A reason has at least 3 letters', { label: 'Required' })
  row.label = label
  const others = (await ctx.documents.list!('forecasting.reason', { fields: ['row_id', 'label'], limit_page_length: 5000 }))
    .filter(r => r.row_id !== row.row_id && String(r.label).trim().toLowerCase() === label.toLowerCase())
  if (others.length) ctx.reject(`"${String(others[0].label)}" is already a reason: pick it`, { label: 'Already a reason' })
  // who looks after the list (not acting for anyone: a System Manager's own change to a reason)
  if (ctx.user === 'Administrator' || ctx.roles.includes('System Manager')) {
    if (row.merged_into && row.merged_into === row.row_id) ctx.reject('A reason is not merged into itself', { merged_into: 'Another reason' })
    if ((row.status ?? 'official') === 'official' && !row.merged_into && (!row.driver || !row.direction))
      ctx.reject('An official reason has a driver and a direction', { ...(row.driver ? {} : { driver: 'Required' }), ...(row.direction ? {} : { direction: 'Required' }) })
    row.used_in ||= 'both'
    row.status ||= 'official'
    return
  }
  if (!ctx.isNew) ctx.reject('Only a System Manager changes a reason')
  Object.assign(row, { label: label.slice(0, 80), status: 'proposed', driver: null, direction: null, used_in: 'both', description: null, merged_into: null, sort_order: null })
}

const WORDS: Record<Action, string> = { change: 'change a line', approve: 'decide a sent change', send_back: 'decide a sent change', ask: 'ask about a line', explain_day: 'explain a day' }
/** The columns a save moved, other than `keep` and the platform's own stamps. */
const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const same = (a: unknown, b: unknown) => norm(a) === norm(b) || (norm(a) !== '' && norm(b) !== '' && Number(norm(a)) === Number(norm(b)))
function unchanged(ctx: Context, keep: string[]) {
  return Object.keys(ctx.row).filter(k => !keep.includes(k) && !['updated_at', 'updated_by'].includes(k) && !same(ctx.row[k], ctx.old?.[k]))
}
/** Whether the signed-in person is the Person a row names (its created_by, decided_by or asked_of). */
const isPerson = (ctx: Context, id: unknown) => id != null && String(id) !== '' && ctx.user === String(id)

/** A change asked for on a line's month: the engine figure and the result are worked out here; once sent it is
 *  never edited, only replaced by a new one or withdrawn by the person who sent it. Who sent it is its created_by. */
async function prepareChange(ctx: Context) {
  const { row } = ctx
  if (undoRetires(ctx, 'A forecast change is withdrawn, not retired')) return
  if (!ctx.isNew) return moveChange(ctx)
  const line = await lineOf(ctx)
  // #1509: a line of a change to a total shares a batch that names the total; the role must change totals there
  const batch = row.change_batch == null || row.change_batch === '' ? null : parseBatch(row.change_batch)
  if (row.change_batch != null && row.change_batch !== '' && !batch) ctx.reject('This batch does not name a total, such as a store or a category', { change_batch: 'A total' })
  const p = await reviewer(ctx, line, 'change', batch ? { total: batch.level } : {})
  if (row.change_scope !== 'month') ctx.reject('A change covers the whole month for now', { change_scope: 'month' })
  const engine = Number(line.forecast_value_before_tax), qty = Number(line.forecast_qty)
  let changed: number
  if (row.change_method === 'percent') {
    const pct = Number(row.change_percent)
    if (row.change_percent == null || !Number.isFinite(pct) || pct < -100) ctx.reject('A percent from -100 up', { change_percent: 'Required' })
    changed = engine * (1 + pct / 100)
    row.set_value_before_tax = null
  } else {
    const v = Number(row.set_value_before_tax)
    if (row.set_value_before_tax == null || !Number.isFinite(v) || v < 0) ctx.reject('A value of 0 or more, in rupees before tax', { set_value_before_tax: 'Required' })
    changed = v
    row.change_percent = null
  }
  // the number moved one way or the other (#1500 C10): its reasons are the ones for that way
  if (Math.round(changed) === Math.round(engine)) ctx.reject('Your number is Feather Forecast: there is nothing to change', { set_value_before_tax: 'Another number' })
  await checkReasons(ctx, row.reasons, changed > engine ? 'more' : 'fewer', { explaining: false, comment: row.explanation, field: 'explanation' })
  row.proposed_by_role = p.role
  // quantity moves with value, so the selling price stays the engine's (data model, "From changes to days")
  Object.assign(row, { engine_value_before_tax: Math.round(engine), engine_qty: Math.round(qty * 10) / 10,
    changed_value_before_tax: Math.round(changed), changed_qty: engine ? Math.round(qty * changed / engine * 10) / 10 : 0 })
  // Anyone under the Store Manager sends for approval; a Store Manager's, a head's and the Chief Executive's own
  // change is final (the owner's rules, 29-Nov-2026, #1467)
  row.change_status = waitsForApproval(p.role) ? 'sent' : 'approved'
  Object.assign(row, { decided_by: null, decided_at: null, decision_note: null })
}

/** Who moves a change's status once it is entered (#1442), from → to, decided by the move and by Person id (#1498):
 *  the proposer (the change's created_by) takes back their own sent change (withdrawn, or replaced by one they send
 *  next) and their own final change (withdrawn); the Store Manager of the line's store, never the proposer, decides a
 *  sent change (approved, rejected, or replaced by their own number); whoever decided (decided_by) takes the decision
 *  back (to sent). Nothing else on a change moves: a revision is a new row. */
type Mover = 'proposer' | 'decider' | 'who decided'
const CHANGE_MOVES: Record<string, Record<string, Mover[]>> = {
  sent: { withdrawn: ['proposer'], replaced: ['proposer', 'decider'], approved: ['decider'], rejected: ['decider'] },
  approved: { withdrawn: ['proposer'], sent: ['who decided'] },
  rejected: { sent: ['who decided'] },
  replaced: { sent: ['who decided'] },
}
async function moveChange(ctx: Context) {
  const { row, old } = ctx
  const from = String(old?.change_status), to = String(row.change_status)
  const movers = CHANGE_MOVES[from]?.[to]
  if (!movers) ctx.reject(from === to ? 'A sent change is not edited: send a new one that replaces it, or withdraw it' : `A change cannot go from ${from} to ${to}`)
  const moved = unchanged(ctx, ['change_status', 'reasons', 'decided_by', 'decided_at', 'decision_note'])
  if (moved.length) ctx.reject(`A change's ${moved.join(', ')} cannot change once it is sent: send a new one that replaces it`)
  const proposer = isPerson(ctx, old?.created_by)
  // who moves it follows from the move: a replace is the proposer's own when they make it, else a decision
  const as: Mover = to === 'sent' ? 'who decided' : to === 'withdrawn' || (to === 'replaced' && proposer) ? 'proposer' : 'decider'
  const deciding = as === 'decider', undoing = as === 'who decided'
  // the reasons are the proposer's: a decision, or taking one back, never sends them (a sub-table is in the row only when sent)
  if ((deciding || undoing) && Array.isArray(row.reasons)) ctx.reject("A change's reasons are its proposer's")
  // an approved change that was never sent (a manager's own) has no decision to take back
  if (undoing && !old?.decided_by) ctx.reject('This change was never decided, so there is nothing to take back')
  if (!movers.includes(as)) ctx.reject(`A change goes from ${from} to ${to} only by ${movers.join(' or ')}`)
  if (as === 'proposer') {
    if (!proposer) ctx.reject('Only the person who sent a change takes it back')
    // a final change taken back is its maker's own; an approved change that was sent up is the Store Manager's to undo
    if (from === 'approved' && (waitsForApproval(String(old?.proposed_by_role)) || old?.decided_by)) ctx.reject('An approved change is taken back by the person who approved it')
  } else if (undoing) {
    if (!isPerson(ctx, old?.decided_by)) ctx.reject('Only the person who decided this change takes it back')
  } else if (proposer) ctx.reject('A change is decided by someone other than the person who sent it')
  // the line is the change's own, read from the Run; whoever moves the change must review it today (#1430)
  const [line] = await ctx.documents.list!('forecasting.forecast_line_month', { fields: ['store_short_code', 'subcategory_name', 'subcategory_code'],
    filters: [['run_id', '=', old?.run_id], ['store_code', '=', old?.store_code], ['subcategory_name', '=', old?.subcategory_name]], limit_page_length: 1 })
  if (!line) ctx.reject('This change\'s line is not in its Run')
  // the settled rule (27-Nov-2026, kept on 29-Nov): the Store Manager of the line's store decides; nobody above them
  await reviewer(ctx, line, as === 'proposer' ? 'change' : to === 'rejected' ? 'send_back' : 'approve', { row: old })
  // a decision is the signed-in person's, whatever the page sent; a proposer's own move leaves the decision alone
  if (undoing) Object.assign(row, { decided_by: null, decided_at: null, decision_note: null })
  else if (deciding) {
    if (to === 'rejected' && !String(row.decision_note ?? '').trim()) ctx.reject('Say why you are sending it back', { decision_note: 'Required' })
    Object.assign(row, { decided_by: ctx.user, decided_at: new Date().toISOString() })
  } else Object.assign(row, { decided_by: old?.decided_by ?? null, decided_at: old?.decided_at ?? null, decision_note: old?.decision_note ?? null })
}

/** One person's answer on a line: theirs alone (its created_by), inside their own section; a proposed change names its change. */
async function prepareLineReview(ctx: Context) {
  const { row, old } = ctx
  if (undoRetires(ctx, 'A line review is answered again, not retired')) return
  if (!ctx.isNew && !isPerson(ctx, old?.created_by)) ctx.reject("An answer is the reviewer's own")
  const line = await lineOf(ctx)
  // an answer is given on the section's own page: by its people and its Store Manager, nobody from above (#1467)
  const p = await reviewer(ctx, line, 'change', { page: 'section' })
  row.reviewer_role = p.role
  // what the answer was given against, so a later Run of the same month can carry it, or ask again (carry.ts)
  row.forecast_month = line.forecast_month
  row.engine_value_before_tax = Math.round(Number(line.forecast_value_before_tax))
  if (row.answer === 'accepted') { row.forecast_change = null; return }
  if (row.answer !== 'change_proposed') ctx.reject('Accepted or change proposed', { answer: 'Required' })
  // The hook API cannot read forecast_change back (a Table with a sub-table, its reasons), so the link is required
  // here and its line and proposer are not re-checked: a crafted request could only mislabel its own answer.
  if (!row.forecast_change) ctx.reject('A proposed change names the change you sent on this line', { forecast_change: 'Required' })
}

/** Why a day went off (#1425): explained by whoever reviews that section, or that subcategory's section, in the Run;
 *  its reasons from the one list for the way it went, below or above the forecast (#1500). The section and store come
 *  from the Run, whatever the page sent. Who explained it is its created_by. */
async function prepareDayExplanation(ctx: Context) {
  const { row, old } = ctx
  if (undoRetires(ctx, 'A day explanation is replaced by a later one, not retired')) return
  if (!ctx.isNew && !isPerson(ctx, old?.created_by)) ctx.reject("An explanation is its writer's own")
  // the Run's line (a subcategory's day) or any line of the store (a section's day); the section is checked against
  // the live org chart (reviews)
  const filters: [string, string, unknown][] = [['run_id', '=', row.run_id], ['store_code', '=', row.store_code],
    ...(row.subcategory_name ? [['subcategory_name', '=', row.subcategory_name] as [string, string, unknown]] : [])]
  const [line] = await ctx.documents.list!('forecasting.forecast_line_month', { fields: ['store_short_code', 'subcategory_name', 'subcategory_code'], filters, limit_page_length: 1 })
  if (!line) ctx.reject(`${String(row.subcategory_name || row.section_name || 'That section')} is not in Run ${String(row.run_id || '')}`)
  if (!String(row.section_name ?? '').trim()) ctx.reject('Say which section', { section_name: 'Required' })
  const p = await reviewer(ctx, line, 'explain_day')
  row.store_name = line.store_short_code
  // #1454: a subcategory's day is placed by its code for who may read it; a section's day by its store alone
  row.subcategory_code = row.subcategory_name ? line.subcategory_code ?? null : null
  row.explained_by_role = p.role
  if (!row.explained_date) ctx.reject('Say which day', { explained_date: 'Required' })
  if (row.direction !== 'below' && row.direction !== 'above') ctx.reject('Say whether the day went below or above the forecast', { direction: 'Required' })
  // #1500 C13: the same reasons as a change, for the way the day went; a day may also be explained by the reasons
  // used only in looking back (Sales data incomplete). A reason or a comment.
  // An edit that sends no reasons (only a note) keeps the ones saved, which the hook cannot read back.
  if (ctx.isNew || Array.isArray(row.reasons))
    await checkReasons(ctx, row.reasons, row.direction === 'above' ? 'more' : 'fewer', { explaining: true, comment: row.note, field: 'note' })
}

const ANSWERS = ['Forecast Creator', 'Forecast Reviewer']
/** A question on a line: asked by whoever may ask there (shared/can.ts), the asker being its created_by; answered
 *  (status, who, when) by the Forecast Creator or Reviewer roles, whose answer is a Comment on it; the asker only
 *  marks the answer seen. A question about a change (#1467: about 'change', naming the change and, in asked_of, the
 *  Person who made it) is answered the same way by that person, who must cover the line themselves. Who answered is
 *  the signed-in person, set here whenever a question moves to answered, whatever the page sent (#1498). */
async function prepareQuestion(ctx: Context) {
  const { row, old } = ctx
  if (undoRetires(ctx, 'A forecast question is answered or left open, not retired')) return
  if (ctx.isNew) {
    const line = await lineOf(ctx)
    await reviewer(ctx, line, 'ask')
    if (!String(row.question_text ?? '').trim()) ctx.reject('Write your question', { question_text: 'Required' })
    // The hook API cannot read forecast_change back (a Table with a sub-table), so the change and its maker are
    // taken as sent: a crafted request could only misaddress its own question, to someone who covers the line.
    if (row.about === 'change' && (!row.forecast_change || !String(row.asked_of ?? '').trim())) ctx.reject('A question about a change names the change and who made it', { forecast_change: 'Required' })
    if (row.about !== 'change') Object.assign(row, { forecast_change: null, asked_of: null })
    Object.assign(row, { question_status: 'open', answered_by: null, answered_by_role: null, answered_at: null, answer_seen_at: null, about: row.about || 'line' })
    return
  }
  // who answered is never the page's to say
  row.answered_by = old?.answered_by ?? null
  const answers = () => Object.assign(row, { answered_by: ctx.user, answered_at: new Date().toISOString() })
  const answering = !same(row.question_status, old?.question_status)
  if (ctx.roles.some(r => ANSWERS.includes(r))) {
    const moved = unchanged(ctx, ['question_status', 'answered_by', 'answered_by_role', 'answered_at'])
    if (moved.length) ctx.reject(`An answer changes the status and who answered, not ${moved.join(', ')}`)
    if (answering && row.question_status === 'answered') answers()
    return
  }
  // the line's code is stamped afresh from the Run (a question asked before 0.14.0 had none)
  const line = await lineOf(ctx)
  // the person a change's question was put to answers it, as themselves
  if (answering && old?.about === 'change' && old.asked_of && String(old.created_by) !== String(old.asked_of)) {
    if (!isPerson(ctx, old.asked_of)) ctx.reject('Only the person this question was put to answers it')
    await reviewer(ctx, line, 'ask', { row: old })
    const moved = unchanged(ctx, ['question_status', 'answered_by', 'answered_at', 'subcategory_code'])
    if (moved.length || row.question_status !== 'answered') ctx.reject('Answering a question marks it answered, by you, and nothing more')
    answers()
    return
  }
  if (!isPerson(ctx, old?.created_by)) ctx.reject('Only the person who asked marks the answer seen')
  await reviewer(ctx, line, 'ask', { row: old })
  const moved = unchanged(ctx, ['answer_seen_at', 'subcategory_code'])
  if (moved.length) ctx.reject('The asker only marks the answer seen')
}

export const platformVersion = '2026-10'
/** Today in India, YYYY-MM-DD. */
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
/** The app's read operations (/api/app_reads/forecasting/<name>). org_chart: several stores' org charts today, by
 *  store, from the instance's own Tables (baseTables.read), so a page knows each subcategory's section without reading
 *  them, for stores within the reader's places only (#1461). One read for all of a person's stores (TASK-00017).
 *  signed_in: the signed-in person on that org chart. */
export const reads = {
  org_chart: async (ctx: { payload: unknown; baseTables: Parameters<typeof orgChart>[0]; authorization: { places?: Parameters<typeof plantsIn>[0] }
    documents: { list(table: string, args: { fields: string[]; filters?: Filter[]; limit_page_length?: number }): Promise<Row[]> }; reject(message: string): never }): Promise<Record<string, OrgChart>> => {
    const asked = (ctx.payload as { stores?: unknown } | null)?.stores
    if (!Array.isArray(asked) || !asked.length || asked.length > 500) ctx.reject('Name a store by its site code, such as ATK, at most 500 stores')
    const asks = (asked as unknown[]).map(a => {
      const ask = a as { store?: unknown; codes?: unknown } | null
      const store = String(ask?.store ?? '')
      if (!/^[A-Z0-9]{2,8}$/.test(store)) ctx.reject('Name a store by its site code, such as ATK')
      // #1465: the subcategory codes the store's forecast lines carry, so one placed in no section keeps its heads
      const codes = ask?.codes ?? []
      if (!Array.isArray(codes) || codes.length > 5000 || !codes.every(c => typeof c === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(c)))
        ctx.reject('Name the subcategories by their codes, at most 5,000')
      return { store, sold: codes as string[] }
    })
    // #1461: a store's sections, Team Leaders and people only to someone whose places include it. The store is named by
    // its site code and a place by its plant codes, so the Run's own lines, which carry both, join them: a line of this
    // store at one of the reader's plants (the copies are narrowed to the same places again by the platform). Any store
    // outside them refuses the whole read.
    const plants = plantsIn(ctx.authorization.places)
    for (const store of new Set(asks.map(a => a.store))) {
      const [line] = plants.length ? await ctx.documents.list('forecasting.forecast_line_month', { fields: ['store_code'], limit_page_length: 1,
        filters: [['store_short_code', '=', store], ['store_code', 'in', plants]] }) : []
      if (!line) ctx.reject(`${store} is not one of your stores`)
    }
    return orgCharts(ctx.baseTables, asks, todayIST())
  },
  /** Who the signed-in person is on the org chart (#1438): their Employee rows and Chief Executive jobs, so each
   *  manager's page opens for them; an administrator also gets every Chief Executive, to view RB Review as one. */
  signed_in: (ctx: { user: string; roles?: string[]; baseTables?: Context['baseTables'] }) => signedIn(ctx.baseTables, ctx.user, ctx.roles ?? [], todayIST()),
  /** #1454: whether the person has any place on the org chart (the platform narrows every Table by them, scoped.ts). */
  my_places: (ctx: Parameters<typeof myPlaces>[0]) => myPlaces(ctx),
}
export const validators = {
  'forecasting.forecast_change': prepareChange, 'forecasting.reason': prepareReason, 'forecasting.forecast_line_review': prepareLineReview, 'forecasting.forecast_question': prepareQuestion, 'forecasting.day_explanation': prepareDayExplanation }
export const actions = {}
/** After a new load of the forecast copy (#1418's onNewLoad; Siraj, 28-Nov-2026): the people whose answer this load
 *  puts more than 10% from the figure they answered are told, one notice each (notices.ts), as the review decides.
 *  Moves are compared per month, store and subcategory: a new Run has a new run_id, so grouping by Run would make
 *  every subcategory look new. Reads the answers past their privacy (readsAllRows, ruled 28-Nov) and writes nothing:
 *  the review itself asks again (carry.ts). Each store's Store Manager today is told too, from the live org chart
 *  (baseTables, #1428), where the instance has it. */
interface JobContext {
  newLoad: { moves(o: { by: string[]; measure: string; threshold?: number }): Promise<{ group: Record<string, string | null>; before: string | null; after: string | null }[]> } | null
  documents: { list(table: string, args?: { filters?: [string, '=' | 'in', unknown][]; limit?: number }): Promise<Record<string, unknown>[]> }
  baseTables?: Context['baseTables']
  people: { list(): Promise<{ person: string; full_name: string | null }[]>; notify(person: string, message: { subject: string; body: string; email?: boolean; path?: string }): Promise<boolean> }
  setResult(s: string): void
}
export const jobs = {
  async carry_changes(ctx: JobContext) {
    if (!ctx.newLoad) return
    const moves = (await ctx.newLoad.moves({ by: ['forecast_month', 'store_code', 'store_short_code', 'subcategory_name'], measure: 'forecast_value_before_tax', threshold: 0 }))
      .filter(m => m.after != null)
    if (!moves.length) { ctx.setResult('Feather Forecast is unchanged'); return }
    // each Person and their name: an answer names who gave it by Person id (#1498)
    const people = Object.fromEntries((await ctx.people.list()).map(p => [p.person, p.full_name ?? '']))
    // each store's Store Managers today (the org chart names them; the store's short code is its Site)
    const managers: Record<string, string[]> = {}
    const base = ctx.baseTables
    if (base && (await (base.available?.('Job Assignment') ?? Promise.resolve(true))) && (await (base.available?.('Employee', ['person']) ?? Promise.resolve(true))))
      for (const [code, short] of new Map(moves.map(m => [String(m.group.store_code), String(m.group.store_short_code)]))) {
        // by their Employee row's Person, never their name (#1438): two managers can share one
        const ids = (await orgChart(base, short, todayIST())).storeManagerIds
        managers[code] = ids.length ? (await base.list('Employee', { fields: ['row_id', 'person'], filters: [['row_id', 'in', ids], ['status', '=', 'Current']], limit_page_length: 500 }))
          .map(e => String(e.person ?? '')).filter(Boolean) : []
      }
    let told = 0
    for (const month of [...new Set(moves.map(m => String(m.group.forecast_month).slice(0, 10)))]) {
      const mine = moves.filter(m => String(m.group.forecast_month).slice(0, 10) === month)
        .map(m => ({ store_code: String(m.group.store_code), subcategory_name: String(m.group.subcategory_name), before: m.before == null ? null : Number(m.before), after: Number(m.after) }))
      const answers = (await ctx.documents.list('forecasting.forecast_line_review', { filters: [['forecast_month', '=', month],
        ['subcategory_name', 'in', [...new Set(mine.map(m => m.subcategory_name))]]], limit: 50000 }))
        .map(r => ({ store_code: String(r.store_code), subcategory_name: String(r.subcategory_name), by: String(r.created_by ?? ''),
          forecast_month: r.forecast_month == null ? null : r.forecast_month instanceof Date ? r.forecast_month.toISOString().slice(0, 10) : String(r.forecast_month).slice(0, 10),
          engine_value_before_tax: r.engine_value_before_tax == null || r.engine_value_before_tax === '' ? null : Number(r.engine_value_before_tax) }))
      for (const n of noticesFor(mine, answers, month, people, managers)) if (await ctx.people.notify(n.person, { subject: n.subject, body: n.body, email: false, path: n.path })) told++
    }
    ctx.setResult(`${moves.length} subcategories changed; ${told} people told`)
  },
}
