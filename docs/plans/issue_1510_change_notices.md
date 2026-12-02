# #1510: Forecasting tells the other party of a forecast change

Owner rule (02-Dec-2026): when a Store Manager or a category head changes a forecast, the other party is told. No
approval. Bell only.

## Platform: notices from a save

- A server module exports `afterSave: { '<app>.<table>': ctx => … }`. It runs inside the save, after the row is
  written (`after_save`), with the row as written (read-only), `old`, `user`, `roles`, `isNew`, `undo`, `documents`
  (read) and `baseTables`, like a validator.
- `ctx.people.notify(person, { subject, body, path?, email? }, { key? })` checks the notice at once and **queues** it.
  It is sent only after the save's **outermost** transaction commits (`action-transaction.ts`): a notice is gathered by
  an effect that runs only if its own write committed, and one flush after all the effects sends the gathered notices.
  A refused or rolled-back save, or a nested save that rolls back inside an action, tells nobody.
- `key`: within one commit, one notice per (app, person, key); the last one asked for wins. A batch saved in one
  transaction tells each person once, with the whole batch in the last row's notice.
- The app declares the Tables whose saves may notify: `notifiesOnSave` in `featherbase.json`. An undeclared one is
  refused (Access Log, `PermissionError`), and the save with it.
- While acting, the subject gets the platform's acting label after it: `… · by <tester> (acting)` (#1496).
- Recorded in the Notification Log with `created_by` = the app's name; Activity Log as the job notices are.
- Tests: `apps/server/test/runtime-save-notices.test.ts`.

## Forecasting

`afterSave['forecasting.forecast_change']` (pure decisions in `src/changeNotices.ts`, tested there):

| Who changed it (`proposed_by_role`) | Who is told |
|---|---|
| Store Manager | the subcategory's category head (org chart: Merchandise Assignment, the most specific row) |
| a head (Category/Subdivision/Division/Merchandising) or RB (Chief Executive) | the store's Store Manager(s) |
| anyone else (a sent change waiting for approval) | nobody (out of scope) |

- When: a new final change (`approved` at once), and a Withdraw of one (`approved → withdrawn`, by its maker).
- Person ids only: org chart Employee → its `person`. Never the person who made the change; never twice per save.
- Under Act as Undo: nobody is told (the tester taking back their own test).
- One notice per batch (#1509 `change_batch`): key = the batch id, so the last line's notice, counting the batch's
  lines saved so far in that commit, is the one sent. Without a batch, key = the change's row id.
- Words: "<Name> (Store Manager) changed Kurti at ATK: −₹6.14 L (4 subcategories)", "<Name> withdrew their change to
  …". Body: the reasons and the comment. `path` to the Changes page. `email: false`.
- Manifest: `notifiesOnSave: ["forecasting.forecast_change"]`, a version bump with an empty migration step.

## Verify

- Server suite file above; Forecasting `npm test`; both typechecks; `pnpm check:scenarios`.
- Staging with Act As (#1510 item 10), by a separate verifier, with screenshots.
- Production only if code-only relative to `release/jeyarama-dash-prod`; a manifest change needs the deployer.
