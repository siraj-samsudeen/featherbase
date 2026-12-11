// embedded-reports' scenarios (#1555, slice 1): a reader's places become a report's filters, never wider.
// Each test is one fenced scenario of the spec, step by step. Made-up branches and product lines.
import { describe, expect } from 'vitest'
import { test } from '../pg-test'
import { scenarioFor } from '../scenario'
import { reportsFor, type ReportFilterSpec, type ReportFilters, type ReportPlace } from '../../src/report-filters'

const scenario = scenarioFor(test, 'embedded-reports')

const REACH = { outer: 'branch', inner: 'product_line', innerPrefixes: [2] }
const spec = (over: Partial<ReportFilterSpec>): ReportFilterSpec => ({
  reach: REACH, shape: 'none', outerKey: null, innerKey: null, wholeKey: null, periodKey: null, originKey: null, ownPickers: null, ...over })
const ONE_BRANCH = spec({ shape: 'one', outerKey: 'branch', innerKey: 'lines', wholeKey: 'whole_branch' })
const WHOLE_BRANCHES = spec({ shape: 'whole', outerKey: 'branches' })
const EACH_BRANCH = spec({ shape: 'each', outerKey: 'reach' })

const whole = (branch: string): ReportPlace => ({ filters: { branch: [branch] } })
const part = (branch: string, ...lines: string[]): ReportPlace => ({ filters: { branch: [branch], product_line: lines } })
const opening = (over: object = {}) => ({ periodEnd: '2026-11-30', origin: null, ...over })

describe('embedded-reports', () => {
  scenario('Asha sees only her part of a branch', async ({}, step) => {
    let places: ReportPlace[] = []
    let sent: ReportFilters | undefined
    await step('Asha covers the whole of branch "B1" and only product lines "1001" and "1002" of branch "B2"', () => { places = [whole('B1'), part('B2', '1002', '1001')] })
    await step('a report that takes one branch is opened for her on branch "B2"', () => { sent = reportsFor(places).filters(ONE_BRANCH, opening({ outer: 'B2' })) })
    await step('the report is sent branch "B2" with product lines "1001" and "1002", and nothing about branch "B1"', () =>
      expect(sent).toEqual({ state: { branch: 'B2', lines: ['1001', '1002'] } }))
  })

  scenario('Asha sees the whole of a branch she covers whole', async ({}, step) => {
    let places: ReportPlace[] = []
    let sent: ReportFilters | undefined
    await step('Asha covers the whole of branch "B1" and only product lines "1001" and "1002" of branch "B2"', () => { places = [whole('B1'), part('B2', '1001', '1002')] })
    await step('a report that takes one branch is opened for her on branch "B1"', () => { sent = reportsFor(places).filters(ONE_BRANCH, opening({ outer: 'B1' })) })
    await step('the report is sent branch "B1" as a whole branch', () => expect(sent).toEqual({ state: { branch: 'B1', whole_branch: true } }))
  })

  scenario('A whole-branch report for someone with only part of one', async ({}, step) => {
    let places: ReportPlace[] = []
    let sent: ReportFilters | undefined
    await step('Asha covers only product lines "1001" and "1002" of branch "B2"', () => { places = [part('B2', '1001', '1002')] })
    await step('a report that shows whole branches is opened for her', () => { sent = reportsFor(places).filters(WHOLE_BRANCHES, opening()) })
    await step('it is refused because it covers whole branches only, and nothing is sent', () => expect(sent).toEqual({ refused: 'whole_only' }))
  })

  scenario('A branch outside her reach', async ({}, step) => {
    let places: ReportPlace[] = []
    let sent: ReportFilters | undefined
    await step('Asha covers only product lines "1001" and "1002" of branch "B2"', () => { places = [part('B2', '1001', '1002')] })
    await step('a report that takes one branch is opened for her on branch "B9"', () => { sent = reportsFor(places).filters(ONE_BRANCH, opening({ outer: 'B9' })) })
    await step('it is refused because the branch is not hers, and nothing is sent', () => expect(sent).toEqual({ refused: 'not_in_reach' }))
  })

  scenario('Asha holds every line starting with "10"', async ({}, step) => {
    let every: string[] = []
    let places: ReportPlace[] = []
    let sent: ReportFilters | undefined
    await step('the product lines are "1001", "1002" and "2001"', () => { every = ['1001', '1002', '2001'] })
    await step('Asha covers product lines "1001" and "1002" of branch "B2"', () => { places = [part('B2', '1001', '1002')] })
    await step('a report that takes each branch\'s reach is opened for her', () => { sent = reportsFor(places).filters(EACH_BRANCH, opening({ everyInner: every })) })
    await step('branch "B2" is sent as "10"', () => expect(sent).toEqual({ state: { reach: { B2: ['10'] } } }))
  })

  scenario('One line under "10" is not hers', async ({}, step) => {
    let every: string[] = []
    let places: ReportPlace[] = []
    let sent: ReportFilters | undefined
    await step('the product lines are "1001", "1002", "1003" and "2001"', () => { every = ['1001', '1002', '1003', '2001'] })
    await step('Asha covers product lines "1001" and "1002" of branch "B2"', () => { places = [part('B2', '1001', '1002')] })
    await step('a report that takes each branch\'s reach is opened for her', () => { sent = reportsFor(places).filters(EACH_BRANCH, opening({ everyInner: every })) })
    await step('branch "B2" is sent as "1001" and "1002"', () => expect(sent).toEqual({ state: { reach: { B2: ['1001', '1002'] } } }))
  })
})
