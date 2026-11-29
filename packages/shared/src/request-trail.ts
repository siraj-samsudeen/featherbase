// #1468: the two headers a page sends with every server call, so the Request
// Log can tie a click to the calls it caused. The server keeps them and
// trusts them for nothing.

/** The id the page gave the click, key press or page opening the call came from. */
export const STARTED_FROM_HEADER = 'X-Featherbase-Started-From'
/** The path of the page that made the call. */
export const PAGE_HEADER = 'X-Featherbase-Page'
/** What the person did that caused the call, one of STARTED_BY. */
export const STARTED_BY_HEADER = 'X-Featherbase-Started-By'
/** The control they did it on, by its name on the page, percent-encoded. Never a field's value. */
export const STARTED_LABEL_HEADER = 'X-Featherbase-Started-Label'
/** `background`: the page asked by itself; nobody did anything. */
export const STARTED_BY = ['click', 'key', 'typing', 'hover', 'page', 'back', 'background'] as const
export type StartedBy = (typeof STARTED_BY)[number]
/** Where the page reports the clicks that may cause no call of their own. */
export const REQUEST_TRAIL_PATH = '/api/request_trail'
/** One reported click. `at` is the browser's clock, in milliseconds. */
export interface TrailClick { id: string; by: StartedBy; label: string; page: string; at: number }
