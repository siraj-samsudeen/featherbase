## Why

Siraj, 29-Nov-2026 (#1466): a System Manager needs one place to see and change who reads a Table. The row rule
(#1459) decides which rows a person reads, and today it can be set only through the API. The Table builder and the
import wizard make a Table that is closed, and nothing on screen says so or where to open it.

## What Changes

- **New: table access.** One page per Table holds its grants (who reaches it), its row rule (which rows they read)
  and the further limits on it (Data Scope, shares, the app's access policy), in the order the server checks them.
  The rule is chosen from the closed set and read back in a sentence before it is saved.
- The page replaces the Table's permission grid, and takes its place in the Table's menu. **BREAKING**: the grid's
  address is gone.
- After the Table builder or an import makes a Table, the result says it is closed and leads to this page.

The mockup the owner agreed is `docs/design/access-screens/` (screen A2, sections 1 to 3). Not in this change: the
count of what the rule gives each person (section 4), the list of every Table's access, the step-by-step check of one
person and the changes to View As.

## Capabilities

### New Capabilities

- `table-access`: one page where a System Manager sees and changes who reaches a Table and which of its rows they read.

### Modified Capabilities

None. The row rule itself is `row-access` (#1459), and grants are `permissions-and-roles`; neither promise changes.

## Impact

`apps/web/src/pages/TableAccess.tsx` (new, replacing `components/PermissionManager.tsx`), `router.tsx`,
`components/ListView.tsx`, `pages/TableBuilder.tsx`, `pages/ImportWizard.tsx`; `packages/shop-floor` (a choice of
cards and a picker of several values); `packages/shared/src/row-rule.ts` (the rule as a sentence);
`apps/server/src/table-access.ts` and one System-Manager-only read, `GET /api/table_def/:name/access`.
