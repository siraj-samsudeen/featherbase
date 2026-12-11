// #1555: the platform's reports helper, for tests that call a read without the platform: the same
// code the platform binds to a reader's places. Not part of the backend: nothing the server imports reaches it.
export { reportsFor } from '../../../../packages/shared/src/report-filters.ts'
import { REPORT_ENGINES, REPORT_OPEN_TIMEOUT_MS } from '../../../../packages/shared/src/report-engines.ts'

/** How long the Dive engine waits, and where it serves its frames (featherbase.json's `frameOrigins`). */
export const EMBED_API_TIMEOUT_MS = REPORT_OPEN_TIMEOUT_MS
export const EMBED_ORIGIN = REPORT_ENGINES.motherduck_dive.frameOrigin
