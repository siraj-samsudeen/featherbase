## Why

An instance often has Tables built by hand (Site, Employee, …) before any app declares them. When an app later declares them so their shape lives in a repository, it cannot be installed: a packaged app may only declare app-prefixed Tables, and even a plain name is refused with "Table Site already exists". Featherbase already adopts an existing role, grant or Data Source at install, never a Table (#1524).

The owner chose that adoption never stands in the way: differences are shown, never refused, and data is never touched.

## What Changes

- A packaged app may declare a Table by a plain name (`Site`), as it stands on an instance. It lives in the instance's own storage, beside the instance's other Tables.
- Installing or upgrading such an app takes over a same-named Table that belongs to no app: it becomes the app's Table, keeping every row, link, comment and grant.
  - A column the app declares and the Table lacks is added.
  - A column the Table has and the app does not declare is kept, as the instance's own column.
  - A property both state differently (label, module, type, choices, required, link target, …) keeps the instance's value. Only what the app declares is compared.
- A Table that belongs to another app, a platform Table, or a different kind of Table (a view, a Settings Table, an outside one) is still refused.
- The install's catalog entry and the upgrade preview list each Table that would be adopted with its differences; the activity log records each adoption; the deploy prints them.
- Instance health gets one check per app, "Tables match the app": where its plainly named Tables differ from what it declares.
- Out of scope: writing those differences back out as the app's next upgrade step (#1525).

## Capabilities

### Modified Capabilities

- `trusted-runtime-packages`: an app may declare plainly named Tables and adopt unowned ones; how adoption fits "Installing fresh and upgrading give the same tables" and "Platform storage is explicit".
- `instance-health`: a check per app that its adopted Tables match its declaration.

## Impact

- `apps/server/src/runtime-packages.ts` (declaration check, catalog, upgrade preview), `apps/server/src/apps.ts` (install), `apps/server/src/runtime-migrations.ts` (`addTable`, `addColumn`, own-Table check), a new `apps/server/src/table-adoption.ts`, `apps/server/src/instance-health.ts`, `apps/server/src/deploy-instance.ts`.
- No platform migration: adoption sets the Table's owning app; the differences are worked out from the stored and declared definitions when asked.
