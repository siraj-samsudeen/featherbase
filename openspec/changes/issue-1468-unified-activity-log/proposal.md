## Why

A person's save was refused on production and nobody could say who it was, which row, or what message they saw (#1468). Featherbase records what people do in several places (Access Log, Activity Log, Version, User Event, Job Execution), each written by the routes that remember to, and none of them covers a refused save or an app's read. No two of them share an id, so one click cannot be followed through its server calls.

## What Changes

- **New: the Request Log.** Every server call a person, an access token or a job causes leaves one record: who, when, what it was about (the Table and row, the app read, the action or the job), the result (OK, refused, error) and the message the caller was told. It is written when the call ends, apart from the call's own work, so a refused save is recorded although nothing it changed was kept.
- The page gives each thing a person does (a click, a key press, typing, resting on a link, opening a page, going back) an id and sends it with every call that follows, with the name of the button, link, tab or field, so a click, its calls and their results are found together. A call the page makes by itself is marked as nobody's doing. No app changes: the page's own entry and the bar every app page loads add it.
- A click on a button, a link or a tab is recorded even when it causes no call (a Cancel, a tab already loaded), as the page reports it. What a person types is never recorded.
- While a tester views as someone, the record names the tester and says whom they viewed as.
- An administrator searches it on the Admin's own list page, by person, Table, row, result and time. Nobody else reads it and nobody edits it.
- Reads are recorded in full, not sampled. Reads and job runs that succeeded are kept 30 days; saves, actions, sign-ins, refusals and errors 400 days.
- It never holds a request's body, its query string, a header or a token.
- The existing records keep their meaning. Folding Access Log and Activity Log into the Request Log is a later decision.

## Capabilities

### New Capabilities
- `request-log`: one record of every server call, and how an administrator finds and follows them.

## Impact

`apps/server/migrations/0188_request_log.sql`, `request-log.ts`, `request-context.ts`, `jobs/purge-request-log.ts`, and one line each in `index.ts`, `auth.ts`, `document.ts` and `jobs.ts`; `apps/web/src/lib/request-trail.ts`, installed by `main.tsx` and `bar/main.tsx`. One more insert per call: measured in the issue.
