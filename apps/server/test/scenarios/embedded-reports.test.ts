// embedded-reports' scenarios (#1555, slice 1): a reader's places become a report's filters, never wider.
// Each test is one fenced scenario of the spec, step by step. Made-up branches and product lines.
import { describe, expect, vi } from 'vitest'
import { test } from '../pg-test'
import { scenarioFor } from '../scenario'
import { REPORT_OPEN_TIMEOUT_MS, reportsFor, type ReportFilterSpec, type ReportFilters, reportsGiven, reportsGivenIn, type GrantTables, type GrantHolder, type ReportBundleMember, type ReportGrant, type ReportOpened, type ReportPlace } from 'shared'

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

describe('embedded-reports: the engine', () => {
  const ASK = { engine: 'motherduck_dive', id: 'made-up-dive', account: 'svc-made-up', token: 'token-made-up', state: { branch: 'B2' } }
  type Call = { url: string; init: RequestInit }

  scenario('Asha\'s report opens in a frame', async ({}, step) => {
    const calls: Call[] = []
    let answer: ReportOpened | undefined
    let reports = reportsFor([])
    await step('a report built in an engine that answers', () => {
      reports = reportsFor([], { fetch: async (url, init) => { calls.push({ url: String(url), init: init! }); return new Response(JSON.stringify({ session: 'made up/session' }), { status: 200 }) } })
    })
    await step('the report is opened for Asha with branch "B2"', async () => { answer = await reports.open(ASK) })
    await step('the engine is asked once, with branch "B2" and the account the report opens as', () => {
      expect(calls.map(call => [call.url, JSON.parse(String(call.init.body)), (call.init.headers as Record<string, string>).authorization]))
        .toEqual([['https://api.motherduck.com/v1/dives/made-up-dive/embed-session', { username: 'svc-made-up', initial_state: { branch: 'B2' } }, 'Bearer token-made-up']])
    })
    await step('the report comes back as a frame to show', () =>
      expect(answer).toEqual({ frame: 'https://embed-motherduck.com/sandbox/#session=made%20up%2Fsession', bytes: 58 }))
  })

  scenario('The engine refuses, and its answer names a secret', async ({}, step) => {
    let answer: ReportOpened | undefined
    let reports = reportsFor([])
    await step('a report built in an engine that refuses and repeats the token it was sent', () => {
      reports = reportsFor([], { secrets: { EMBED: 'token-made-up' }, fetch: async () => new Response('no session for token-made-up', { status: 403 }) })
    })
    await step('the report is opened for Asha with branch "B2"', async () => { answer = await reports.open(ASK) })
    await step('the report does not open', () => expect(answer).not.toHaveProperty('frame'))
    await step('the reason kept for whoever runs the system holds the engine\'s answer without the token', () =>
      expect(answer).toEqual({ failed: 'embed API answered HTTP 403', answer: 'no session for [secret]', tooLarge: false, bytes: 58 }))
  })

  scenario('The engine does not answer in time', async ({}, step) => {
    let opening: Promise<ReportOpened> | undefined
    let reports = reportsFor([])
    await step('a report built in an engine that never answers', () => {
      reports = reportsFor([], { fetch: (_url, init) => new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) })
    })
    await step('the report is opened for Asha with branch "B2"', () => { vi.useFakeTimers(); opening = reports.open(ASK) })
    await step('after the time allowed the report does not open, and the reason says the engine gave no answer', async () => {
      try {
        await vi.advanceTimersByTimeAsync(REPORT_OPEN_TIMEOUT_MS)
        expect(await opening).toEqual({ failed: `embed API gave no answer in ${REPORT_OPEN_TIMEOUT_MS} ms`, tooLarge: false, bytes: 58 })
      } finally { vi.useRealTimers() }
    })
  })
})

describe('embedded-reports: giving', () => {
  const SALES = 'Sales by branch'
  const person = { kind: 'person', name: 'asha' } as const
  const analyst = { kind: 'role', name: 'Analyst' } as const
  const team = (name: string) => ({ kind: 'group', of: 'team', name }) as const
  const asha = (groups: string[] = []): GrantHolder => ({ person: 'asha', roles: ['Analyst'], groups: { team: groups } })
  const worked = (given: Map<string, unknown>) => Object.fromEntries(given)

  scenario('Given to Asha herself', async ({}, step) => {
    let grants: ReportGrant[] = []
    let given = new Map<string, unknown>()
    await step('the report "Sales by branch" is given to Asha', () => { grants = [{ report: SALES, bundle: null, to: [person] }] })
    await step('Asha\'s reports are worked out', () => { given = reportsGiven(asha(), grants, []) })
    await step('"Sales by branch" reaches her, because it was given to her', () => expect(worked(given)).toEqual({ [SALES]: [{ ...person, bundle: null }] }))
  })

  scenario('Given to a group the app says Asha is in', async ({}, step) => {
    let grants: ReportGrant[] = []
    let who = asha()
    let given = new Map<string, unknown>()
    await step('the report "Sales by branch" is given to the team "Night shift"', () => { grants = [{ report: SALES, bundle: null, to: [team('Night shift')] }] })
    await step('the app says Asha is in the team "Night shift"', () => { who = asha(['Night shift']) })
    await step('Asha\'s reports are worked out', () => { given = reportsGiven(who, grants, []) })
    await step('"Sales by branch" reaches her, because of the team "Night shift"', () => expect(worked(given)).toEqual({ [SALES]: [{ ...team('Night shift'), bundle: null }] }))
  })

  scenario('Given to a group Asha is not in', async ({}, step) => {
    let grants: ReportGrant[] = []
    let who = asha(['Night shift'])
    let given = new Map<string, unknown>([['not yet', 1]])
    await step('the report "Sales by branch" is given to the team "Night shift"', () => { grants = [{ report: SALES, bundle: null, to: [team('Night shift')] }] })
    await step('the app says Asha is in no team', () => { who = asha([]) })
    await step('Asha\'s reports are worked out', () => { given = reportsGiven(who, grants, []) })
    await step('no report reaches her', () => expect(worked(given)).toEqual({}))
  })

  scenario('Asha\'s role is given a bundle', async ({}, step) => {
    let members: ReportBundleMember[] = []
    let grants: ReportGrant[] = []
    let given = new Map<string, unknown>()
    await step('the bundle "Month end" holds the reports "Sales by branch" and "Stock cover"', () => {
      members = [{ bundle: 'Month end', report: SALES }, { bundle: 'Month end', report: 'Stock cover' }, { bundle: 'Year end', report: 'Audit' }]
    })
    await step('the bundle "Month end" is given to the role "Analyst", which Asha holds', () => { grants = [{ report: null, bundle: 'Month end', to: [analyst] }] })
    await step('Asha\'s reports are worked out', () => { given = reportsGiven(asha(), grants, members) })
    await step('"Sales by branch" and "Stock cover" reach her, because of the role "Analyst" through the bundle "Month end"', () =>
      expect(worked(given)).toEqual({ [SALES]: [{ ...analyst, bundle: 'Month end' }], 'Stock cover': [{ ...analyst, bundle: 'Month end' }] }))
  })

  scenario('A grant naming Asha and a role', async ({}, step) => {
    let grants: ReportGrant[] = []
    let given = new Map<string, unknown>([['not yet', 1]])
    await step('a grant of "Sales by branch" that names both Asha and the role "Analyst"', () => { grants = [{ report: SALES, bundle: null, to: [person, analyst] }] })
    await step('Asha\'s reports are worked out', () => { given = reportsGiven(asha(), grants, []) })
    await step('no report reaches her', () => expect(worked(given)).toEqual({}))
  })

  scenario('Asha is in a group that sees every report', async ({}, step) => {
    let reports: string[] = []
    let who = asha()
    let given = new Map<string, unknown>()
    await step('the reports are "Sales by branch" and "Stock cover", and nothing was given to anyone', () => { reports = [SALES, 'Stock cover'] })
    await step('the app says the team "Directors" sees every report, and Asha is in it', () => { who = asha(['Directors']) })
    await step('Asha\'s reports are worked out', () => { given = reportsGiven(who, [], [], { of: 'team', groups: ['Directors', 'Owners'], reports }) })
    await step('"Sales by branch" and "Stock cover" reach her, because the team "Directors" sees every report', () => {
      const route = { ...team('Directors'), every: true, bundle: null }
      expect(worked(given)).toEqual({ [SALES]: [route], 'Stock cover': [route] })
    })
  })
})

describe('embedded-reports: giving, read fresh', () => {
  const TABLES: GrantTables = { grants: { table: 'grant', report: 'report', bundle: 'bundle', removed: 'removed', to: { person: { kind: 'person' }, team: { kind: 'group', of: 'team' } } },
    members: { table: 'member', bundle: 'bundle', report: 'report', removed: 'removed' } }
  const asha: GrantHolder = { person: 'asha', roles: [], groups: {} }
  const reader = (tables: Record<string, Record<string, unknown>[]>) => ({ list: async (table: string) => tables[table]! })
  const worked = (given: Map<string, unknown>) => Object.fromEntries(given)

  scenario('A grant to Asha is taken back', async ({}, step) => {
    const grants: Record<string, unknown>[] = []
    let given = new Map<string, unknown>()
    await step('the report "Sales by branch" was given to Asha, and "Stock cover" too', () => {
      grants.push({ row_id: 'g1', report: 'Sales by branch', person: 'asha' }, { row_id: 'g2', report: 'Stock cover', person: 'asha' })
    })
    await step('the grant of "Stock cover" is marked as taken back', () => { grants[1]!.removed = 1 })
    await step('Asha\'s reports are read', async () => { given = await reportsGivenIn(reader({ grant: grants, member: [] }), TABLES, asha) })
    await step('only "Sales by branch" reaches her', () => expect(worked(given)).toEqual({ 'Sales by branch': [{ kind: 'person', name: 'asha', bundle: null }] }))
  })

  scenario('A report is taken out of a bundle', async ({}, step) => {
    const tables: Record<string, Record<string, unknown>[]> = { grant: [], member: [] }
    let given = new Map<string, unknown>()
    await step('the bundle "Month end" is given to Asha and holds "Sales by branch" and "Stock cover"', () => {
      tables.grant!.push({ row_id: 'g1', bundle: 'Month end', person: 'asha' })
      tables.member!.push({ row_id: 'm1', bundle: 'Month end', report: 'Sales by branch' }, { row_id: 'm2', bundle: 'Month end', report: 'Stock cover' })
    })
    await step('"Stock cover" is marked as taken out of the bundle', () => { tables.member![1]!.removed = true })
    await step('Asha\'s reports are read', async () => { given = await reportsGivenIn(reader(tables), TABLES, asha) })
    await step('only "Sales by branch" reaches her, through the bundle "Month end"', () =>
      expect(worked(given)).toEqual({ 'Sales by branch': [{ kind: 'person', name: 'asha', bundle: 'Month end' }] }))
  })
})
