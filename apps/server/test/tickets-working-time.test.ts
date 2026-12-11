// #1553: Tickets counts its targets in the working week. Pure: no database.
import { describe, expect, test } from 'vitest'
import { addWorkingMinutes, DEFAULT_TARGETS, dueTimes, targetsFrom, workingMinutesBetween } from '../../../example-apps/tickets/src/working-time'

// The default week: Monday to Saturday, 09:00 to 18:00, India time (UTC+5:30).
const ist = (text: string) => Date.parse(`${text}+05:30`)
const at = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 16)

describe('Tickets working time (#1553)', () => {
  test('time is counted inside the working day only', () => {
    // Friday 11-Dec-2026, 10:00 + 4h = 14:00 the same day.
    expect(at(addWorkingMinutes(ist('2026-12-11T10:00'), 240, DEFAULT_TARGETS))).toBe('2026-12-11T14:00')
    // 16:00 + 4h: two hours today, two tomorrow morning.
    expect(at(addWorkingMinutes(ist('2026-12-11T16:00'), 240, DEFAULT_TARGETS))).toBe('2026-12-12T11:00')
    // Raised at night: the clock starts when the day does.
    expect(at(addWorkingMinutes(ist('2026-12-11T22:00'), 240, DEFAULT_TARGETS))).toBe('2026-12-12T13:00')
    expect(at(addWorkingMinutes(ist('2026-12-11T06:00'), 240, DEFAULT_TARGETS))).toBe('2026-12-11T13:00')
  })

  test('a day off is skipped', () => {
    // Saturday 17:00 + 4h: one hour on Saturday, Sunday off, three on Monday.
    expect(at(addWorkingMinutes(ist('2026-12-12T17:00'), 240, DEFAULT_TARGETS))).toBe('2026-12-14T12:00')
    // Raised on Sunday: due Monday.
    expect(at(addWorkingMinutes(ist('2026-12-13T12:00'), 60, DEFAULT_TARGETS))).toBe('2026-12-14T10:00')
  })

  test('the working minutes between two instants leave out nights and days off', () => {
    expect(workingMinutesBetween(ist('2026-12-11T10:00'), ist('2026-12-11T12:30'), DEFAULT_TARGETS)).toBe(150)
    // Saturday 17:00 to Monday 10:00: one hour and one hour.
    expect(workingMinutesBetween(ist('2026-12-12T17:00'), ist('2026-12-14T10:00'), DEFAULT_TARGETS)).toBe(120)
    expect(workingMinutesBetween(ist('2026-12-11T12:00'), ist('2026-12-11T10:00'), DEFAULT_TARGETS)).toBe(0)
    // What was counted out is what adding puts back.
    const from = ist('2026-12-09T15:20'), to = ist('2026-12-15T11:05')
    expect(addWorkingMinutes(from, workingMinutesBetween(from, to, DEFAULT_TARGETS), DEFAULT_TARGETS)).toBe(to)
  })

  test('a ticket is due by its priority, and later by the time it waited on the requester', () => {
    const raised = ist('2026-12-11T10:00')
    expect(at(Date.parse(dueTimes(raised, 'Normal', 0, DEFAULT_TARGETS).reply_by))).toBe('2026-12-11T14:00')
    // Urgent: one working day. Normal: five (Fri, Sat, Mon, Tue, Wed → Thursday 10:00).
    expect(at(Date.parse(dueTimes(raised, 'Urgent', 0, DEFAULT_TARGETS).resolve_by))).toBe('2026-12-12T10:00')
    expect(at(Date.parse(dueTimes(raised, 'Normal', 0, DEFAULT_TARGETS).resolve_by))).toBe('2026-12-17T10:00')
    expect(at(Date.parse(dueTimes(raised, 'Urgent', 120, DEFAULT_TARGETS).resolve_by))).toBe('2026-12-12T12:00')
    // A priority nobody knows is counted as Normal.
    expect(dueTimes(raised, 'Whenever', 0, DEFAULT_TARGETS)).toEqual(dueTimes(raised, 'Normal', 0, DEFAULT_TARGETS))
  })

  test("an instance's own targets are used part by part; what is missing or unusable keeps the default", () => {
    expect(targetsFrom(null)).toEqual(DEFAULT_TARGETS)
    const own = targetsFrom({ first_reply_hours: 2, resolve_days: { Urgent: 0.5, Low: -1 }, working_days: [1, 2, 3, 4, 5], day_start: '10:00', day_end: '19:30', time_zone: 'Europe/London' })
    expect(own).toEqual({ firstReplyHours: 2, resolveDays: { Urgent: 0.5, High: 2, Normal: 5, Low: 10 }, days: [1, 2, 3, 4, 5], start: 600, end: 1170, timeZone: 'Europe/London' })
    expect(targetsFrom({ working_days: [], day_start: '18:00', day_end: '09:00', time_zone: 'Mars/Olympus' })).toEqual(DEFAULT_TARGETS)
    // London, where clocks change over that weekend: Friday 27-Mar-2026 16:00 GMT + 4h lands on Monday 30-Mar at 11:00 BST (10:00 UTC).
    const london = targetsFrom({ working_days: [1, 2, 3, 4, 5], day_start: '09:00', day_end: '18:00', time_zone: 'Europe/London' })
    expect(new Date(addWorkingMinutes(Date.parse('2026-03-27T16:00Z'), 240, london)).toISOString()).toBe('2026-03-30T10:00:00.000Z')
  })
})
