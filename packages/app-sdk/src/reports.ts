// #1555: the platform's rules about reports that an app's server works out itself, for anyone: who a
// report was given to (a person, a platform role, or a group the app answers for).
//
// A door of its own, beside the package's main one: an app's server bundles what it imports, and this
// reaches one file that imports nothing. The main door would bundle every shape the platform checks.
export { grantHeldBy, grantKey, grantRows, reportsGiven, reportsGivenIn, type GrantRowsReader, type GrantTables, type ReadGrant, type EveryReport, type GrantHolder, type GrantReceiver, type GrantRoute, type ReportBundleMember, type ReportGrant } from 'shared/src/report-grants'
