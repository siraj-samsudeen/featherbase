## Why

Siraj, 29-Nov-2026 (#1466): a System Manager can now see and change one Table's access on its Access page, but has
no place to see every Table's access at once: which Tables everyone reads whole, which are still closed, which are
narrowed further. The screens about access (people, roles, the Access Log) are also scattered across the sidebar.

## What Changes

- **New: access overview.** A list, "Access to Tables", with one line per Table: who reaches it, which rows they
  read, and what else narrows them, each line leading to that Table's Access page. Filters with counts pick out the
  Tables everyone reads whole, those with no rule yet and those narrowed further; a search box narrows by name.
- A System Manager's sidebar gains a group "Access": Tables (the new list), People, Roles and the Access Log (the
  lists that exist today).

The mockup the owner agreed is `docs/design/access-screens/` (screen A1). Not in this change: the step-by-step check
of one person ("Check access") and the changes to View As.

## Capabilities

### New Capabilities

- `access-overview`: one list where a System Manager sees every Table's access, and one sidebar group for the screens about access.

### Modified Capabilities

None. A Table's own Access page is `table-access` (the change `issue-1466-table-access-page`); the row rule is
`row-access` (#1459).

## Impact

`apps/web/src/pages/AccessTables.tsx` (new), `router.tsx`, `pages/AdminLayout.tsx` (the sidebar group);
`packages/shared/src/app-routes.ts` (the page in the Admin's page catalogue);
`apps/server/src/access-tables.ts` and one System-Manager-only read, `GET /api/access/tables`, which answers names,
counts and words, never a row, in a fixed number of queries.
