## Why

Siraj, 29-Nov-2026 (#1466): "whatever touches access and restrictions … we should have a UI that shows, allows us to
edit and also helps the user to visualize what really happens." A System Manager can now see and set a Table's access,
but cannot ask the question support asks every week: why does this person see these rows of this Table, or none of
them? Today that means reading the grants, the row rule, the person's Data Scopes, the app's policy and the shares by
hand, and trusting that nothing was missed.

## What Changes

- **New: access check.** A page, "Check access", where a System Manager picks a person and a Table and sees, step by
  step in the order the server applies them, what decides which rows the person reads: signing in, a grant, the row
  rule, Data Scope, the app's access policy, and rows shared with them. Each step says what was found, where it comes
  from and how many rows are left after it; a step that stops the person is marked. One sentence states the outcome.
  The check has an address that names the person and the Table, so it can be linked to.
- A Table's Access page gains "What this gives, today": for a few of the people who reach the Table, the rows each
  would read with the rule as chosen on the page, before it is saved, each leading to that person's check.
- The Table's Access page and a person's page ("What a person can see") lead to the check. The sidebar's Access
  group gains "Check access".

The counts are taken with the conditions the server reads the person's own lists by, so the page cannot say one thing
while the person gets another. A count that takes too long says so instead of holding the page.

The mockup the owner agreed is `docs/design/access-screens/` (screen A3, and section 4 of A2). Not in this change:
acting as a person (piece 4 of #1466), and listing a shared row in the person's list of the Table.

## Capabilities

### New Capabilities

- `access-check`: a System Manager checks, step by step, what one person reads of one Table and why, and what a rule would give before it is saved.

### Modified Capabilities

None. The Access group of the sidebar is `access-overview` and a Table's Access page is `table-access`, both still
changes of #1466 (`issue-1466-access-tables-list`, `issue-1466-table-access-page`); the scenario of the Access group
there names the new page.

## Impact

`apps/web/src/pages/AccessCheck.tsx` (new), `pages/TableAccess.tsx` (section 4, "Check a person"),
`pages/AccessLayouts.tsx` (a check link per Table on a person's page), `router.tsx`, `pages/AdminLayout.tsx`;
`packages/shared/src/app-routes.ts` (the page in the Admin's page catalogue);
`apps/server/src/access-check.ts` (new) and two System-Manager-only reads, `GET /api/access/check` and
`GET /api/table_def/<table>/access/preview`, which answer counts and reasons, never a row;
`apps/server/src/query.ts` (the list's WHERE also returned in its parts: base, grant, rule, Data Scope, policy) and
`row-rule.ts` (a rule tried for one read, without storing it).
