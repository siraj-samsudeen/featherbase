// Dash's calls into the platform: Shop Floor's app client (#1536), named for Dash, and Dash's calls to Tickets.
import { ApiError, appClient, runningApp } from '@featherbase/shop-floor/app-client'
import { version } from '../package.json'

export { startViewAs, viewAsOffer } from '@featherbase/shop-floor/app-client'

const dash = appClient('dash', version)
export const { read, act, accessFacts } = dash
/** Every call into the platform for one of Dash's own Tables names the version this page was built at. */
export const APP_VERSION_HEADERS = dash.headers

/** #1240: Tickets on this instance; a refusal when it isn't running here. */
async function tickets() {
  const client = await runningApp('tickets')
  if (!client) throw new ApiError("tickets isn't running on this instance", 404)
  return client
}

/** Whether Tickets runs here, so the page offers "Report an issue" only where a ticket can be raised. */
export const ticketsRunning = async () => (await runningApp('tickets')) !== null

/**
 * Raises a ticket in Tickets as the signed-in person. A retry of the same submission sends the same
 * key and payload, so a ticket whose answer was lost is answered again, never raised twice.
 */
export const raiseTicket = async (submission: { key: string; payload: Record<string, unknown> }) =>
  (await tickets()).act<{ ticket: { row_id: string; title: string; ticket_state: string } }>('create', submission.payload, { key: submission.key })

export interface OpenFeedback { row_id: string; title: string; ticket_state: string; problem: string | null; about: string | null }

/** The signed-in person's own open feedback on one report, newest first. */
export const openFeedback = async (reportKey: string) =>
  (await (await tickets()).read<{ answer: { tickets: OpenFeedback[]; count: number } }>('about_report', { report_key: reportKey })).answer
