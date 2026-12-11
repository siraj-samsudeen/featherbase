// #1555: a report engine is the tool a report was built in. The platform asks it to open a report
// with a reader's filters; everything about how that tool is spoken to stays in here. The first
// engine embeds MotherDuck Dives. This file imports nothing.

/** What is asked of an engine: one report, as one account, with the filters worked out for the reader. */
export interface ReportOpenAsk {
  readonly engine: string
  /** The report's id in its engine. */
  readonly id: string
  /** The engine account the report opens as, and its token. */
  readonly account: string
  readonly token: string
  readonly state: Record<string, unknown>
}

/**
 * The frame to show, or why it did not open: `failed` is for whoever runs the instance, `answer`
 * what the engine said with every secret blanked, and `tooLarge` an ask the engine would not take
 * for its size. `bytes` is the size of what was sent.
 */
export type ReportOpened = { readonly frame: string; readonly bytes: number }
  | { readonly failed: string; readonly answer?: string; readonly tooLarge: boolean; readonly bytes: number }

export interface ReportEngineIo {
  readonly fetch: typeof fetch
  /** Every secret the read holds: none may reach `answer`. */
  readonly secrets: Readonly<Record<string, string>>
}

export interface ReportEngine {
  /** Where its frames are served: an app that opens its reports allows this origin for frames. */
  readonly frameOrigin: string
  open(ask: ReportOpenAsk, io: ReportEngineIo): Promise<ReportOpened>
}

/** How long an engine has to open a report. */
export const REPORT_OPEN_TIMEOUT_MS = 10_000
/** How much of an engine's answer to a refused ask is kept. */
export const REPORT_ANSWER_CHARS = 500

/** An engine's answer for the log: every secret blanked, longest first so one that contains another goes whole, then cut short. */
function kept(text: string, secrets: Readonly<Record<string, string>>): string {
  let safe = text
  for (const secret of Object.values(secrets).filter(Boolean).sort((a, b) => b.length - a.length)) safe = safe.split(secret).join('[secret]')
  return safe.slice(0, REPORT_ANSWER_CHARS)
}

const DIVE_API = 'https://api.motherduck.com'
const DIVE_ORIGIN = 'https://embed-motherduck.com'
/** MotherDuck's answer to an embed request too large to take. */
const TOO_LARGE = 413

/** MotherDuck Dives: a session is minted for the account with the filters as the Dive's initial state, and shown in MotherDuck's sandbox frame. */
const motherduckDive: ReportEngine = {
  frameOrigin: DIVE_ORIGIN,
  async open(ask, io) {
    const body = JSON.stringify({ username: ask.account, initial_state: ask.state })
    const bytes = new TextEncoder().encode(body).length
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), REPORT_OPEN_TIMEOUT_MS)
    try {
      const response = await io.fetch(`${DIVE_API}/v1/dives/${encodeURIComponent(ask.id)}/embed-session`, {
        method: 'POST', headers: { authorization: `Bearer ${ask.token}`, 'content-type': 'application/json' }, body, signal: abort.signal,
      })
      const text = await response.text().catch(() => '')
      const answered = (() => { try { return JSON.parse(text) as { session?: unknown } | null } catch { return null } })()
      if (response.ok && typeof answered?.session === 'string') return { frame: `${DIVE_ORIGIN}/sandbox/#session=${encodeURIComponent(answered.session)}`, bytes }
      return { failed: `embed API answered HTTP ${response.status}`, answer: kept(text, io.secrets), tooLarge: response.status === TOO_LARGE, bytes }
    } catch (error) {
      return { failed: abort.signal.aborted ? `embed API gave no answer in ${REPORT_OPEN_TIMEOUT_MS} ms`
        : `embed API unreachable: ${(error as Error)?.constructor?.name ?? 'error'}`, tooLarge: false, bytes }
    } finally {
      clearTimeout(timer)
    }
  },
}

/** Every engine the platform has, by the name a report names it by. */
export const REPORT_ENGINES: Readonly<Record<string, ReportEngine>> = Object.freeze({ motherduck_dive: motherduckDive })
