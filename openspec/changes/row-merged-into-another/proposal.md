> **Proposal only, nothing built.** Written on 11-Dec-2026 while the owner was away, at the manager session's
> direction. The owner picks an option; the spec change and tasks below describe the recommended one.

## Why

Forecasting's Reasons page (`client-apps/jeyarama/forecasting/src/reasons/ReasonsPage.tsx`, 127 lines, with
about 25 lines of rules in `server.ts`) is an admin screen for one list: the official reasons, and the reasons
people wrote in, each with how often it was given. A System Manager promotes a written-in reason, retires it, or
**merges it into another**: the merged one points to the one kept and is retired, and rows that used it are never
rewritten.

Most of that page is what the Admin's list view already does (a list, an edit form, Retire). Two things it lacks
keep the page as code:

| What the page does | In the platform today? |
|---|---|
| List the rows, open one, edit, retire | yes: the list view and form, row retirement |
| Show how many rows use each one | not as a list column; related work on linked rows is open (#1276, #1289) |
| Merge one row into another, keeping what pointed at it | no. `table-merge` folds one Table into another, not one row into another |

Duplicates that must be merged without rewriting history are not special to reasons: stores, people and
suppliers entered twice need the same thing.

## Options

**A. Merging a row into another is a platform feature (recommended).** A Table declares the column that says
"merged into" (a Reference to itself). The Admin offers "Merge into…" on a row: it sets that column, retires the
row, and from then on the platform refuses it as a new value and shows the kept row's name where the merged one
is met. Nothing that pointed at it is rewritten. The Reasons page then becomes the list view with its counts.
- For: one rule for every list with duplicates; the Master Data app will want it for stores and people. About 100
  of the page's 127 lines, and the merge rules in `server.ts`, leave Forecasting.
- Against: a real platform feature (a declared column, a row action, a refusal, a label rule). "Promote" stays
  Forecasting's own either way: it is its rule (ten uses by three people).

**B. Only the counts.** The Reasons page keeps Merge and Promote as code but its two lists become list views
once the list view can show how many rows use each one.
- For: no new platform idea; waits on work already open.
- Against: about 40 lines leave; the merge stays hand-written and the next app writes it again.

**C. Leave it.** One admin page, used by one or two people.
- For: nothing to build or to get wrong before go-live.
- Against: none today; the cost comes with the second list that needs merging.

## Recommendation

**C until go-live, then A**, started from the Master Data app's first real duplicate (a store or a person) so the
feature is drawn from two cases, with Reasons as the second user.

## What Changes (option A)

- A Table may declare a "merged into" column. A row with it set is retired, is refused as a new value with the
  kept row named, and is shown as the kept row where it is met.
- The Admin's row menu offers "Merge into…" to whoever may retire the row.
- Forecasting's `reason` Table declares `merged_into`; its page keeps Promote only.

## Impact

- Platform: Table metadata, the save path's refusal, row labels, the Admin's row menu.
- Forecasting: `featherbase.json`, `reasons/ReasonsPage.tsx`, `server.ts`, a version step.
