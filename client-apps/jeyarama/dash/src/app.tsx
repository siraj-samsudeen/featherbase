// Feather Dash's report page (rendered by main.tsx).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { accessFacts, read } from './api'
import { DIVE_EVENTS, REPORT_TIMEOUT_MS, reachMessage, type ReachMessage, isMonthChoice, monthChooser, type MonthChoice, noAccessHelp, type NoAccessHelp, headingParts, periodLine, whyLine, storeChooser, visibleState, firstStore, liveFrame, pageView, reportLoader, type LoadState } from './page'
import type { Heading } from './report'
import { DashSidebar, DEPARTMENT_ADDRESS, SECTIONS_ADDRESS, readReports, type ReportLink } from './sections-page'
import { PrefillBanner, awayLine, capital, sentence, type Setup } from './department-page'
import { buttonClasses, fmtDate } from '@featherbase/shop-floor'
import { DIVE_ORIGIN } from './page'
import { ReportIssue } from './report-issue-panel'
import { filtersFromMessage } from './report-issue'

/** The store the bar's picker keeps in the address (`?store=`). */
const storeInAddress = () => new URLSearchParams(window.location.search).get('store') ?? undefined

/** The month the bar's month picker keeps in the address (`?month=`, #750): this month unless it says last. */
const monthInAddress = (): MonthChoice => {
  const month = new URLSearchParams(window.location.search).get('month')
  return isMonthChoice(month) ? month : 'this'
}

/** The bar's month choices, announced as `featherbase:bar-change` and by Back/Forward. */
function listenForMonth(onMonth: (month: string) => void): () => void {
  const fromBar = (event: Event) => {
    const { key, value } = (event as CustomEvent<{ key: string; value: string }>).detail ?? {}
    if (key === 'month' && value) onMonth(value)
  }
  const fromHistory = () => onMonth(monthInAddress())
  window.addEventListener('featherbase:bar-change', fromBar)
  window.addEventListener('popstate', fromHistory)
  return () => {
    window.removeEventListener('featherbase:bar-change', fromBar)
    window.removeEventListener('popstate', fromHistory)
  }
}

/** The bar's store choices, announced as `featherbase:bar-change` and by Back/Forward. */
function listenForStore(onStore: (store: string) => void): () => void {
  const fromBar = (event: Event) => {
    const { key, value } = (event as CustomEvent<{ key: string; value: string }>).detail ?? {}
    if (key === 'store' && value) onStore(value)
  }
  const fromHistory = () => { const store = storeInAddress(); if (store) onStore(store) }
  window.addEventListener('featherbase:bar-change', fromBar)
  window.addEventListener('popstate', fromHistory)
  return () => {
    window.removeEventListener('featherbase:bar-change', fromBar)
    window.removeEventListener('popstate', fromHistory)
  }
}

/** The report named in the address; none: the reader's first. A report change reloads the page. */
const reportInAddress = () => new URLSearchParams(window.location.search).get('report') ?? undefined

/** What the `report` read answers: whether the report can open for the reader, and its header. */
type ReportAnswer = { state: string; heading?: Heading; period_start?: string; period_end?: string; pickers_in_dive?: boolean }

const NO_FILTER_READS: Readonly<Record<string, string>> = { report: 'report_open', embed_session: 'embed_open' }
const isDiveEvent = (name: string) => (Object.values(DIVE_EVENTS) as string[]).includes(name)

export function Dash() {
  // The reader's reports, for whether this one takes a store: undefined until answered.
  const [reports, setReports] = useState<ReportLink[] | undefined>(undefined)
  useEffect(() => {
    // A slow read never holds the page: past the deadline it opens, and the server judges the report.
    const timer = setTimeout(() => setReports(answer => answer ?? []), REPORT_TIMEOUT_MS)
    readReports().then(list => setReports(list), () => setReports([])).finally(() => clearTimeout(timer))
    return () => clearTimeout(timer)
  }, [])
  const named = reportInAddress()
  const current = reports?.find(report => report.key === named) ?? (named ? undefined : reports?.[0])
  // A report taking no filter opens through its own reads, which need no reach.
  const noFilter = useRef(false)
  noFilter.current = !!current?.no_filter
  // #1483: what the page tells the server about a Dive that never said it was ready names the report on show.
  const shownReport = useRef<string | undefined>(undefined)
  shownReport.current = current?.key
  // undefined until the first store is known: the reads wait for it (one call per read per load).
  const [store, setStore] = useState<{ value: string | undefined } | undefined>(undefined)
  const [month, setMonth] = useState<MonthChoice>(monthInAddress)
  // The choosers read the store and month now chosen, not the render's.
  const chosen = useRef<{ store?: string; month: MonthChoice }>({ month })
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<LoadState<ReportAnswer>>({ embed: undefined, report: undefined, frameFailed: false, timedOut: false, diveReady: false })
  const frame = useRef<HTMLIFrameElement>(null)
  // One deadline covers the session request and the frame (DIVE_READY_TIMEOUT_MS); past it, the
  // report couldn't open. A late answer, or one for a store no longer on show, is ignored.
  // The Dive sends its ready message to this page's origin (#4453), which only the page knows.
  const loader = useMemo(() => reportLoader<ReportAnswer>((name, payload) =>
    read(noFilter.current ? NO_FILTER_READS[name] ?? name : name, { ...payload, ...(named ? { report: named } : {}),
      ...(isDiveEvent(name) && shownReport.current ? { report: shownReport.current } : {}),
      ...(name === 'embed_session' ? { app_origin: location.origin } : {}) }), setState), [named])
  // Choosing a store: the store on show, repeated, changes nothing (round 9); another store drops
  // the previous store's answers at once (round 8), and its effect below opens it.
  const choose = useMemo(() => storeChooser(loader, value => { chosen.current.store = value; setStore({ value }) }, () => chosen.current.month), [loader])
  // Choosing a month (#750) works the same way: the month on show, repeated, changes nothing.
  const chooseMonth = useMemo(() => monthChooser(loader, () => chosen.current.store,
    value => { chosen.current.month = value; setMonth(value) }, chosen.current.month), [loader])
  useEffect(() => listenForMonth(chooseMonth), [chooseMonth])
  // A store in the address is checked against the reader's stores before anything is read.
  // A store named in the address is checked first and never replaced by the default; a check
  // that runs past STORE_CHECK_TIMEOUT_MS offers Try again, which checks again.
  const [checkFailed, setCheckFailed] = useState(false)
  const [checkAttempt, setCheckAttempt] = useState(0)
  useEffect(() => {
    if (store || !reports) return
    // A report taking no store, or none of the reader's: open it now; the server judges it.
    // #1159: a Dive with its own pickers opens at once on the address's store; the server checks it.
    if (current?.pickers_in_dive) { setStore({ value: storeInAddress() }); return }
    if (!current?.takes_store) { setStore({ value: undefined }); return }
    setCheckFailed(false)
    return firstStore(storeInAddress(), listenForStore, value => {
      setCheckFailed(false)
      choose(value)
    }, undefined, store => read<{ value: string }[]>('stores', named ? { report: named } : {}).then(options => options.some(o => o.value === store)),
    () => setCheckFailed(true))
    // Runs once per load, and again on Try again while no store is known yet; its listener also
    // carries every later choice (the bar, Back and Forward).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkAttempt, reports])
  useEffect(() => {
    if (!store) return
    loader.open(store.value, month)
    return () => loader.close()
  }, [loader, store, month, attempt])
  // The Dive's ready message (B7), checked against its origin and its own frame by the loader.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => loader.message(event, frame.current?.contentWindow)
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [loader])
  // #1240: the filters the Dive reports about itself, from its own frame only; a new frame starts with none.
  const [diveFilters, setDiveFilters] = useState<Record<string, string> | undefined>(undefined)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== DIVE_ORIGIN || !frame.current?.contentWindow || event.source !== frame.current.contentWindow) return
      const filters = filtersFromMessage(event.data)
      if (filters) setDiveFilters(filters)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])
  const tryAgain = useCallback(() => (checkFailed ? setCheckAttempt : setAttempt)((n) => n + 1), [checkFailed])
  // Only a state of the store now chosen is drawn, whatever reached it (round 8).
  const shown = visibleState(state, store?.value, month)
  const { report } = shown
  // #1391: a store check that ran out of time got no answer: the connection.
  const view = checkFailed && !store ? { kind: 'offline' as const } : pageView(shown)
  const frameAttempt = loader.current()
  const frameSrc = liveFrame(shown)
  useEffect(() => setDiveFilters(undefined), [frameSrc])
  const showsReport = view.kind === 'dive' || view.kind === 'empty'

  return (
    <div className="fd-shell">
    <DashSidebar current="report" />
    <main className="fd-page" data-testid="dash" data-view={view.kind}>
      <ReportPrefill />
      {/* The header, in every state with a store on show (#4486): the Dive and the empty state. */}
      {/* #1159: over a Dive with its own pickers the Dive names the store itself. */}
      {/* #1240: "Report an issue" sits on the header's line, right; over a Dive with its own pickers, alone on that line. */}
      <div className="fd-head-row">
      {showsReport && !(view.kind === 'dive' && report?.ok && report.value.pickers_in_dive) && report?.ok && report.value.heading && (report.value.heading.name || report.value.heading.reasons.length > 0) && (
        <ReportHeading heading={report.value.heading} period={report.value} wide={view.kind === 'dive'} />
      )}
      {/* Mounted whenever a report is chosen, even while the page is opening or failed, so an unanswered submission survives; hidden then. */}
      {current && (
        // A Dive with its own pickers says which store and month it shows itself.
        <ReportIssue reportKey={current.key} reportName={current.name}
          store={store?.value}
          month={current.takes_month ? month : undefined}
          diveFilters={view.kind === 'dive' ? diveFilters : undefined} pickersInDive={!!current.pickers_in_dive && view.kind === 'dive'}
          chosen={`${store?.value ?? ''}|${month}`} hidden={!showsReport} />
      )}
      </div>
      {view.kind === 'opening' && <p className="fd-opening">Opening your report…</p>}
      {/* #1143: one place for the frame, on show or out of sight behind "couldn't open", so the Dive
          that says it is ready after the deadline takes over in the same frame, never reloaded. */}
      {frameSrc && (view.kind === 'dive' || view.kind === 'failed' || view.kind === 'offline') && (
        <div className={view.kind === 'dive' ? 'fd-frame-box' : 'fd-frame-box fd-frame-behind'}
          aria-hidden={view.kind === 'dive' ? undefined : true} inert={view.kind !== 'dive'}>
          {view.kind === 'dive' && !shown.diveReady && <p className="fd-opening fd-opening-over">Opening your report…</p>}
          <iframe
            data-testid="report-frame"
            title={current?.name ?? 'Report'}
            sandbox="allow-scripts allow-same-origin allow-downloads"
            src={frameSrc}
            ref={frame}
            // The frame names the attempt it belongs to: a frame of an earlier store is ignored.
            onLoad={() => loader.frameLoaded(frameAttempt)}
            onError={() => loader.frameFailed(frameAttempt)}
            className="fd-frame"
          />
        </div>
      )}
      {view.kind === 'empty' && (
        <Notice testid={`empty-${view.why}`}>This report covers whole stores only.</Notice>
      )}
      {/* #1423: a refusal says why in plain words; trying again can't help, so no Try Again. */}
      {view.kind === 'refused' && (
        <Notice testid={`refused-${view.why}`}>{view.why === 'no_reach'
          ? "You don't have any stores or sections set up for this report yet. Ask your Store Manager to confirm your department's sections."
          : "This report isn't set up yet. Tell your System Manager."}</Notice>
      )}
      {view.kind === 'no_access' && <NoAccess otherReports={!!reports?.length} />}
      {view.kind === 'signed_out' && (
        <Notice testid="signed-out"><a href={`/featherbase/login?next=${encodeURIComponent('/dash/' + window.location.search)}`}>Sign in</a> to open your report.</Notice>
      )}
      {view.kind === 'failed' && (
        <Notice testid="failed">
          <span>This report couldn't open.</span>
          <button type="button" className="fd-button" onClick={tryAgain}>Try Again</button>
        </Notice>
      )}
      {/* #1391: no answer at all is the reader's connection, not the report. */}
      {view.kind === 'offline' && (
        <Notice testid="offline">
          <span>Couldn't reach Dash. Check your connection, then Try Again.</span>
          <button type="button" className="fd-button" onClick={tryAgain}>Try Again</button>
        </Notice>
      )}
      {/* #1269: trying again can't help; whoever runs Dash can, and the log says how large it was. */}
      {view.kind === 'too_large' && (
        <Notice testid="too-large">
          This report can't open for you: you cover more stores and subcategories than it can be sent at once. Please tell whoever runs Dash.
        </Notice>
      )}
    </main>
    </div>
  )
}

/** The store on show, the period, and why the reader sees the store (left out when no reason is known). */
function ReportHeading({ heading, period, wide }: { heading: Heading; period: { period_start?: string; period_end?: string }; wide: boolean }) {
  const why = whyLine(heading)
  const { lead, count } = headingParts(heading)
  const [listOpen, setListOpen] = useState(false)
  return (
    <header className={`fd-heading${wide ? ' fd-heading-wide' : ''}`} data-testid="report-heading">
      <h1 className="fd-title" data-testid="heading-title">
        {lead}
        {count && <button type="button" className="fd-count" aria-expanded={listOpen} onClick={() => setListOpen(open => !open)}>{count}</button>}
      </h1>
      {period.period_start && period.period_end && <p className="fd-muted" data-testid="period-line">{periodLine({ period_start: period.period_start, period_end: period.period_end })}</p>}
      {why && <p className="fd-muted" data-testid="why-line">{why}</p>}
      {count && listOpen && <p className="fd-sections" data-testid="sections-list">{heading.sections.join(' · ')}</p>}
    </header>
  )
}

/** Why the report refused. Nothing is said until the platform has answered: a manager never
 *  flashes the reader's "ask your Store Manager". */
function NoAccess({ otherReports }: { otherReports: boolean }) {
  const [help, setHelp] = useState<NoAccessHelp | undefined>(undefined)
  // Why this job reaches nothing, when it is something the person can act on or wait for.
  const [message, setMessage] = useState<ReturnType<typeof reachMessage>>(null)
  useEffect(() => {
    let live = true
    read<{ problems: string[] }>('reach_problem').then(answer => { if (live) setMessage(reachMessage(answer.problems)) }, () => {})
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    accessFacts().then(facts => { if (live) setHelp(noAccessHelp({ ...facts, local })) })
    return () => { live = false }
  }, [])
  if (!help) return <p className="fd-opening">Opening your report…</p>
  // A report that isn't one of theirs, or doesn't exist, while others are (#967 point 7).
  if (otherReports)
    return (
      <Notice testid="not-your-report">
        <span>You don't have this report. Choose one of your reports from the list.</span>
      </Notice>
    )
  if (message && (!message.readerOnly || help.kind === 'reader'))
    return (
      <Notice testid="reach-problem">
        {message.departmentLink ? <DepartmentCall message={message} /> : <>
          {message.title && <h2 className="text-lg font-semibold" data-testid="reach-title">{message.title}</h2>}
          <span>{message.text}</span>
          {message.sectionsLink && <a href={SECTIONS_ADDRESS} data-testid="fix-link">Open Your sections to see what is set against you, and correct it</a>}
        </>}
      </Notice>
    )
  if (help.kind === 'reader') return <AskForAccess />
  const health = <p><a href="/featherbase/admin/instance-health">Open instance health</a></p>
  if (help.kind === 'not_set_up')
    return (
      <Notice testid="not-set-up">
        <p><strong>Dash isn't set up on this instance yet</strong>, so no store's report can open.</p>
        <p data-testid="setup-missing">It lacks: {help.missing.join(', ')}.</p>
        {help.fix && <p>{help.fix}</p>}
        {help.command && (
          <>
            <p>To see the report with made-up data on this machine, stop the server (Ctrl-C) and run:</p>
            <p><code data-testid="next-command">{help.command}</code></p>
            <p>It prints who to sign in as.</p>
          </>
        )}
        {health}
      </Notice>
    )
  return (
    <Notice testid="manager-no-store">
      <p><strong>Dash is set up, but it has no report to show you</strong>: none has been given to you, or your job reaches no store.</p>
      <p>A report opens for people it has been given to, directly, through a role or through their job, and shows what their job in the store org chart reaches. Give reports on the <a href="?view=access">Report access</a> page, or sign in as someone who has one.</p>
      {help.command && (
        <p>On this machine, <code data-testid="next-command">{help.command}</code> prints made-up people to sign in as. reader-sm@example.test is a made-up Store Manager.</p>
      )}
      {health}
    </Notice>
  )
}

/**
 * No report for this person (#967 point 11). Who gives reports, and recording the request when
 * someone opens Dash with none, belong to report bundles (#1046): until then the page says so.
 */
function AskForAccess() {
  return (
    <Notice testid="no-access">
      <span>You don't have a report to open yet. Ask the person who gives Dash reports in your company for access.</span>
      <a href={SECTIONS_ADDRESS} data-testid="fix-link">If you work in a store, open Your sections to see what is set against you</a>
    </Notice>
  )
}

function Notice({ children, testid }: { children: React.ReactNode; testid: string }) {
  return <section className="fd-card fd-notice" data-testid={testid}>{children}</section>
}

/** #1195: where a Department Manager's set-up stands (none, waiting, turned down), who reviews it, and the way in. */
function DepartmentCall({ message }: { message: ReachMessage }) {
  const [setup, setSetup] = useState<Setup | null>(null)
  useEffect(() => { let live = true; read<Setup>('department_setup').then(answer => { if (live) setSetup(answer) }, () => {}); return () => { live = false } }, [])
  const ok = setup?.state === 'ok' ? setup : null
  const current = ok?.current
  const title = current?.state === 'waiting' ? 'Your department is waiting for review'
    : current?.state === 'turned_down' ? "Your department wasn't kept" : message.title
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold" data-testid="reach-title">{title}</h2>
      {current?.state === 'waiting' ? (
        <p data-testid="department-waiting">You sent “{current.name}” on {fmtDate(current.asked_on)}. It is waiting for {current.waiting_for}. Your report opens once it is kept.</p>
      ) : current?.state === 'turned_down' ? (
        <p data-testid="department-turned-down">{capital(ok!.reviewer)} didn't keep “{current.name}”{current.reason ? `: ${sentence(current.reason)}` : '.'} Change it and send it again.</p>
      ) : (
        <>
          <span>{message.text}</span>
          {ok && <p className="fd-muted text-sm" data-testid="department-reviewer">{capital(ok.reviewer)} reviews it.{awayLine(ok.reviewer, ok.reviewer_is_team)}</p>}
        </>
      )}
      <div><a href={DEPARTMENT_ADDRESS} className={buttonClasses({ variant: 'primary', className: '!text-action-ink !no-underline' })} data-testid="department-link">{current?.state === 'waiting' ? 'Open your department' : current?.state === 'turned_down' ? 'Change and send again' : 'Set up my department'}</a></div>
    </div>
  )
}

/** #1205: above a pre-filled Department Manager's report, "Set up from your team. Is this right?" */
function ReportPrefill() {
  const [setup, setSetup] = useState<Setup | null>(null)
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    read<boolean>('holds_department_job').then(async holds => {
      if (live && holds === true) { const answer = await read<Setup>('department_setup'); if (live) setSetup(answer) }
    }, () => {})
    return () => { live = false }
  }, [])
  if (done) return <p className="fd-muted text-sm" data-testid="prefill-done">{done}</p>
  const current = setup?.state === 'ok' ? setup.current : null
  if (!current || current.state !== 'set_up' || !current.prefilled || setup?.state !== 'ok') return null
  // A pre-fill is always open for review, so it names its reviewer.
  const reviewer = current.reviewing!.waiting_for
  return (
    <div className="mb-3">
      <PrefillBanner jobId={setup.job.id} name={current.name} prefilled={current.prefilled} reviewer={reviewer}
        onAnswered={async () => setDone(`Thank you. It is your department now; ${reviewer} reviews it.`)} />
    </div>
  )
}

