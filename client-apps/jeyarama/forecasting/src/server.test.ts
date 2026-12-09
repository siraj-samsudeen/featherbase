// Who may do what on a line of the Run (server.ts): the signed-in person acts as their Person on the live org chart.
import { describe, expect, it } from 'vitest'
import { reads, validators, type Context } from './server'

// #1500: the one list of reasons, as forecasting.reason holds it (a retired row is not listed)
const REASONS: Record<string, unknown>[] = [
  { row_id: 'new_stock_arriving', label: 'New stock arriving', direction: 'more', used_in: 'both', status: 'official', merged_into: null },
  { row_id: 'stock_out_or_short', label: 'Stock out or short', direction: 'fewer', used_in: 'both', status: 'official', merged_into: null },
  { row_id: 'festival_or_event', label: 'Festival or event', direction: 'both', used_in: 'both', status: 'official', merged_into: null },
  { row_id: 'store_execution_gap', label: 'Store execution gap', direction: 'fewer', used_in: 'both', status: 'official', merged_into: null },
  { row_id: 'sales_data_incomplete', label: 'Sales data incomplete', direction: 'fewer', used_in: 'explaining_a_day', status: 'official', merged_into: null },
  { row_id: 'carried_over', label: 'Carried over', direction: null, used_in: null, status: 'official', merged_into: null },
  { row_id: 'water_logging', label: 'Water logging near store', direction: null, used_in: 'both', status: 'proposed', merged_into: null },
  { row_id: 'water_logged_road', label: 'Water logged road', direction: null, used_in: 'both', status: 'proposed', merged_into: 'water_logging' },
]
const given = (...codes: string[]) => codes.map(reason_code => ({ reason_code }))

describe('a day explanation (#1425)', () => {
  const LINES = [
    // the Run's lines, as the read-only copy holds them: no section (that comes live from the org chart)
    { run_id: 'r', store_code: '9001', store_short_code: 'North', subcategory_code: 'C1', subcategory_name: 'Kids Jean' },
    { run_id: 'r', store_code: '9001', store_short_code: 'North', subcategory_code: 'C3', subcategory_name: 'Kids Shirt' },
    // a line the Run merged from several codes: it has none
    { run_id: 'r', store_code: '9001', store_short_code: 'North', subcategory_code: null, subcategory_name: 'Kids Mixed' },
  ]
  const IDS: Record<string, string> = { u_tara: 'Tara', u_omar: 'Omar' }
  // the live org chart (#1428): Kids Jean (C1) sits in Kids, whose Team Leader is Tara; Kids Shirt (C3) in Tops
  const ORG: Record<string, Record<string, unknown>[]> = {
    Site: [{ row_id: 'North', name: 'North', operating_region: 'R' }],
    Section: [{ row_id: 'N-Kids', name: 'Kids', site: 'North', floor: 'N-1F', status: 'Active' }, { row_id: 'N-Tops', name: 'Tops', site: 'North', floor: 'N-1F', status: 'Active' }],
    'Store Floor': [{ row_id: 'N-1F', name: 'First Floor', site: 'North', floor_order: 1 }],
    'Section Subcategory': [{ store: 'North', subcategory: 'C1', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null }, { store: 'North', subcategory: 'C3', section: 'N-Tops', starts_on: '2026-01-01', ends_on: null }],
    // a second Tara (E6, Person u_tara2) leads Tops: she shares the first Tara's name, not her section (#1430)
    'Job Assignment': [{ employee: 'E1', job: 'Team Leader', site: 'North', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E6', job: 'Team Leader', site: 'North', section: 'N-Tops', starts_on: '2026-01-01', ends_on: null }],
    // each employee signs in as their Person (#1430)
    Employee: [{ row_id: 'E1', name: 'Tara', person: 'u_tara', status: 'Current' }, { row_id: 'E2', name: 'Omar', person: 'u_omar', status: 'Current' },
      { row_id: 'E6', name: 'Tara', person: 'u_tara2', status: 'Current' }],
  }
  const baseTables = { list: async (table: string, args: { filters?: [string, string, unknown][] }) =>
    (ORG[table] ?? []).filter(r => (args.filters ?? []).every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v))) }
  const list = async (table: string, args: { filters?: [string, string, unknown][] }) => {
    const rows: Record<string, unknown>[] = table === 'forecasting.forecast_line_month' ? LINES : table === 'forecasting.reason' ? REASONS : []
    return rows.filter(r => (args.filters ?? []).every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v)))
  }
  // each call saves its own copy of the row, so the shared fixture is never stamped by an earlier call
  function call(user: string, sent: Record<string, unknown>, old?: Record<string, unknown>, base: Context['baseTables'] | null = baseTables) {
    const row = { ...sent }
    const ctx: Context = { user, roles: user === 'Administrator' ? ['System Manager'] : ['Forecasting Member'], isNew: !old, row, old,
      documents: { members: async () => Object.entries(IDS).map(([row_id, full_name]) => ({ row_id, full_name })), list }, baseTables: base ?? undefined,
      reject(message: string): never { throw new Error(message) } }
    return validators['forecasting.day_explanation'](ctx).then(() => row)
  }
  const day = { run_id: 'r', store_code: '9001', section_name: 'Kids', subcategory_name: null, explained_date: '2026-11-03', direction: 'below',
    reasons: given('store_execution_gap'), note: 'Rain all evening' }

  it('knows the signed-in person by their Person, not their name: two Team Leaders named Tara each keep to their own section (#1430)', async () => {
    await expect(call('u_tara2', day)).rejects.toThrow(/outside it/)
    await expect(call('u_tara2', { ...day, section_name: 'Tops' })).resolves.toMatchObject({ section_name: 'Tops' })
    await expect(call('u_tara', { ...day, section_name: 'Tops' })).rejects.toThrow(/outside it/)
  })
  it('refuses a sign-in that is not linked to an employee (#1430)', async () => {
    await expect(call('u_nobody', day)).rejects.toThrow(/not linked to an employee/)
  })

  it("is a Team Leader's of that store, for a section's day or one of its subcategories' days, the store taken from the Run", async () => {
    await expect(call('u_tara', day)).resolves.toMatchObject({ store_name: 'North', section_name: 'Kids', explained_by_role: 'Team Leader' })
    await expect(call('u_tara', { ...day, subcategory_name: 'Kids Jean' })).resolves.toMatchObject({ store_name: 'North' })
  })
  it("never stores a name: who explained a day is the row's created_by", async () => {
    await expect(call('u_tara', day)).resolves.not.toHaveProperty('explained_by')
  })
  it('refuses a subcategory not in the Run, and a day with no section', async () => {
    await expect(call('u_tara', { ...day, subcategory_name: 'Kids Sock' })).rejects.toThrow(/not in Run r/)
    await expect(call('u_tara', { ...day, section_name: '' })).rejects.toThrow(/which section/)
  })
  it("refuses another section's day, or a subcategory of another section, in the same store: the live org chart (#1428)", async () => {
    await expect(call('u_tara', { ...day, section_name: 'Tops' })).rejects.toThrow(/outside it/)
    await expect(call('u_tara', { ...day, subcategory_name: 'Kids Shirt' })).rejects.toThrow(/outside it/)
  })
  it("files a subcategory's day under its section today, whatever the page sent; refuses a merged line, and refuses without the org chart on a real instance", async () => {
    await expect(call('u_tara', { ...day, subcategory_name: 'Kids Jean', section_name: 'Tops' })).resolves.toMatchObject({ section_name: 'Kids' })
    await expect(call('u_tara', { ...day, subcategory_name: 'Kids Mixed' })).rejects.toThrow(/outside it/)
    await expect(call('u_tara', day, undefined, null)).rejects.toThrow(/org chart cannot be read/)
  })
  it('refuses a System Manager with no place on the org chart, storing nothing (#1498)', async () => {
    await expect(call('Administrator', day)).rejects.toThrow(/not linked to an employee/)
    // the refusal comes before any role (such as "Team Leader") is filled in
    const row = { ...day }
    const ctx: Context = { user: 'Administrator', roles: ['System Manager'], isNew: true, row, documents: { members: async () => [], list }, baseTables, reject(message: string): never { throw new Error(message) } }
    await expect(validators['forecasting.day_explanation'](ctx)).rejects.toThrow(/not linked/)
    expect(row).not.toHaveProperty('explained_by_role')
  })
  it('keeps an edit to its writer, by Person: a namesake cannot edit it (#1498)', async () => {
    await expect(call('u_tara2', { ...day, section_name: 'Tops' }, { ...day, row_id: 'DE-1', created_by: 'u_tara' })).rejects.toThrow(/writer's own/)
    await expect(call('u_tara', { ...day, note: 'Rain' }, { ...day, row_id: 'DE-1', created_by: 'u_tara' })).resolves.toMatchObject({ note: 'Rain' })
  })
  it("takes its reasons from the one list, for the way the day went (#1500 C13), including those used only in looking back", async () => {
    await expect(call('u_tara', { ...day, reasons: given('store_execution_gap', 'sales_data_incomplete') })).resolves.toBeTruthy()
    await expect(call('u_tara', { ...day, direction: 'above', reasons: given('festival_or_event', 'new_stock_arriving') })).resolves.toMatchObject({ direction: 'above' })
    await expect(call('u_tara', { ...day, direction: 'above' })).rejects.toThrow(/Store execution gap is a reason for fewer sales/)
    await expect(call('u_tara', { ...day, reasons: given('no_such_reason') })).rejects.toThrow(/not a reason that can be given/)
    await expect(call('u_tara', { ...day, direction: '' })).rejects.toThrow(/below or above/)
  })
  it('needs a reason or a comment: either alone will do (#1500 C11)', async () => {
    await expect(call('u_tara', { ...day, reasons: [], note: '' })).rejects.toThrow(/Tick a reason, or write a comment/)
    await expect(call('u_tara', { ...day, reasons: [], note: 'Power cut from 4 pm' })).resolves.toBeTruthy()
    await expect(call('u_tara', { ...day, note: '' })).resolves.toBeTruthy()
  })
})

// #1442: who moves a forecast_change's status. Made-up people and lines: Tara leads Kids at North; Omar is North's
// Store Manager, Sam another store's; Priya is the category head of Kids Jean (C1) only; Lena the Chief Executive.
describe('a change on the managers\' pages (#1442)', () => {
  const LINES = [
    { row_id: 'L1', run_id: 'r', store_code: '9001', store_short_code: 'North', subcategory_code: 'C1', division_name: 'D', subdivision_name: 'S', category_name: 'Kids Bottom',
      subcategory_name: 'Kids Jean', forecast_month: '2026-12-01', forecast_value_before_tax: 100000, forecast_qty: 100 },
    { row_id: 'L3', run_id: 'r', store_code: '9001', store_short_code: 'North', subcategory_code: 'C3', division_name: 'D', subdivision_name: 'S', category_name: 'Kids Top',
      subcategory_name: 'Kids Shirt', forecast_month: '2026-12-01', forecast_value_before_tax: 50000, forecast_qty: 40 },
  ]
  const IDS: Record<string, string> = { u_tara: 'Tara', u_omar: 'Omar', u_sam: 'Sam', u_priya: 'Priya', u_lena: 'Lena' }
  const ORG: Record<string, Record<string, unknown>[]> = {
    Site: [{ row_id: 'North', name: 'North', operating_region: 'R' }],
    Section: [{ row_id: 'N-Kids', name: 'Kids', site: 'North', floor: null, status: 'Active' }, { row_id: 'S-Kids', name: 'Kids', site: 'South', floor: null, status: 'Active' }],
    'Store Floor': [],
    'Section Subcategory': [{ store: 'North', subcategory: 'C1', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null }],
    'Job Assignment': [{ employee: 'E1', job: 'Team Leader', site: 'North', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E2', job: 'Store Manager', site: 'North', section: null, starts_on: '2026-01-01', ends_on: null },
      { employee: 'E4', job: 'Store Manager', site: 'South', section: null, starts_on: '2026-01-01', ends_on: null },
      // the Chief Executive is a Director on the org chart (#1438)
      { employee: 'E5', job: 'Director', site: 'HO', section: null, starts_on: '2026-01-01', ends_on: null },
      // #1430: another Tara (E8) leads Kids at South; Ravi (E9) leads Kids at South and also manages North
      { employee: 'E8', job: 'Team Leader', site: 'South', section: 'S-Kids', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E9', job: 'Team Leader', site: 'South', section: 'S-Kids', starts_on: '2026-01-01', ends_on: null },
      { employee: 'E9', job: 'Store Manager', site: 'North', section: null, starts_on: '2026-01-01', ends_on: null }],
    'Merchandise Assignment': [{ employee: 'E3', responsibility: 'Category head', operating_region: 'R', category: null, subcategory: 'C1', starts_on: '2026-01-01', ends_on: null }],
    Subcategory: [{ row_id: 'C1', category: 'K' }, { row_id: 'C3', category: 'K2' }],
    Employee: [{ row_id: 'E1', name: 'Tara', person: 'u_tara', status: 'Current' }, { row_id: 'E2', name: 'Omar', person: 'u_omar', status: 'Current' },
      { row_id: 'E3', name: 'Priya', person: 'u_priya', status: 'Current' }, { row_id: 'E4', name: 'Sam', person: 'u_sam', status: 'Current' },
      { row_id: 'E5', name: 'Lena', person: 'u_lena', status: 'Current' }, { row_id: 'E7', name: 'Priya', person: 'u_priya2', status: 'Current' },
      { row_id: 'E8', name: 'Tara', person: 'u_tara_south', status: 'Current' }, { row_id: 'E9', name: 'Ravi', person: 'u_ravi', status: 'Current' }],
  }
  const match = (r: Record<string, unknown>, filters: [string, string, unknown][] = []) =>
    filters.every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v))
  const baseTables = { list: async (table: string, args: { filters?: [string, string, unknown][] }) => (ORG[table] ?? []).filter(r => match(r, args.filters)) }
  const list = async (table: string, args: { filters?: [string, string, unknown][] }) => {
    const rows: Record<string, unknown>[] = table === 'forecasting.forecast_line_month' ? LINES : table === 'forecasting.reason' ? REASONS : []
    return rows.filter(r => match(r, args.filters))
  }
  function call(table: keyof typeof validators, user: string, row: Record<string, unknown>, old?: Record<string, unknown>) {
    const ctx: Context = { user, roles: user === 'Administrator' ? ['System Manager'] : ['Forecasting Member'], isNew: !old, row: { ...old, ...row }, old,
      documents: { members: async () => Object.entries(IDS).map(([row_id, full_name]) => ({ row_id, full_name })), list }, baseTables,
      reject(message: string): never { throw new Error(message) } }
    return validators[table](ctx).then(() => ctx.row)
  }
  // a change names who sent it by its created_by and who decided it by decided_by, both Person ids (#1498)
  const ask = { run_id: 'r', store_code: '9001', category_name: 'Kids Bottom', subcategory_name: 'Kids Jean', change_scope: 'month', change_method: 'set_value',
    set_value_before_tax: 80000, explanation: 'Stock arriving late', change_status: 'sent' }
  const sent = { ...ask, row_id: 'CH-1', division_name: 'D', subdivision_name: 'S', proposed_by_role: 'Team Leader', engine_value_before_tax: 100000, changed_value_before_tax: 80000,
    created_by: 'u_tara', decided_by: null, decided_at: null, decision_note: null }
  const approved = { ...sent, change_status: 'approved', decided_by: 'u_omar', decided_at: '2026-12-02T10:00:00Z' }

  describe('a new change', () => {
    // #1500: Feather Forecast for Kids Jean is ₹1,00,000 in this Run; 80,000 is fewer sales, 1,20,000 more
    it('gives a reason or a comment, either alone (#1500 C11)', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '' })).rejects.toThrow(/Tick a reason, or write a comment/)
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '', reasons: given('stock_out_or_short') })).resolves.toMatchObject({ change_status: 'sent' })
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: 'Range ends on the 20th', reasons: [] })).resolves.toMatchObject({ change_status: 'sent' })
    })
    it("offers only the reasons for the way the number went, never a day-only one (#1500 C10)", async () => {
      const up = { ...ask, set_value_before_tax: 120000, explanation: '' }
      await expect(call('forecasting.forecast_change', 'u_tara', { ...up, reasons: given('new_stock_arriving', 'festival_or_event') })).resolves.toBeTruthy()
      await expect(call('forecasting.forecast_change', 'u_tara', { ...up, reasons: given('stock_out_or_short') })).rejects.toThrow(/Stock out or short is a reason for fewer sales/)
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '', reasons: given('new_stock_arriving') })).rejects.toThrow(/is a reason for more sales/)
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '', reasons: given('sales_data_incomplete') })).rejects.toThrow(/explains a day/)
    })
    it('takes an official reason whose direction is not filled in yet either way', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '', reasons: given('carried_over') })).resolves.toBeTruthy()
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, set_value_before_tax: 120000, explanation: '', reasons: given('carried_over') })).resolves.toBeTruthy()
    })
    it('takes a proposed reason either way, but never a merged one; refuses a number that is Feather Forecast', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '', reasons: given('water_logging') })).resolves.toBeTruthy()
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, explanation: '', reasons: given('water_logged_road') })).rejects.toThrow(/merged into another reason/)
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, set_value_before_tax: 100000 })).rejects.toThrow(/nothing to change/)
    })
    it("is sent by a Team Leader, and final when a manager makes it", async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', ask)).resolves.toMatchObject({ change_status: 'sent', proposed_by_role: 'Team Leader' })
      await expect(call('forecasting.forecast_change', 'u_omar', ask)).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Store Manager' })
      await expect(call('forecasting.forecast_change', 'u_priya', ask)).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Category Head' })
      await expect(call('forecasting.forecast_change', 'u_lena', { ...ask, subcategory_name: 'Kids Shirt' })).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Chief Executive' })
    })
    it('takes its role and status from the org chart, whatever the page sent', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', { ...ask, proposed_by_role: 'Store Manager', change_status: 'approved' })).resolves.toMatchObject({ change_status: 'sent', proposed_by_role: 'Team Leader' })
    })
    it("does not let someone who only shares a category head's name act as her (#1430)", async () => {
      await expect(call('forecasting.forecast_change', 'u_priya2', ask)).rejects.toThrow(/no forecasting job/)
    })
    it('refuses a System Manager with no place on the org chart, storing nothing (#1498)', async () => {
      const row = { ...ask, proposed_by_role: 'Store Manager' }
      const ctx: Context = { user: 'Administrator', roles: ['System Manager'], isNew: true, row, documents: { members: async () => [], list }, baseTables,
        reject(message: string): never { throw new Error(message) } }
      await expect(validators['forecasting.forecast_change'](ctx)).rejects.toThrow(/not linked to an employee/)
      // the save is refused before any role (such as "Team Leader") or figure is filled in
      expect(row).toMatchObject({ proposed_by_role: 'Store Manager', change_status: 'sent' })
      expect(row).not.toHaveProperty('engine_value_before_tax')
    })
    it("keeps a category head to their merchandise and a Store Manager to their store", async () => {
      await expect(call('forecasting.forecast_change', 'u_priya', { ...ask, subcategory_name: 'Kids Shirt' })).rejects.toThrow(/outside it/)
      await expect(call('forecasting.forecast_change', 'u_sam', ask)).rejects.toThrow(/outside it/)
    })
    it('lets a category head and the Chief Executive ask a question on a line they review', async () => {
      const q = { run_id: 'r', store_code: '9001', category_name: 'Kids Bottom', subcategory_name: 'Kids Jean', question_text: 'Why so high?' }
      await expect(call('forecasting.forecast_question', 'u_priya', q)).resolves.toMatchObject({ question_status: 'open' })
      await expect(call('forecasting.forecast_question', 'u_lena', q)).resolves.toMatchObject({ question_status: 'open' })
      await expect(call('forecasting.forecast_question', 'u_priya', { ...q, subcategory_name: 'Kids Shirt' })).rejects.toThrow(/outside it/)
    })
  })

  // #1509: one line of a change to a total, sharing the batch that names the total (shared/totals.ts)
  describe('a line of a change to a total (#1509)', () => {
    const line = (batch: unknown, more: Record<string, unknown> = {}) => ({ ...ask, change_status: 'approved', change_batch: batch, ...more })
    it('is final for a Store Manager changing their store, floor or section, never a category', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Store=North'))).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Store Manager', change_batch: 'T~ab12cd~Store=North' })
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Store=North/Section=Kids'))).resolves.toMatchObject({ change_status: 'approved' })
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Category=Kids%20Bottom'))).rejects.toThrow(/A Store Manager does not change a Category total/)
    })
    it("is a category head's for their category only, and RB's for any total", async () => {
      await expect(call('forecasting.forecast_change', 'u_priya', line('T~ab12cd~Category=Kids%20Bottom'))).resolves.toMatchObject({ proposed_by_role: 'Category Head' })
      await expect(call('forecasting.forecast_change', 'u_priya', line('T~ab12cd~Store=North'))).rejects.toThrow(/does not change a Store total/)
      await expect(call('forecasting.forecast_change', 'u_lena', line('T~ab12cd~Region=R', { subcategory_name: 'Kids Shirt' }))).resolves.toMatchObject({ proposed_by_role: 'Chief Executive' })
    })
    it("is sent for approval when a Team Leader changes an LOB's, main category's or category's total in their own section", async () => {
      for (const at of ['Division=Fashion', 'Subdivision=Kids', 'Category=Kids%20Bottom']) {
        const batch = `T~ab12cd~Store=North/Section=Kids/${at}`
        await expect(call('forecasting.forecast_change', 'u_tara', line(batch))).resolves.toMatchObject({ change_status: 'sent', proposed_by_role: 'Team Leader', change_batch: batch })
      }
    })
    it('is refused to a Team Leader at any other level, though they may change the line on its own', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', line('T~ab12cd~Section=Kids'))).rejects.toThrow(/A Team Leader does not change a Section total/)
      await expect(call('forecasting.forecast_change', 'u_tara', line('T~ab12cd~Store=North'))).rejects.toThrow(/A Team Leader does not change a Store total/)
      await expect(call('forecasting.forecast_change', 'u_tara', ask)).resolves.toMatchObject({ change_status: 'sent' })
    })
    it('names a total the batch can be read as; a batch that is not one is refused', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Planet=Earth'))).rejects.toThrow(/does not name a total/)
      await expect(call('forecasting.forecast_change', 'u_omar', line('some-batch'))).rejects.toThrow(/does not name a total/)
      // no batch: an ordinary change, as before
      await expect(call('forecasting.forecast_change', 'u_omar', line(null))).resolves.toMatchObject({ change_batch: null })
    })
    it('keeps the reasons by direction and the comment rule (#1500), one reason set for the whole batch', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Store=North', { explanation: '' }))).rejects.toThrow(/Tick a reason, or write a comment/)
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Store=North', { explanation: '', reasons: given('new_stock_arriving') }))).rejects.toThrow(/is a reason for more sales/)
      await expect(call('forecasting.forecast_change', 'u_omar', line('T~ab12cd~Store=North', { explanation: '', reasons: given('stock_out_or_short') }))).resolves.toBeTruthy()
    })
  })

  describe("a sent change's status", () => {
    it("is approved or rejected by the store's Store Manager, who is stamped as deciding by Person", async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved' }, sent)).resolves.toMatchObject({ change_status: 'approved', decided_by: 'u_omar', decided_at: expect.any(String) })
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'rejected', decision_note: 'Stock is here' }, sent)).resolves.toMatchObject({ change_status: 'rejected', decided_by: 'u_omar' })
    })
    it('stamps who decided from the signed-in person, whatever the page sent (#1498)', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved', decided_by: 'u_ravi' }, sent)).resolves.toMatchObject({ decided_by: 'u_omar' })
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved', decided_by: 'Omar' }, sent)).resolves.toMatchObject({ decided_by: 'u_omar' })
    })
    it('is not decided by a Team Leader, another store\'s manager, a category head or the Chief Executive', async () => {
      await expect(call('forecasting.forecast_change', 'u_sam', { change_status: 'approved' }, sent)).rejects.toThrow(/outside it/)
      await expect(call('forecasting.forecast_change', 'u_priya', { change_status: 'approved' }, sent)).rejects.toThrow(/Store Manager decides/)
      await expect(call('forecasting.forecast_change', 'u_lena', { change_status: 'rejected', decision_note: 'no' }, sent)).rejects.toThrow(/Store Manager decides/)
    })
    it('is sent back only with a reason', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'rejected', decision_note: ' ' }, sent)).rejects.toThrow(/Say why/)
    })
    it("is replaced by the Store Manager's own number, or by the sender's next one", async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'replaced' }, sent)).resolves.toMatchObject({ change_status: 'replaced', decided_by: 'u_omar' })
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'replaced', decided_by: 'u_omar' }, sent)).resolves.toMatchObject({ change_status: 'replaced', decided_by: null })
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'withdrawn' }, sent)).resolves.toMatchObject({ change_status: 'withdrawn' })
    })
    it('is decided by someone holding several jobs, in the one that holds the line (#1430)', async () => {
      await expect(call('forecasting.forecast_change', 'u_ravi', { change_status: 'approved' }, sent)).resolves.toMatchObject({ decided_by: 'u_ravi' })
    })
    it('keeps its numbers: a change is never edited once sent', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved', changed_value_before_tax: 1 }, sent)).rejects.toThrow(/cannot change once it is sent/)
      await expect(call('forecasting.forecast_change', 'u_tara', { set_value_before_tax: 1 }, sent)).rejects.toThrow(/not edited/)
    })
  })

  // #1498: two people who share a name are two Person ids. A second Omar (E11, u_omar2) is also North's Store Manager;
  // the second Tara (u_tara_south) leads Kids at South.
  describe('the approval rules compare Person ids, never names (#1498)', () => {
    const withOmar2 = async (work: () => Promise<void>) => {
      const e = { row_id: 'E11', name: 'Omar', person: 'u_omar2', status: 'Current' }, j = { employee: 'E11', job: 'Store Manager', site: 'North', section: null, starts_on: '2026-01-01', ends_on: null }
      ORG.Employee.push(e); ORG['Job Assignment'].push(j)
      try { await work() } finally { ORG.Employee = ORG.Employee.filter(r => r !== e); ORG['Job Assignment'] = ORG['Job Assignment'].filter(r => r !== j) }
    }
    it('lets only the sender withdraw a change, not someone who shares their name', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara_south', { change_status: 'withdrawn' }, sent)).rejects.toThrow('Only the person who sent a change takes it back')
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'withdrawn' }, sent)).rejects.toThrow('Only the person who sent a change takes it back')
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'withdrawn' }, sent)).resolves.toMatchObject({ change_status: 'withdrawn' })
    })
    it('refuses the sender deciding their own change, while their namesake decides it', () => withOmar2(async () => {
      const fromOmar2 = { ...sent, created_by: 'u_omar2' }
      await expect(call('forecasting.forecast_change', 'u_omar2', { change_status: 'approved' }, fromOmar2)).rejects.toThrow('A change is decided by someone other than the person who sent it')
      await expect(call('forecasting.forecast_change', 'u_omar2', { change_status: 'rejected', decision_note: 'no' }, fromOmar2)).rejects.toThrow('A change is decided by someone other than the person who sent it')
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved' }, fromOmar2)).resolves.toMatchObject({ decided_by: 'u_omar' })
    }))
    it('lets only the person who decided take the decision back, not a namesake who also decides there', () => withOmar2(async () => {
      await expect(call('forecasting.forecast_change', 'u_omar2', { change_status: 'sent' }, approved)).rejects.toThrow('Only the person who decided this change takes it back')
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'sent' }, approved)).resolves.toMatchObject({ change_status: 'sent', decided_by: null, decided_at: null })
    }))
  })

  describe('who decides, and who only reviews', () => {
    it('is the Store Manager only: a Department Manager of the store does not decide', async () => {
      // Dev is the Department Manager of North's Kids department on the live org chart (#1430, #1467)
      ORG.Employee.push({ row_id: 'E10', name: 'Dev', person: 'u_dev', status: 'Current' })
      ORG['Job Assignment'].push({ employee: 'E10', job: 'Department Manager', site: 'North', section: null, starts_on: '2026-01-01', ends_on: null })
      ORG.Department = [{ row_id: 'DEP-1', store: 'North', manager: 'E10', starts_on: '2026-01-01', ends_on: null }]
      ORG['Department Section'] = [{ store: 'North', department: 'DEP-1', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null }]
      try { await expect(call('forecasting.forecast_change', 'u_dev', { change_status: 'approved' }, sent)).rejects.toThrow(/Store Manager decides/) }
      finally { ORG.Employee.pop(); ORG['Job Assignment'].pop(); delete ORG.Department; delete ORG['Department Section'] }
    })
    it("keeps line answers and day explanations to Team Leaders and Store Managers: a category head or the Chief Executive changes and asks, nothing more", async () => {
      const review = { run_id: 'r', store_code: '9001', category_name: 'Kids Bottom', subcategory_name: 'Kids Jean', answer: 'accepted' }
      await expect(call('forecasting.forecast_line_review', 'u_lena', review)).rejects.toThrow(/looks at a section's page/)
      await expect(call('forecasting.forecast_line_review', 'u_priya', review)).rejects.toThrow(/looks at a section's page/)
      await expect(call('forecasting.forecast_line_review', 'u_omar', review)).resolves.toMatchObject({ reviewer_role: 'Store Manager' })
      const day = { run_id: 'r', store_code: '9001', section_name: 'Kids', subcategory_name: null, explained_date: '2026-12-03', direction: 'below',
        reasons: given('store_execution_gap') }
      await expect(call('forecasting.day_explanation', 'u_lena', day)).rejects.toThrow(/does not explain a day/)
    })
    it("keeps a line answer to the person who gave it, by Person (#1498)", async () => {
      const review = { run_id: 'r', store_code: '9001', category_name: 'Kids Bottom', subcategory_name: 'Kids Jean', answer: 'accepted' }
      const given = { ...review, row_id: 'LR-1', created_by: 'u_tara' }
      await expect(call('forecasting.forecast_line_review', 'u_omar', review, given)).rejects.toThrow(/reviewer's own/)
      await expect(call('forecasting.forecast_line_review', 'u_tara', review, given)).resolves.toMatchObject({ reviewer_role: 'Team Leader' })
    })
  })

  // #1467 (the owner's rules, 29-Nov-2026). More made-up people at North: Farid manages the floor Kids is on, Deepa
  // the department Kids is in, Devi is section staff in Kids; Sunil heads subdivision S, Dina division D.
  describe('the approval rules of 29-Nov-2026 (#1467)', () => {
    const more = () => {
      const kids = ORG.Section.find(x => x.row_id === 'N-Kids')!
      kids.floor = 'N-1F'
      const added: [string, Record<string, unknown>[]][] = [
        ['Employee', [{ row_id: 'E20', name: 'Farid', person: 'u_farid', status: 'Current' }, { row_id: 'E21', name: 'Deepa', person: 'u_deepa', status: 'Current' },
          { row_id: 'E22', name: 'Devi', person: 'u_devi', status: 'Current' }, { row_id: 'E23', name: 'Sunil', person: 'u_sunil', status: 'Current' }, { row_id: 'E24', name: 'Dina', person: 'u_dina', status: 'Current' }]],
        ['Job Assignment', [{ employee: 'E20', job: 'Floor Manager', site: 'North', floor: 'N-1F', section: null, starts_on: '2026-01-01', ends_on: null },
          { employee: 'E21', job: 'Department Manager', site: 'North', section: null, starts_on: '2026-01-01', ends_on: null },
          { employee: 'E22', job: 'Staff', site: 'North', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null }]],
        ['Department', [{ row_id: 'DEP-K', store: 'North', manager: 'E21', starts_on: '2026-01-01', ends_on: null }]],
        ['Department Section', [{ store: 'North', department: 'DEP-K', section: 'N-Kids', starts_on: '2026-01-01', ends_on: null }]],
        ['Merchandise Assignment', [{ employee: 'E23', responsibility: 'Subdivision head', operating_region: 'R', subdivision: 'SD', starts_on: '2026-01-01', ends_on: null },
          { employee: 'E24', responsibility: 'Division head', operating_region: 'R', division: 'DV', starts_on: '2026-01-01', ends_on: null }]],
      ]
      const subs = ORG.Subcategory.map(x => ({ ...x }))
      // Kids Shirt (C3) is placed in Tops, a section with no Team Leader, and sits under subdivision SD of division DV; Kids Jean (C1) under DV only
      ORG.Subcategory = [{ row_id: 'C1', category: 'K', subdivision: 'SD-other', division: 'DV' }, { row_id: 'C3', category: 'K2', subdivision: 'SD', division: 'DV' }]
      ORG.Section.push({ row_id: 'N-Tops', name: 'Tops', site: 'North', floor: 'N-2F', status: 'Active' })
      ORG['Section Subcategory'].push({ store: 'North', subcategory: 'C3', section: 'N-Tops', starts_on: '2026-01-01', ends_on: null })
      for (const [t, rows] of added) ORG[t] = [...(ORG[t] ?? []), ...rows]
      return () => { for (const [t, rows] of added) ORG[t] = ORG[t].filter(r => !rows.includes(r)); ORG.Subcategory = subs; kids.floor = null; ORG.Section.pop(); ORG['Section Subcategory'].pop() }
    }
    const withMore = async (work: () => Promise<void>) => { const undo = more(); try { await work() } finally { undo() } }
    const change = (user: string, more: Record<string, unknown> = {}) => call('forecasting.forecast_change', user, { ...ask, ...more })

    it("sends a change up from anyone under the Store Manager, in their own area: a Floor Manager, a Department Manager, section staff", () => withMore(async () => {
      await expect(change('u_farid')).resolves.toMatchObject({ change_status: 'sent', proposed_by_role: 'Floor Manager' })
      await expect(change('u_deepa')).resolves.toMatchObject({ change_status: 'sent', proposed_by_role: 'Department Manager' })
      await expect(change('u_devi')).resolves.toMatchObject({ change_status: 'sent', proposed_by_role: 'Staff' })
      // Kids Shirt is in Tops, on another floor and in no department of theirs
      for (const user of ['u_farid', 'u_deepa', 'u_devi']) await expect(change(user, { subcategory_name: 'Kids Shirt' })).rejects.toThrow(/outside it/)
    }))
    it("lets the store's Store Manager decide a Floor Manager's change, and nobody else", () => withMore(async () => {
      const fromFloor = { ...sent, created_by: 'u_farid', proposed_by_role: 'Floor Manager' }
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved' }, fromFloor)).resolves.toMatchObject({ change_status: 'approved', decided_by: 'u_omar' })
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'rejected', decision_note: 'Stock is here' }, fromFloor)).resolves.toMatchObject({ change_status: 'rejected' })
      for (const user of ['u_deepa', 'u_tara', 'u_priya', 'u_lena'])
        await expect(call('forecasting.forecast_change', user, { change_status: 'approved' }, fromFloor)).rejects.toThrow(/Store Manager decides/)
      // Dina's division holds the line, but it is Priya's subcategory: not hers at all
      await expect(call('forecasting.forecast_change', 'u_dina', { change_status: 'approved' }, fromFloor)).rejects.toThrow(/outside it/)
      // once approved it is the Store Manager's to undo, never the Floor Manager's to withdraw
      await expect(call('forecasting.forecast_change', 'u_farid', { change_status: 'withdrawn' }, { ...fromFloor, change_status: 'approved', decided_by: 'u_omar' })).rejects.toThrow(/person who approved it/)
    }))
    it('makes a subdivision head\'s and a division head\'s change final, each on the subcategories that are theirs: the most specific row wins', () => withMore(async () => {
      // Kids Jean (C1) is Priya's by her subcategory row, though it is in Dina's division
      await expect(change('u_priya')).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Category Head' })
      await expect(change('u_dina')).rejects.toThrow(/outside it/)
      // Kids Shirt (C3) is in Sunil's subdivision, which is more specific than Dina's division
      await expect(change('u_sunil', { subcategory_name: 'Kids Shirt' })).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Subdivision Head' })
      await expect(change('u_dina', { subcategory_name: 'Kids Shirt' })).rejects.toThrow(/outside it/)
      ORG['Merchandise Assignment'] = ORG['Merchandise Assignment'].filter(m => m.employee !== 'E23')
      await expect(change('u_dina', { subcategory_name: 'Kids Shirt' })).resolves.toMatchObject({ change_status: 'approved', proposed_by_role: 'Division Head' })
    }))
    it("takes a section's answers and its days from its own people; a head answers on no section's page", () => withMore(async () => {
      const review = { run_id: 'r', store_code: '9001', category_name: 'Kids Bottom', subcategory_name: 'Kids Jean', answer: 'accepted' }
      await expect(call('forecasting.forecast_line_review', 'u_farid', review)).resolves.toMatchObject({ reviewer_role: 'Floor Manager' })
      await expect(call('forecasting.forecast_line_review', 'u_devi', review)).resolves.toMatchObject({ reviewer_role: 'Staff' })
      await expect(call('forecasting.forecast_line_review', 'u_priya', review)).rejects.toThrow(/looks at a section's page/)
      const day = { run_id: 'r', store_code: '9001', section_name: 'Kids', subcategory_name: null, explained_date: '2026-12-03', direction: 'below', reasons: given('store_execution_gap') }
      await expect(call('forecasting.day_explanation', 'u_deepa', day)).resolves.toMatchObject({ explained_by_role: 'Department Manager' })
      await expect(call('forecasting.day_explanation', 'u_farid', { ...day, section_name: 'Tops' })).rejects.toThrow(/outside it/)
      await expect(call('forecasting.day_explanation', 'u_priya', { ...day, subcategory_name: 'Kids Jean' })).rejects.toThrow(/does not explain a day/)
    }))
    it('puts a question about a change to the person who made it, by Person, who answers it as themselves', () => withMore(async () => {
      const q = { run_id: 'r', store_code: '9001', category_name: 'Kids Bottom', subcategory_name: 'Kids Jean', question_text: 'Why 20% down?', about: 'change', forecast_change: 'CH-9', asked_of: 'u_omar' }
      await expect(call('forecasting.forecast_question', 'u_priya', q)).resolves.toMatchObject({ question_status: 'open', about: 'change', forecast_change: 'CH-9', asked_of: 'u_omar' })
      await expect(call('forecasting.forecast_question', 'u_priya', { ...q, forecast_change: null })).rejects.toThrow(/names the change/)
      // a question on a line names no change
      await expect(call('forecasting.forecast_question', 'u_priya', { ...q, about: 'line' })).resolves.toMatchObject({ forecast_change: null, asked_of: null })
      const asked = { ...q, row_id: 'Q-1', created_by: 'u_priya', division_name: 'D', subdivision_name: 'S', subcategory_code: 'C1', question_status: 'open', answered_by: null, answered_by_role: null, answered_at: null, answer_seen_at: null }
      await expect(call('forecasting.forecast_question', 'u_omar', { question_status: 'answered' }, asked)).resolves.toMatchObject({ question_status: 'answered', answered_by: 'u_omar', answered_at: expect.any(String) })
      // who answered is the signed-in person, whatever the page sent
      await expect(call('forecasting.forecast_question', 'u_omar', { question_status: 'answered', answered_by: 'u_tara' }, asked)).resolves.toMatchObject({ answered_by: 'u_omar' })
      // nobody answers for them, and they change nothing else
      await expect(call('forecasting.forecast_question', 'u_tara', { question_status: 'answered', answered_by: 'u_omar' }, asked)).rejects.toThrow(/Only the person this question was put to answers it/)
      await expect(call('forecasting.forecast_question', 'u_omar', { question_status: 'answered', question_text: 'Other words' }, asked)).rejects.toThrow(/nothing more/)
      await expect(call('forecasting.forecast_question', 'u_sam', { question_status: 'answered' }, asked)).rejects.toThrow(/Only the person this question was put to answers it/)
      // the asker cannot answer their own question, and still marks the answer seen once it is there
      await expect(call('forecasting.forecast_question', 'u_priya', { question_status: 'answered' }, asked)).rejects.toThrow(/Only the person this question was put to answers it/)
      const answered = { ...asked, question_status: 'answered', answered_by: 'u_omar', answered_at: '2026-11-29T10:00:00.000Z' }
      await expect(call('forecasting.forecast_question', 'u_priya', { answer_seen_at: '2026-11-29T11:00:00.000Z' }, answered)).resolves.toMatchObject({ answer_seen_at: '2026-11-29T11:00:00.000Z', answered_by: 'u_omar' })
      // only the asker marks it seen, by Person: Omar, who answered, does not
      await expect(call('forecasting.forecast_question', 'u_omar', { answer_seen_at: '2026-11-29T11:00:00.000Z' }, answered)).rejects.toThrow(/Only the person who asked/)
    }))
  })

  describe('a question answered by the Forecast Creator or Reviewer roles', () => {
    it('stamps who answered from the signed-in person, whatever the page sent (#1498)', async () => {
      const asked = { run_id: 'r', store_code: '9001', subcategory_name: 'Kids Jean', question_text: 'Why?', about: 'line', row_id: 'Q-2', created_by: 'u_tara', question_status: 'open', answered_by: null, answered_at: null }
      const ctx: Context = { user: 'u_fc', roles: ['Forecast Creator'], isNew: false, row: { ...asked, question_status: 'answered', answered_by: 'u_tara', answered_by_role: 'Forecast Creator' }, old: asked,
        documents: { members: async () => [], list }, baseTables, reject(message: string): never { throw new Error(message) } }
      await validators['forecasting.forecast_question'](ctx)
      expect(ctx.row).toMatchObject({ question_status: 'answered', answered_by: 'u_fc', answered_at: expect.any(String) })
    })
  })

  describe('a decision taken back (Undo)', () => {
    it('is taken back to sent only by the person who decided it', async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'sent' }, approved)).resolves.toMatchObject({ change_status: 'sent', decided_by: null, decided_at: null })
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'sent' }, approved)).rejects.toThrow('Only the person who decided this change takes it back')
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'sent' }, { ...approved, change_status: 'replaced' })).resolves.toMatchObject({ change_status: 'sent' })
    })
    it("lets a manager withdraw their own final change, but not a Team Leader's approved one", async () => {
      const own = { ...sent, row_id: 'CH-2', created_by: 'u_omar', proposed_by_role: 'Store Manager', change_status: 'approved' }
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'withdrawn' }, own)).resolves.toMatchObject({ change_status: 'withdrawn' })
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'withdrawn' }, approved)).rejects.toThrow(/taken back by the person who approved it/)
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'sent' }, own)).rejects.toThrow(/never decided/)
    })
    it("keeps the decision columns on a proposer's own move, whatever the page sent", async () => {
      const own = { ...sent, row_id: 'CH-2', created_by: 'u_omar', proposed_by_role: 'Store Manager', change_status: 'approved' }
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'withdrawn', decided_by: 'u_omar' }, own)).resolves.toMatchObject({ decided_by: null })
    })
    it('refuses a proposer taking back their own replaced change, and moves the chain does not list', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'sent' }, { ...sent, change_status: 'replaced' })).rejects.toThrow(/never decided/)
      const rejected = { ...sent, change_status: 'rejected', decided_by: 'u_omar', decision_note: 'no' }
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'withdrawn' }, rejected)).rejects.toThrow(/cannot go from rejected to withdrawn/)
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved' }, rejected)).rejects.toThrow(/cannot go from rejected to approved/)
    })
    it("keeps who proposed it, in what role, and what it replaces; a decision never sends the proposer's reasons", async () => {
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved', proposed_by_role: 'Store Manager' }, sent)).rejects.toThrow(/proposed_by_role cannot change/)
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'withdrawn', replaces_change: 'CH-9' }, sent)).rejects.toThrow(/replaces_change cannot change/)
      await expect(call('forecasting.forecast_change', 'u_omar', { change_status: 'approved', reasons: [] }, sent)).rejects.toThrow(/reasons are its proposer's/)
    })
    it('never moves a withdrawn change', async () => {
      await expect(call('forecasting.forecast_change', 'u_tara', { change_status: 'sent' }, { ...sent, change_status: 'withdrawn' })).rejects.toThrow(/cannot go from withdrawn to sent/)
    })
  })

  // #1498 decision 4: a row is retired only by Act as Undo, which the platform tells the rules (ctx.undo)
  describe('a retire', () => {
    const at = '2026-12-02T12:00:00.000Z'
    const rows = {
      'forecasting.forecast_change': [sent, 'A forecast change is withdrawn, not retired'],
      'forecasting.forecast_line_review': [{ run_id: 'r', store_code: '9001', subcategory_name: 'Kids Jean', answer: 'accepted', row_id: 'LR-1', created_by: 'u_tara' }, 'A line review is answered again, not retired'],
      'forecasting.forecast_question': [{ run_id: 'r', store_code: '9001', subcategory_name: 'Kids Jean', question_text: 'Why?', row_id: 'Q-1', created_by: 'u_tara', question_status: 'open' }, 'A forecast question is answered or left open, not retired'],
      'forecasting.day_explanation': [{ run_id: 'r', store_code: '9001', section_name: 'Kids', row_id: 'DE-1', created_by: 'u_tara' }, 'A day explanation is replaced by a later one, not retired'],
    } as const
    const retire = (table: keyof typeof rows, user: string, undo?: { session: string }, roles = ['Forecasting Member']) => {
      const [old] = rows[table]
      const ctx: Context = { user, roles, isNew: false, row: { ...old, retired_at: at, retired_by: user, retired_reason: 'Undone: Act as session S-1' }, old: { ...old },
        documents: { members: async () => [], list }, baseTables, reject(message: string): never { throw new Error(message) }, ...(undo ? { undo } : {}) }
      return validators[table](ctx).then(() => ctx.row)
    }
    for (const table of Object.keys(rows) as (keyof typeof rows)[]) {
      it(`retires a ${table} row only from Act as Undo`, async () => {
        // Undo runs as the tester themself: here a System Manager with no place on the org chart and no part in the row
        await expect(retire(table, 'u_tester', { session: 'S-1' }, ['System Manager'])).resolves.toMatchObject({ retired_at: at })
      })
      it(`refuses retiring a ${table} row any other way`, async () => {
        await expect(retire(table, 'u_tara')).rejects.toThrow(rows[table][1])
      })
    }
  })
})

// #1461: org_chart answers a store's sections, Team Leaders and people only to someone whose places include it. Made-up
// stores: North (plant 9001) and East (plant 9002) in one region, South (plant 9003) in another.
describe('the org_chart read (#1461)', () => {
  const ORG: Record<string, Record<string, unknown>[]> = {
    Site: [{ row_id: 'NTH', name: 'North', operating_region: 'R1' }, { row_id: 'EST', name: 'East', operating_region: 'R1' }, { row_id: 'STH', name: 'South', operating_region: 'R2' }],
    Section: [{ row_id: 'NTH-Kids', name: 'Kids', site: 'NTH', floor: null, status: 'Active' }, { row_id: 'EST-Kids', name: 'Kids', site: 'EST', floor: null, status: 'Active' }],
    'Store Floor': [], Subcategory: [], 'Merchandise Assignment': [],
    'Section Subcategory': [{ store: 'NTH', subcategory: 'C1', section: 'NTH-Kids', starts_on: '2026-01-01', ends_on: null }],
    'Job Assignment': [{ employee: 'E1', job: 'Team Leader', site: 'NTH', section: 'NTH-Kids', starts_on: '2026-01-01', ends_on: null }],
    Employee: [{ row_id: 'E1', name: 'Tara' }],
  }
  const match = (r: Record<string, unknown>, filters: [string, string, unknown][] = []) =>
    filters.every(([c, op, v]) => (op === 'in' ? (v as unknown[]).includes(r[c]) : r[c] === v))
  const baseTables = { list: async (table: string, args: { filters?: [string, string, unknown][] }) => (ORG[table] ?? []).filter(r => match(r, args.filters)) }
  // the Run's lines, one per store, with both codes
  const LINES = [{ store_short_code: 'NTH', store_code: '9001' }, { store_short_code: 'EST', store_code: '9002' }, { store_short_code: 'STH', store_code: '9003' }]
  const documents = { list: async (_t: string, args: { filters?: [string, string, unknown][] }) => LINES.filter(r => match(r, args.filters)) }
  const place = (plants: string[], subcategory?: string[]) => ({ label: plants.join(','), filters: { store: plants, ...(subcategory ? { subcategory } : {}) } })
  const askAll = (places: ReturnType<typeof place>[] | undefined, stores: string[]) => Promise.resolve(reads.org_chart({ payload: { stores: stores.map(store => ({ store })) }, baseTables,
    authorization: { places }, documents, reject(message: string): never { throw new Error(message) } }))
  const ask = (places: ReturnType<typeof place>[] | undefined, store: string) => askAll(places, [store]).then(charts => charts[store])

  it("answers a Team Leader, a Store Manager, a category head and a region head for the stores they cover", async () => {
    // a Team Leader: one section of one store; a Store Manager: the whole store; a category head: some subcategories at the region's stores
    await expect(ask([place(['9001'], ['C1'])], 'NTH')).resolves.toMatchObject({ store: 'NTH', sections: [{ name: 'Kids', teamLeaders: ['Tara'] }] })
    await expect(ask([place(['9001'])], 'NTH')).resolves.toMatchObject({ store: 'NTH' })
    await expect(ask([place(['9001'], ['C1']), place(['9002'], ['C1'])], 'EST')).resolves.toMatchObject({ store: 'EST' })
    for (const store of ['NTH', 'EST', 'STH']) await expect(ask([place(['9001']), place(['9002']), place(['9003'])], store)).resolves.toMatchObject({ store })
  })
  it("still names the region's other stores, for a transfer", async () => {
    await expect(ask([place(['9001'])], 'NTH')).resolves.toMatchObject({ stores: { NTH: 'North', EST: 'East' } })
  })
  it('refuses a store outside the places, and anyone with none', async () => {
    await expect(ask([place(['9001'])], 'EST')).rejects.toThrow(/not one of your stores/)
    await expect(ask([place(['9001'], ['C1'])], 'STH')).rejects.toThrow(/not one of your stores/)
    await expect(ask([], 'NTH')).rejects.toThrow(/not one of your stores/)
    await expect(ask(undefined, 'NTH')).rejects.toThrow(/not one of your stores/)
  })
  it('answers several stores in one read, each in its own region, and refuses the whole read when any is outside the places (TASK-00017)', async () => {
    const all = [place(['9001']), place(['9002']), place(['9003'])]
    const charts = await askAll(all, ['NTH', 'STH'])
    expect(Object.keys(charts).sort()).toEqual(['NTH', 'STH'])
    expect(charts.NTH).toMatchObject({ store: 'NTH', region: 'R1', stores: { NTH: 'North', EST: 'East' }, sections: [{ name: 'Kids', teamLeaders: ['Tara'] }] })
    expect(charts.STH).toMatchObject({ store: 'STH', region: 'R2', stores: { STH: 'South' }, sections: [] })
    await expect(askAll([place(['9001']), place(['9002'])], ['NTH', 'EST', 'STH'])).rejects.toThrow(/STH is not one of your stores/)
    await expect(askAll(all, [])).rejects.toThrow(/Name a store/)
  })
  it('refuses a store that is not named by its site code', async () => {
    await expect(ask([place(['9001'])], '9001x')).rejects.toThrow(/site code/)
    await expect(ask([place(['9001'])], '')).rejects.toThrow(/site code/)
  })
})

describe('a reason (#1500 B5, B6)', () => {
  const list = async (table: string) => (table === 'forecasting.reason' ? REASONS : [])
  function call(user: string, row: Record<string, unknown>, old?: Record<string, unknown>) {
    const ctx: Context = { user, roles: user === 'Administrator' ? ['System Manager'] : ['Forecasting Member'], isNew: !old, row: { ...old, ...row }, old,
      documents: { members: async () => [], list }, reject(message: string): never { throw new Error(message) } }
    return validators['forecasting.reason'](ctx).then(() => ctx.row)
  }
  it("written by anyone in a comment is a proposed reason: its words alone, whatever else was sent", async () => {
    await expect(call('u_tara', { label: '  Road   work blocking entrance ', status: 'official', driver: 'Store', direction: 'fewer', sort_order: 1 }))
      .resolves.toMatchObject({ label: 'Road work blocking entrance', status: 'proposed', driver: null, direction: null, used_in: 'both', sort_order: null })
  })
  it('is never a second copy of a reason already there, and has at least 3 letters', async () => {
    await expect(call('u_tara', { label: 'water logging NEAR store' })).rejects.toThrow(/"Water logging near store" is already a reason: pick it/)
    await expect(call('u_tara', { label: 'ok' })).rejects.toThrow(/at least 3 letters/)
  })
  it('is changed, promoted or merged by a System Manager only', async () => {
    const proposed = { row_id: 'water_logging', label: 'Water logging near store', status: 'proposed', driver: null, direction: null }
    await expect(call('u_tara', { status: 'official' }, proposed)).rejects.toThrow(/Only a System Manager/)
    await expect(call('Administrator', { status: 'official' }, proposed)).rejects.toThrow(/driver and a direction/)
    await expect(call('Administrator', { status: 'official', driver: 'Store', direction: 'fewer', description: 'Rain water at the entrance.' }, proposed))
      .resolves.toMatchObject({ status: 'official', used_in: 'both' })
    await expect(call('Administrator', { merged_into: 'water_logging' }, { ...proposed, row_id: 'water_logged_road', label: 'Water logged road' })).resolves.toBeTruthy()
    await expect(call('Administrator', { merged_into: 'water_logging' }, proposed)).rejects.toThrow(/not merged into itself/)
  })
})
