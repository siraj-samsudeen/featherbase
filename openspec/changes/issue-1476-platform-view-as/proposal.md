## Why

View As and Act As let a trusted tester see, or work, exactly as another person does, without their password (#1222, #1469). Today they exist only when an installed app switches them on, and only Dash does. An instance running only Tasker and Tickets has no way to let anyone test as a colleague (#1476).

## What Changes

- **View As Tester** and **Act As Tester** become the platform's own roles, on every instance. A System Manager gives them to one person at a time. They are never given automatically: not to everyone who signs in, not through an app's roles or the org chart, and holding System Manager does not include them.
- The picker finds people on its own, by name, email or a role they hold, and shows each person's email and roles under their name. An app that knows more about people (Dash: employee code, job and store) still adds its matches and its own line.
- Every guard stays as it is: nobody views themselves, a System Manager, an Administrator, a built-in or turned-off person; viewing is read-only; acting is marked with the tester and can be undone; every start, switch and end is in the Access Log; a session ends after 60 minutes.
- Tasker and Tickets open their own actions to acting, so a tester can change something there as a colleague and undo it.
- Dash moves onto the platform roles. The role names stay the same, so everyone who holds them keeps them, and Dash's own declaration of View as goes.

## Capabilities

### Modified Capabilities

- `view-as`: given by the platform on any instance; the built-in person search; testing given only by hand.
- `act-as`: given by the platform on any instance.

## Impact

- Platform: a migration that makes sure both roles exist and that no app counts them as its own; the tester check reads the platform roles instead of an app's declaration; the built-in person search; the roles refused in the everyone setting, App Role Bindings, org chart roles and an app's role defaults. The manifest's `viewAs` goes; an app's extra people search moves beside its `people.describe`.
- Web: the picker's search hint and the person line.
- Apps: Dash (a version step, no Table change), Tasker and Tickets (their actions open to acting).
- Before this reaches production, the migration is rehearsed on a restored snapshot (docs/DEPLOY.md).
