// #1468: the two headers a page sends with every server call, so the Request
// Log can tie a click to the calls it caused. The server keeps them and
// trusts them for nothing.

/** The id the page gave the click, key press or page opening the call came from. */
export const STARTED_FROM_HEADER = 'X-Featherbase-Started-From'
/** The path of the page that made the call. */
export const PAGE_HEADER = 'X-Featherbase-Page'
