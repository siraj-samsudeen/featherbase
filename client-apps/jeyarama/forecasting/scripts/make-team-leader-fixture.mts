// MADE-UP DATA. Writes fixtures/team-leader-december.json: one official December Run for one section
// (Lakeside · Girls Bottoms), in the warehouse feeds' own column names (data-warehouse #4980), one entry per
// read-only copy, plus the org chart the server's org_chart read would return. The screens read fixtures and the
// copies through one path.
// No real store, person or figure: every number below is invented, shaped like a real section's.
//
//   node client-apps/jeyarama/forecasting/scripts/make-team-leader-fixture.mts
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const RUN = 'made_up_2026_12_official'
// the store by its (made-up) plant code, as the feeds key it; its short code is the org chart's site
const STORE = '9001', SITE = 'LKS'
const KEY = { region: 'North', store_code: STORE, store_short_code: SITE, division_name: 'Fashion', subdivision_name: 'Girls' }
const SECTION = 'LKS-1F-Girls Bottoms'

// name, category, last 28 days ₹, its ASP, same 28 days last year ₹, last December ₹, last December's ASP,
// growth, the line's December step, weights B1..B6, rebalanced within category ₹ (Girls Bottom's add up to zero,
// as the real step's do in a category)
type Seed = [string, string, number, number, number, number, number, number, number, number[], number]
const SEEDS: Seed[] = [
  ['Girls Jean', 'Girls Bottom', 540000, 520, 210000, 455000, 540, 2.62, 1.29, [0.14, 0.04, 0.01, 0.08, 0.05, 0.68], 0],
  ['Girls Jeggings', 'Girls Bottom', 41000, 270, 120000, 310000, 300, 0.31, 1.33, [0, 0.02, 0.05, 0.1, 0.08, 0.75], 0],
  ['Girls Pant', 'Girls Bottom', 10500, 240, 70000, 205000, 560, 0.07, 1.19, [0.02, 0, 0.4, 0.3, 0.28, 0], 2100],
  ['Girls Short', 'Girls Bottom', 245000, 150, 170000, 190000, 140, 1.31, 1.26, [0.2, 0.1, 0.05, 0.1, 0.05, 0.5], -1400],
  ['Girls Skirt', 'Girls Bottom', 140000, 420, 160000, 255000, 330, 0.86, 1.15, [0.3, 0.05, 0.05, 0.05, 0.05, 0.5], 0],
  ['Girls Palazzo', 'Girls Bottom', 125000, 175, 130000, 218000, 150, 0.93, 1.13, [0.22, 0.08, 0.05, 0.05, 0.05, 0.55], 900],
  ['Girls Capri', 'Girls Bottom', 76000, 160, 105000, 262000, 70, 0.72, 1.31, [0.1, 0.15, 0.05, 0.1, 0.05, 0.55], 0],
  ['Girls Leggings', 'Girls Bottom', 73000, 140, 80000, 109000, 160, 0.95, 1.16, [0.12, 0.05, 0.08, 0.1, 0.05, 0.6], -1600],
  ['Girls Panties', 'Girls Inner Wear', 172000, 41, 170000, 171000, 40, 1.0, 1.15, [0.25, 0.1, 0.05, 0.05, 0.05, 0.5], 0],
  ['Girls Track Pant', 'Girls Active Wear', 54000, 225, 66000, 92000, 265, 0.82, 1.24, [0, 0, 0.1, 0.1, 0.1, 0.7], 0],
]

// price and rounding ₹: a few rupees of whole-rupee rounding each
const PRICE = [2, -1, 0, 3, -2, 1, -1, 0, 2, -1]
const r = (n: number) => Math.round(n)
const q1 = (n: number) => Math.round(n * 10) / 10
const lines: Record<string, unknown>[] = [], sales: Record<string, unknown>[] = [], plans: Record<string, unknown>[] = [], others: Record<string, unknown>[] = []
const mixes: Record<string, unknown>[] = [], stocks: Record<string, unknown>[] = [], items: Record<string, unknown>[] = [], health: Record<string, unknown>[] = []
const codeOf = (i: number) => `MU-${String(i).padStart(3, '0')}`
SEEDS.forEach(([name, category, l28, asp, ly28, ly, aspLy, growth, step, w, rebal], i) => {
  const line = { ...KEY, category_name: category, subcategory_name: name, subcategory_code: codeOf(i) }
  const b3 = l28 / 28 * 31
  const own = [ly * growth, ly * growth * 1.008, b3, b3 * 0.995, b3 * 0.985, b3 * step]
  const adds = own.map((o, k) => r(o * w[k]))
  const adj = rebal + PRICE[i]
  const fc = adds.reduce((a, b) => a + b, 0) + adj
  const b6Level = adds[5] / step
  lines.push({
    row_id: `${RUN}:${STORE}:${codeOf(i)}`, run_id: RUN, ...line, forecast_month: '2026-12-01',
    forecast_value_before_tax: fc, forecast_qty: q1(fc / (asp * 0.97)),
    ...Object.fromEntries(own.map((o, k) => [`own_value_b${k + 1}`, r(o)])),
    ...Object.fromEntries(adds.map((a, k) => [`adds_value_b${k + 1}`, a])),
    ...Object.fromEntries(w.map((x, k) => [`weight_b${k + 1}`, x])),
    seasonal_factor: step, growth_factor: growth,
    from_recent_selling: r(adds[2] + adds[3] + adds[4] + b6Level), seasonal_step_on_top: r(adds[5] - b6Level),
    from_last_year: adds[0] + adds[1], adjustments: adj,
    rebalanced_within_category: rebal, price_and_rounding: PRICE[i],
  })
  const n91 = l28 * 3.05
  const windows: [string, string, string, number, number][] = [
    ['last_28_days', '2026-10-30', '2026-11-26', l28, l28 / asp],
    ['same_28_days_last_year', '2025-10-30', '2025-11-26', ly28, ly28 / (aspLy * 0.95)],
    ['same_month_last_year', '2025-12-01', '2025-12-31', ly, ly / aspLy],
    ['last_91_days', '2026-08-28', '2026-11-26', n91, n91 / asp],
    ['same_91_days_last_year', '2025-08-28', '2025-11-26', n91 / growth, n91 / growth / aspLy],
  ]
  for (const [window_name, date_from, date_to, v, qty] of windows)
    sales.push({ row_id: `${RUN}:${STORE}:${codeOf(i)}:${window_name}`, run_id: RUN, ...line, window_name, date_from, date_to, sales_value_before_tax: r(v), sales_qty: r(qty) })
  const aop = ly * (1.04 + (i % 3) * 0.03)
  plans.push({ row_id: `${RUN}:${STORE}:${codeOf(i)}:2026-12:1`, run_id: RUN, ...line, plan_month: '2026-12-01', revision_id: 1, plan_value_before_tax: r(aop), plan_qty: q1(aop / aspLy) })
  for (const [model, f] of [['XGBoost', 0.78 + (i % 4) * 0.06], ['LightGBM', 0.86 + (i % 3) * 0.05]] as const)
    // one made-up day carries the month; the copy is daily and the screen sums its days
    others.push({ row_id: `${model}:${STORE}:${codeOf(i)}:2026-12-01`, official_run_id: RUN, model_run_id: `${RUN}_${model.toLowerCase()}`, model, ...line,
      forecast_date: '2026-12-01', forecast_value_before_tax: r(fc * f), forecast_qty: null })

  // By Price Band: three approved bands around the line's selling price (data-warehouse #5045: one per segment,
  // Entry, Value and Premium), the middle one selling most; stock that lasts between 8 and 77 days at December's pace
  // (so some bands run short and some hold too much); every third line also holds offer-priced stock (Offer, order 90)
  // that sold nothing in 90 days. Items are invented styles.
  const lo = Math.round(asp * 0.6 / 10) * 10, hi = Math.round(asp * 1.3 / 10) * 10, fq = fc / (asp * 0.97)
  const valueShare = [[0.18, 0.47, 0.35], [0.3, 0.5, 0.2], [0.1, 0.55, 0.35]][i % 3]
  const perPiece = [0.5, 1, 1.6], pieces = valueShare.map((v, b) => v / perPiece[b]), total = pieces.reduce((t, x) => t + x, 0)
  const bandNames = [`Up to ₹${lo}`, `₹${lo + 1}–${hi}`, `₹${hi + 1}+`], segments = ['Entry', 'Value', 'Premium']
  // as the feed gives them: Offer is its own segment (4); the rows that are not bands are Unbanded (9)
  const segmentOf = (order: number) => (order === 90 ? { price_segment: 'Offer', price_segment_order: 4 } : { price_segment: 'Unbanded', price_segment_order: 9 })
  bandNames.forEach((price_band, b) => {
    const at = { ...line, price_segment: segments[b], price_segment_order: b + 1, price_band, price_band_order: b + 1 }, qtyShare = pieces[b] / total
    const v28 = l28 * valueShare[b], q28 = l28 / asp * qtyShare, sold = 4 + (i + b * 3) % 9, n50 = 1 + (i + b) % 2
    const stock = r(fq * qtyShare * (8 + (i * 7 + b * 11) % 70) / 31)
    mixes.push({ row_id: `${RUN}:${STORE}:${codeOf(i)}:${price_band}`, run_id: RUN, ...at, date_from: '2026-10-30', date_to: '2026-11-26', sales_value_before_tax: r(v28), sales_qty: r(q28), items_sold: sold,
      value_share: Math.round(valueShare[b] * 10000) / 10000, qty_share: Math.round(qtyShare * 10000) / 10000, items_to_50_pct: n50, items_to_70_pct: n50 + 1 })
    stocks.push({ row_id: `${STORE}:${codeOf(i)}:${price_band}`, ...at, stock_qty: stock, stock_value_at_cost: r(stock * asp * perPiece[b] * 0.62), items_in_stock: sold + 2, stock_as_of: '2026-11-27' })
    const weight = [0.4, 0.22, 0.16, 0.12, 0.1]
    weight.forEach((w, k) => {
      const itemStock = k === 4 && b === 1 ? 0 : r(stock * w), q = r(q28 * w), v = r(v28 * w), code = `MU${String(i).padStart(2, '0')}${b}${k}`
      // the same item's health: the last 7 days a quarter of the 28 (more for the cheap band of every fourth line,
      // where demand is moving), half in 14 days; it sells at two to four other stores, best at Hilltop
      const q7 = r(q * (b === 0 && i % 4 === 0 ? 0.45 : 0.25)), other = 2 + (i + k) % 3
      const itemName = `${name} ${['Classic', 'Everyday', 'Print', 'Plain', 'Festive'][k]} Style`
      health.push({ row_id: `${STORE}:${code}`, ...at, item_code: code, item_name: itemName,
        stock_qty: itemStock, warehouse_stock_qty: (i + b + k) % 4 === 0 ? 12 : 0, last_sold_date: '2026-11-25', days_since_stock_movement: 2, is_dead_stock: false,
        sales_qty_7d: q7, sales_value_before_tax_7d: r(v * q7 / Math.max(q, 1)), sales_qty_14d: r(q * 0.5), sales_qty_28d: q, sales_value_before_tax_28d: v, sales_qty_90d: r(q * 3.2), selling_price_90d_incl_tax: Math.round(v / Math.max(q, 1)),
        band_price: Math.round(v / Math.max(q, 1) * 1.05), band_price_basis: 'tag', other_stores_selling: other, other_stores_sales_qty_28d: q * other, other_stores_sales_qty_14d: r(q * other * 0.5),
        best_other_store_code: '9002', best_other_store_short_code: 'HLT', best_other_store_name: 'Hilltop', best_other_store_sales_qty_28d: k === 0 ? q * 3 : q, stock_as_of: '2026-11-27', sales_as_of_date: '2026-11-27' })
      // the same item at two invented stores of the region: Hilltop holds plenty and sells little (it can spare),
      // Riverside sells well and holds little (it will run out)
      // (the feed's own rows for those stores: the same item, keyed by their plant code)
      for (const [plant, short, stockThere, soldThere] of [['9002', 'HLT', (k + 2) * 12, Math.round(q / 4)], ['9003', 'RVS', k % 2, q + 6]] as const)
        health.push({ row_id: `${plant}:${code}`, ...at, store_code: plant, store_short_code: short, item_code: code, item_name: itemName, stock_qty: stockThere,
          sales_qty_28d: soldThere, sales_qty_14d: r(soldThere / 2), sales_qty_90d: r(soldThere * 3), stock_as_of: '2026-11-28', sales_as_of_date: '2026-11-27' })
      items.push({ row_id: `${RUN}:${STORE}:${codeOf(i)}:${price_band}:${k + 1}`, run_id: RUN, ...at, item_rank: k + 1,
      item_code: `MU${String(i).padStart(2, '0')}${b}${k}`, item_name: `${name} ${['Classic', 'Everyday', 'Print', 'Plain', 'Festive'][k]} Style`,
      sales_qty: q, sales_value_before_tax: v, stock_qty: itemStock })
    })
  })
  // items that sold nothing in the 28 days: dead, offer-priced and unsold in 90 days (every third line), slow for 40
  // days (every fourth), in stock here and selling at other stores (every third, from the second), and one with no
  // price band (the sixth). Only the dead ones sold nothing in 90 days.
  const idle = (code: string, band: number | [string, number], stock_qty: number, days: number, extra: Record<string, unknown> = {}) => {
    const [price_band, price_band_order] = typeof band === 'number' ? [bandNames[band], band + 1] : band
    const segment = typeof band === 'number' ? { price_segment: segments[band], price_segment_order: band + 1 } : segmentOf(price_band_order)
    health.push({ row_id: `${STORE}:${code}`, ...line, ...segment, price_band, price_band_order, item_code: code, item_name: `${name} ${code.slice(-2)} Old Style`,
      stock_qty, warehouse_stock_qty: 0, last_sold_date: '2026-08-10', days_since_stock_movement: days, is_dead_stock: days >= 90, sales_qty_7d: 0, sales_value_before_tax_7d: 0,
      sales_qty_14d: 0, sales_qty_28d: 0, sales_value_before_tax_28d: 0, sales_qty_90d: days >= 90 ? 0 : 3, selling_price_90d_incl_tax: r(asp * 0.9),
      band_price: price_band_order >= 97 ? null : r(asp * 0.9), band_price_basis: price_band_order >= 97 ? null : 'tag', other_stores_selling: 0, other_stores_sales_qty_28d: 0, other_stores_sales_qty_14d: 0,
      best_other_store_code: null, best_other_store_short_code: null, best_other_store_name: null, best_other_store_sales_qty_28d: null, stock_as_of: '2026-11-27', sales_as_of_date: '2026-11-27', ...extra })
  }
  if (i % 3 === 0) idle(`MU${String(i).padStart(2, '0')}D1`, ['Offer', 90], 40 + i * 5, 120)
  if (i % 4 === 1) idle(`MU${String(i).padStart(2, '0')}S1`, 1, 18 + i, 40)
  if (i % 3 === 1) idle(`MU${String(i).padStart(2, '0')}H1`, 2, 9, 20, { other_stores_selling: 3, other_stores_sales_qty_28d: 30, other_stores_sales_qty_14d: 14 })
  if (i === 5) idle('MU05N1', ['No band', 99], 6, 10, { sales_qty_28d: 4, sales_value_before_tax_28d: r(asp * 4), sales_qty_14d: 2, sales_qty_90d: 12 })
  if (i % 3 === 0) stocks.push({ row_id: `${STORE}:${codeOf(i)}:Offer`, ...line, ...segmentOf(90), price_band: 'Offer', price_band_order: 90,
    stock_qty: 40 + i * 5, stock_value_at_cost: r((40 + i * 5) * asp * 0.55), items_in_stock: 3, stock_as_of: '2026-11-27' })
})

const fixture = {
  forecast_run: [{ row_id: RUN, run_id: RUN, model: 'made_up', purpose: 'official', status: 'complete', origin_date: '2026-11-26', horizon_from: '2026-12-01', horizon_to: '2026-12-31' }],
  forecast_line_month: lines,
  sales_reference: sales,
  annual_plan_line: plans,
  other_model_day: others,
  price_band_mix: mixes,
  stock_band: stocks,
  price_band_top_item: items,
  item_health: health,
  // the org chart the server's org_chart read returns for Lakeside (invented people): every subcategory in Girls
  // Bottoms on the First Floor, one Team Leader, one buyer and one category head
  org_chart: { store: SITE, region: 'North', storeManagers: ['Omar'], stores: { LKS: 'Lakeside', HLT: 'Hilltop', RVS: 'Riverside' },
    sections: [{ id: SECTION, name: 'Girls Bottoms', floor: 'First Floor', floorOrder: 1, teamLeaders: ['Asha'] }],
    subcategories: Object.fromEntries(SEEDS.map((_, i) => [codeOf(i), { section: SECTION, buyer: 'Kavya Nair', categoryHead: 'Ravi Menon' }])) },
}
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../fixtures/team-leader-december.json')
writeFileSync(out, JSON.stringify(fixture, null, 1) + '\n')
console.log(`wrote ${out}: ${lines.length} lines`)
