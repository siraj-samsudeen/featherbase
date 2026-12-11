// #1553: the working week a target is counted in. A target of "4 working hours" raised at
// 17:00 on a Saturday falls due on Monday morning, not that night.
export interface WorkingWeek {
  /** Days worked, 0 Sunday to 6 Saturday. */
  days: number[]
  /** Minutes after midnight the day starts and ends, in the week's own time zone. */
  start: number
  end: number
  timeZone: string
}
export interface Targets extends WorkingWeek {
  firstReplyHours: number
  resolveDays: Record<string, number>
}
export const PRIORITIES = ['Urgent', 'High', 'Normal', 'Low']
export const DEFAULT_TARGETS: Targets = {
  firstReplyHours: 4,
  resolveDays: { Urgent: 1, High: 2, Normal: 5, Low: 10 },
  days: [1, 2, 3, 4, 5, 6],
  start: 9 * 60,
  end: 18 * 60,
  timeZone: 'Asia/Kolkata',
}
const clock = (value: unknown): number | null => {
  const match = typeof value === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim()) : null
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}
const validZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone) return false
  try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }); return true } catch { return false }
}
/** The targets an instance set, each part falling back to the default when missing or unusable. */
export function targetsFrom(value: unknown): Targets {
  const given = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const positive = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0
  const days = Array.isArray(given.working_days) ? [...new Set(given.working_days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))] : []
  const start = clock(given.day_start), end = clock(given.day_end)
  const hours = start !== null && end !== null && end > start
  const resolve = given.resolve_days && typeof given.resolve_days === 'object' ? given.resolve_days as Record<string, unknown> : {}
  return {
    firstReplyHours: positive(given.first_reply_hours) ? given.first_reply_hours as number : DEFAULT_TARGETS.firstReplyHours,
    resolveDays: Object.fromEntries(PRIORITIES.map(p => [p, positive(resolve[p]) ? resolve[p] as number : DEFAULT_TARGETS.resolveDays[p]!])),
    days: days.length ? days : DEFAULT_TARGETS.days,
    start: hours ? start : DEFAULT_TARGETS.start,
    end: hours ? end : DEFAULT_TARGETS.end,
    timeZone: validZone(given.time_zone) ? given.time_zone : DEFAULT_TARGETS.timeZone,
  }
}
const DAY = 86_400_000
/** The wall clock of an instant in a time zone, as a UTC date holding the local fields. */
function local(at: number, timeZone: string): Date {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at)).map(part => [part.type, Number(part.value)]))
  return new Date(Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!))
}
/** The instant a local wall clock (held as UTC fields) names in the time zone. */
function instant(wall: number, timeZone: string): number {
  // Two passes settle the offset on either side of a clock change.
  let guess = wall
  for (let i = 0; i < 2; i++) guess = wall - (local(guess, timeZone).getTime() - guess)
  return guess
}
/** Each working day's span from the day `from` falls on, as instants. */
function* spans(from: number, week: WorkingWeek): Generator<[number, number]> {
  const wall = local(from, week.timeZone)
  let midnight = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate())
  // A week with no usable day would never end; targetsFrom never makes one.
  for (let i = 0; i < 3660; i++, midnight += DAY)
    if (week.days.includes(new Date(midnight).getUTCDay()))
      yield [instant(midnight + week.start * 60_000, week.timeZone), instant(midnight + week.end * 60_000, week.timeZone)]
}
/** The instant `minutes` of working time after `from`. */
export function addWorkingMinutes(from: number, minutes: number, week: WorkingWeek): number {
  let left = Math.max(0, minutes) * 60_000
  for (const [start, end] of spans(from, week)) {
    const begin = Math.max(start, from)
    if (begin >= end) continue
    if (end - begin >= left) return begin + left
    left -= end - begin
  }
  return from
}
/** The working minutes between two instants. */
export function workingMinutesBetween(from: number, to: number, week: WorkingWeek): number {
  if (to <= from) return 0
  let total = 0
  for (const [start, end] of spans(from, week)) {
    if (start >= to) break
    total += Math.max(0, Math.min(end, to) - Math.max(start, from))
  }
  return Math.round(total / 60_000)
}
export const dayMinutes = (week: WorkingWeek) => week.end - week.start
/** When the first reply and the resolution fall due for a ticket raised at `raised`, with `paused` working minutes spent waiting on the requester. */
export function dueTimes(raised: number, priority: string, paused: number, targets: Targets) {
  const days = targets.resolveDays[priority] ?? targets.resolveDays.Normal!
  return {
    reply_by: new Date(addWorkingMinutes(raised, targets.firstReplyHours * 60, targets)).toISOString(),
    resolve_by: new Date(addWorkingMinutes(raised, days * dayMinutes(targets) + paused, targets)).toISOString(),
  }
}
