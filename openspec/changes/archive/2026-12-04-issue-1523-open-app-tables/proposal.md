## Why

Apps are building blocks. One app's tables, such as shared master data, are renamed and extended live by the people who run an instance, and other apps read and write them. Today the platform refuses most of that "for protection": an admin can't rename or delete an app's table, a table another app links to can't be renamed, an app's actions can't touch another app's tables, and an upgrade can't grant access to everyone, a platform role or a role the app doesn't declare, or give a job new access. The owner's rule is to protect by showing (declare, count, preview, record), not by refusing (#1523).

## What Changes

- **An admin renames or deletes an app's table** like any other table. It stays the app's; its rows, history, links (other apps' too) and access follow a rename. The access log records who did it.
- **A table another app links to can be renamed**; the other app's links follow it.
- **The differences show.** Where an instance's app tables no longer match what the app declares (a table renamed or deleted, a column added, renamed or removed by hand), the app's next upgrade preview lists each one, even when the preview is refused.
- **An app works with another app's tables.** Its actions and reads may declare them and read and write them as the person acting, under that person's permissions; base tables an administrator links may be another app's.
- **An upgrade applies every access rule its version adds**, for any role on any table, each listed in the preview and recorded in the activity log.
- **An upgrade can give a job new access**, listed in the preview and recorded in the activity log.
- Kept, by agreement: a data-removing step must be declared as removing data, with its count in the preview; a new version may not rewrite an applied step.

## Capabilities

### New Capabilities

### Modified Capabilities

- `tables-and-fields`: renaming a table no longer leaves out tables an app installed.
- `table-deletion`: an installed app's table can be deleted on its own.
- `trusted-runtime-packages`: an admin renames an app's table; differences from the app's declaration show before its upgrade; upgrades add any access rule; upgrades can give a job new access.
- `transactional-runtime-actions`: actions, reads and base tables work with another app's tables.

## Impact

- Server: `table-rename.ts` (one rename for every table that may be renamed), `table-engine.ts` (`deleteTable`), `runtime-actions.ts` and the manifest check in `runtime-packages.ts` (another app's tables), `change-proposals.ts` (base tables), `runtime-packages.ts` (upgrade grants, differences in the preview), `app-jobs.ts` (job gains).
- No migration, no wire change beyond two new preview fields (`differences`, a job change's `gains`).
