// #1555: a reader's reach as a report's filters, beyond the spec's scenarios
// (apps/server/test/scenarios/embedded-reports.test.ts): a report with its own pickers, the period and origin keys, a report not set up, and
// shortening by code prefixes at several levels. Made-up branches, and codes that nest 2, 4, 6 digits.
import { describe, expect, it } from 'vitest'
import { collapseCodes, reportsFor, type ReportFilterSpec, type ReportPlace } from '../src/report-filters'

const REACH = { outer: 'branch', inner: 'product_line', innerPrefixes: [2, 4, 6] }
const spec = (over: Partial<ReportFilterSpec>): ReportFilterSpec => ({
  reach: REACH, shape: 'none', outerKey: null, innerKey: null, wholeKey: null, periodKey: null, originKey: null, ownPickers: null, ...over })
const whole = (branch: string): ReportPlace => ({ filters: { branch: [branch] } })
const part = (branch: string, ...lines: string[]): ReportPlace => ({ filters: { branch: [branch], product_line: lines } })
const opening = { periodEnd: '2026-11-30', origin: 'https://app.example.test' }

describe('a reader\'s reach as a report\'s filters', () => {
  it('lists the outer values reached, in order, each once', () => {
    expect(reportsFor([part('B2', '1001'), whole('B1'), part('B2', '1002')]).reached(REACH)).toEqual(['B1', 'B2'])
    expect(reportsFor([]).reached(REACH)).toEqual([])
    // A place that names no branch reaches none.
    expect(reportsFor([{ filters: { region: ['North'] } }]).reached(REACH)).toEqual([])
  })

  it('a whole branch beats a part of it, whichever place comes first', () => {
    const one = spec({ shape: 'one', outerKey: 'b', innerKey: 'l', wholeKey: 'w' })
    for (const places of [[part('B1', '1001'), whole('B1')], [whole('B1'), part('B1', '1001')]])
      expect(reportsFor(places).filters(one, { ...opening, outer: 'B1' })).toEqual({ state: { b: 'B1', w: true } })
  })

  it('a report taking one branch sends a part of it as its lines in order, and a reader with no places reaches nothing', () => {
    const one = spec({ shape: 'one', outerKey: 'b', innerKey: 'l', wholeKey: 'w' })
    expect(reportsFor([part('B2', '1002', '1001')]).filters(one, { ...opening, outer: 'B2' })).toEqual({ state: { b: 'B2', l: ['1001', '1002'] } })
    expect(reportsFor().reached(REACH)).toEqual([])
  })

  it('sends the period and the page\'s origin only under the keys the report names', () => {
    expect(reportsFor([]).filters(spec({ periodKey: 'period_end', originKey: 'app_origin' }), opening))
      .toEqual({ state: { period_end: '2026-11-30', app_origin: 'https://app.example.test' } })
    expect(reportsFor([]).filters(spec({ originKey: 'app_origin' }), { ...opening, origin: null })).toEqual({ state: {} })
    expect(reportsFor([whole('B1')]).filters(spec({}), opening)).toEqual({ state: {} })
  })

  it('refuses a report whose shape lacks a key it needs, or is not one of the four', () => {
    const reports = reportsFor([whole('B1')])
    expect(reports.filters(spec({ shape: 'one', outerKey: 'b', innerKey: 'l' }), { ...opening, outer: 'B1' })).toEqual({ refused: 'not_set_up' })
    expect(reports.filters(spec({ shape: 'whole' }), opening)).toEqual({ refused: 'not_set_up' })
    expect(reports.filters(spec({ shape: 'each' }), opening)).toEqual({ refused: 'not_set_up' })
    expect(reports.filters(spec({ shape: 'every branch' }), opening)).toEqual({ refused: 'not_set_up' })
  })

  it('a report taking one branch refuses a reader who reaches none, and one who names none', () => {
    const one = spec({ shape: 'one', outerKey: 'b', innerKey: 'l', wholeKey: 'w' })
    expect(reportsFor([]).filters(one, { ...opening, outer: 'B1' })).toEqual({ refused: 'no_reach' })
    expect(reportsFor([whole('B1')]).filters(one, opening)).toEqual({ refused: 'not_in_reach' })
  })

  it('a whole-branches report sends only the branches held whole, in order, and refuses a reader who holds none whole', () => {
    expect(reportsFor([part('B2', '1001')]).filters(spec({ shape: 'whole', outerKey: 'branches' }), opening)).toEqual({ refused: 'whole_only' })
    expect(reportsFor([whole('B3'), part('B2', '1001'), whole('B1')]).filters(spec({ shape: 'whole', outerKey: 'branches' }), opening))
      .toEqual({ state: { branches: ['B1', 'B3'] } })
  })

  it('a report taking each branch\'s reach sends null for a whole branch, codes as they are with no hierarchy, and an empty reach as empty', () => {
    const each = spec({ shape: 'each', outerKey: 'reach' })
    expect(reportsFor([whole('B1'), part('B2', '1002', '1001')]).filters(each, opening)).toEqual({ state: { reach: { B1: null, B2: ['1001', '1002'] } } })
    expect(reportsFor([]).filters(each, opening)).toEqual({ state: { reach: {} } })
    // With the hierarchy known, a part goes as the prefixes wholly held.
    expect(reportsFor([part('B2', '920101001', '920101002')]).filters(each, { ...opening, everyInner: ['920101001', '920101002', '930101001'] })).toEqual({ state: { reach: { B2: ['92'] } } })
    // No prefix lengths declared: the codes go as they are, whatever the hierarchy.
    const flat = spec({ shape: 'each', outerKey: 'reach', reach: { outer: 'branch', inner: 'product_line' } })
    expect(reportsFor([part('B2', '1001', '1002')]).filters(flat, { ...opening, everyInner: ['1001', '1002'] })).toEqual({ state: { reach: { B2: ['1001', '1002'] } } })
  })

  describe('a report with its own pickers', () => {
    const own = spec({ shape: 'each', outerKey: 'ignored', periodKey: 'ignored', originKey: 'app_origin', ownPickers: { reachKey: 'reach', openOnKey: 'branch', periodKey: 'month' } })

    it('is sent the reach, where to open when it is the reader\'s, the period chosen and the origin, and no other key', () => {
      const reports = reportsFor([whole('B1'), part('B2', '1001')])
      expect(reports.filters(own, { ...opening, outer: 'B2', period: 'last' }))
        .toEqual({ state: { reach: { B1: null, B2: ['1001'] }, branch: 'B2', month: 'last', app_origin: 'https://app.example.test' } })
      expect(reports.filters(own, { ...opening, outer: 'B9', origin: null })).toEqual({ state: { reach: { B1: null, B2: ['1001'] } } })
    })

    it('refuses a reader who reaches nothing', () => {
      expect(reportsFor([]).filters(own, opening)).toEqual({ refused: 'no_reach' })
    })
  })
})

/** A made-up hierarchy: line 92 has two groups (9201: two families; 9202: one); line 93 one family. */
const EVERY = ['920101001', '920101002', '920102001', '920201001', '920201002', '930101001', '930101002']
const under = (prefix: string) => EVERY.filter(code => code.startsWith(prefix))
const LENGTHS = [2, 4, 6]

describe('shortening codes to the prefixes wholly held', () => {
  it('sends a whole line as its 2 digits', () => {
    expect(collapseCodes([...under('92'), ...under('93')], EVERY, LENGTHS)).toEqual(['92', '93'])
  })

  it('sends a whole group as 4 digits when its line is not wholly held, and a whole family as 6', () => {
    expect(collapseCodes(under('9201'), EVERY, LENGTHS)).toEqual(['9201'])
    expect(collapseCodes(under('920101'), EVERY, LENGTHS)).toEqual(['920101'])
  })

  it('keeps a family missing one code as its codes, never its prefix', () => {
    expect(collapseCodes(['920101001'], EVERY, LENGTHS)).toEqual(['920101001'])
    expect(collapseCodes(['920101001', '920102001', ...under('9202')], EVERY, LENGTHS)).toEqual(['920101001', '920102', '9202'])
  })

  it('keeps a line as codes when a code of another kind sits under it', () => {
    const held = under('93')
    expect(collapseCodes(held, [...EVERY, '930199001'], LENGTHS)).toEqual(['930101'])
    expect(collapseCodes(held, [...EVERY, '930101009'], LENGTHS)).toEqual(held)
  })

  it('sends a code the hierarchy does not know as itself, and never shortens on it', () => {
    expect(collapseCodes(['990000001', ...under('93')], EVERY, LENGTHS)).toEqual(['93', '990000001'])
  })

  it('shortens nothing when the hierarchy is empty', () => {
    expect(collapseCodes(['920101002', '920101001'], [], LENGTHS)).toEqual(['920101001', '920101002'])
  })

  it('sends a reach of 25 branches by 695 codes in a few hundred bytes', () => {
    const every = Array.from({ length: 695 }, (_, i) => `${i < 400 ? '92' : '93'}${String(i).padStart(7, '0')}`)
    const reach = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(9901 + i), collapseCodes(every, every, LENGTHS)]))
    expect(reach['9901']).toEqual(['92', '93'])
    expect(JSON.stringify(reach).length).toBeLessThan(600)
  })
})
