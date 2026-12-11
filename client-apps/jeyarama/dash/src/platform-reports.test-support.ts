// #1555: the platform's reports helper, for tests that call a read without the platform: the same
// code the platform binds to a reader's places. Not part of the backend: nothing the server imports reaches it.
export { reportsFor } from '../../../../packages/shared/src/report-filters.ts'
