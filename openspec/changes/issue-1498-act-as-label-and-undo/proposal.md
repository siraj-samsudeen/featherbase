## Why

A tester acting as a Store Manager saved a forecast change on 02-Dec-2026. Forecasting's Changes page showed it as the Store Manager's alone, and Undo refused it because the change has a grid of reasons. The owner's rule: no screen may name only the person acted as, and a change made while acting must be undoable (#1496, #1498, absorbed here).

## What Changes

- **One label, from the platform.** "Asha R · by Ravi Tester (acting)" wherever a row says who created, changed, decided, asked, answered or explained it, in the Admin and in every app. It comes from the one Act as record, through one shared component and one endpoint; no app works it out itself. It replaces "…, acting as".
- **Forecasting names people by Person, never by name**: the seven text name columns go. Who sent, answered, explained or asked is `created_by`; who decided, was asked or answered is a Link to Person the server fills. Every rule compares person ids. A System Manager no longer acts for a person by name.
- **Undo retires, never deletes**, on every Table, and puts a row's grid rows back with it. The Table's own rules run and are told it is an Act as Undo; an app that refuses names the reason. The summary counts rows retired and put back.

## Capabilities

### New Capabilities

### Modified Capabilities

- `act-as`: the mark's words and where it shows; what Undo does with a row the session made and with grids.

## Impact

- Platform: `POST /api/row_people` names the people on rows, with the mark (one reading of `act_as_change`, shared with `/api/acting_marks`); Undo retires through the save path's hooks, with grid rows in each change's before and after.
- Shared kit: `PersonLabel` takes the acting mark; the marks hook moves there from the Admin.
- Admin: the places that name who changed a row without the mark (form bookkeeping line, retired notice, phone and card lists, home activity) gain it.
- Forecasting: the seven columns, the rules in `server.ts`, every screen that names a person; a version step.
- Dash, Equipment, Tasker, Tickets: not in this change (owner, 02-Dec-2026); they can use the same label later.
