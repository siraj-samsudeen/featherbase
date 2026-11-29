## Why

View as (#1222) is for looking only, so a tester cannot test anything that needs an action: a save, a submit, an approval. Today the way round it is to ask the person for their password. Act as lets a trusted tester work as the person, and every change says who really made it (#1469).

## What Changes

- A second capacity beside View as: **Act as**. It has its own grant, an app role named by the app next to its View as role, given like any role by a System Manager. Dash names **Act As Tester**.
- One button: a person who may act sees Act as, a person who may only view sees View as. The picker, the bar, Switch, Exit and how long it lasts are the same; the bar says which it is.
- While acting, a change runs as the person, with the person's permissions, through the same save path as their own. It is marked for good with the tester and the session: history reads "<person> · by <tester>, acting as", and so does every place that shows who created or last changed the row.
- While acting, only rows of the organisation's own Tables, comments and to-dos can be changed, and only an app action the app has named as safe. Everything else is refused: people, passwords, sign-in methods, tokens, roles, permissions, shares, row rules, settings, files, imports.
- A System Manager can be acted as only by a System Manager. A session is started only by the tester under their own grant, never from inside a session under the person's.
- Taking the grant away ends a running session at its next request. Each start, switch and end is in the Access Log with tester and person.
- The bar counts the session's changes and lists them, each row a link. At Exit the tester keeps them or undoes them all; a row someone changed since is left alone. Undo is also on the session's Access Log rows, for the tester and a System Manager.
- A notification caused by a change made while acting says the tester did it, acting as the person.
- **BREAKING** (View as): while only viewing, a change is now refused with "View as is read-only". Before, it ran as the tester themself. The tester's own account pages and own preferences still work.
- ADR 0028 supersedes #1222's read-only decision (the view-as change's design D2).

## Capabilities

### New Capabilities

- `act-as`: work as another person, with every change marked.

### Modified Capabilities

## Impact

- Platform: the session check, the permission checks, the save path's marks, the Access Log, notifications; migration 0187 (the session's mode, and one record per change made while acting); the manifest's `viewAs.actRole` and `actAsActions`.
- Web: the View as button, picker and bar; the acting mark in a row's Activity, on a Version, and beside created by and last changed by.
- Dash: the Act As Tester role with View As Tester's reads, the actions safe while acting, "Act as" where it offered "View as"; a version step, no Table change.
