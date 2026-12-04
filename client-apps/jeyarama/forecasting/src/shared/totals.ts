// #1509 (agreed 02-Dec-2026 from the mockup): a change to a total (a store, floor, section or category) is spread
// down into ordinary per-subcategory changes that share one change_batch, so each subcategory keeps one agreed number.
// Pure: no React, no fetching.
import type { SalesWay } from './reasons'

/** A subcategory under the total: its Feather Forecast, its Final now, and whether it is kept as it is. */
export interface SpreadLine { id: string; fc: number; now: number; kept: boolean }

/**
 * Each line's number after the total becomes `total`: a kept line stays at its Final; the others share what is left
 * in proportion to their Feather Forecast, rounded to rupees, the rounding remainder on the largest of them, so the
 * numbers add up exactly to the total. `problem` says why it can't be spread.
 */
export function spread(lines: SpreadLine[], total: number): { after: Map<string, number>; problem?: string } {
  const after = new Map<string, number>()
  const target = Math.round(total)
  if (target < 0) return { after, problem: 'A total cannot go below nothing' }
  const kept = lines.filter(l => l.kept), changing = lines.filter(l => !l.kept)
  for (const l of kept) after.set(l.id, Math.round(l.now))
  if (!changing.length) return { after, problem: 'Every line is kept: tick a line to include it' }
  const left = target - kept.reduce((t, l) => t + Math.round(l.now), 0)
  if (left < 0) return { after, problem: 'The kept lines alone are more than that total: include some of them, or set a higher total' }
  const base = changing.reduce((t, l) => t + Math.max(0, l.fc), 0)
  if (base <= 0) return { after, problem: 'The lines being changed have no Feather Forecast to share the total by' }
  let given = 0
  for (const l of changing) { const v = Math.round(Math.max(0, l.fc) * left / base); after.set(l.id, v); given += v }
  const largest = changing.reduce((a, b) => (b.fc > a.fc ? b : a))
  after.set(largest.id, after.get(largest.id)! + left - given)
  return { after }
}

/** The way the lines being changed go from their Feather Forecast (the way the server checks each line's reasons by):
 *  more sales, fewer, or null when they don't move. */
export function wayOfSpread(lines: SpreadLine[], after: Map<string, number>): SalesWay | null {
  const changing = lines.filter(l => !l.kept)
  const fc = changing.reduce((t, l) => t + Math.round(l.fc), 0), to = changing.reduce((t, l) => t + (after.get(l.id) ?? 0), 0)
  return to === fc ? null : to > fc ? 'more' : 'fewer'
}

// ---- the batch id: which total was changed -----------------------------------------------------------------
/** The levels a total can be changed at (the levels the review pages draw, levels.ts). */
export const TOTAL_LEVELS = ['Region', 'Store', 'Floor', 'Section', 'Division', 'Subdivision', 'Category'] as const
export type TotalLevel = typeof TOTAL_LEVELS[number]
/** A total, as the levels and labels down to it: [['Store', 'LKS'], ['Floor', 'Ground floor']]. */
export type TotalPath = [string, string][]
const BATCH = /^T~([a-z0-9]{4,16})~(.+)$/
/** The change_batch every line of one total change shares: `T~<random>~Store=LKS/Floor=Ground%20floor` (no new
 *  column: the id names the total). The column holds 140 characters. */
export function batchIdOf(path: TotalPath, random: string): string {
  const id = `T~${random}~${path.map(([level, label]) => `${level}=${encodeURIComponent(label)}`).join('/')}`
  if (id.length > 140) throw new Error("This total's name is too long to save as one batch")
  return id
}
/** A total batch's path and level (its last step), or null when the id is not one (a day range, blank). */
export function parseBatch(id: unknown): { path: TotalPath; level: TotalLevel } | null {
  const m = typeof id === 'string' ? BATCH.exec(id) : null
  if (!m) return null
  const path: TotalPath = []
  for (const step of m[2].split('/')) {
    const at = step.indexOf('=')
    const level = step.slice(0, at)
    if (at < 1 || !(TOTAL_LEVELS as readonly string[]).includes(level)) return null
    try { path.push([level, decodeURIComponent(step.slice(at + 1))]) } catch { return null }
  }
  return { path, level: path.at(-1)![0] as TotalLevel }
}
/** A fresh random part for a batch id. */
export const batchRandom = () => Math.random().toString(36).slice(2, 10).padEnd(6, '0')
/** How a total reads to people: "Category Kurti", "Store LKS · Floor Ground floor". */
export const totalWords = (path: TotalPath) => path.map(([level, label]) => `${level} ${label}`).join(' · ')
