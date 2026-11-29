## Why

Siraj, 29-Nov-2026 (#1466): "that also multiplies with the use as thing, so that also has to be made clear." A tester
who views as someone (#1222) sees that person's pages, but the pages say little about it: a dark strip names the
person, a list shows fewer rows with no word of how many were left out or why, and a record simply has no Save.
The tester has to guess whether a missing row is the person's access or a fault.

## What Changes

- The bar shown while viewing as someone, on every page of the Admin, the account pages and the apps, now says who is
  viewed (a link to their record), that it is read-only, who is really signed in, and when it ends, and offers to
  switch person and to exit, as screen A4 of the agreed mockup (`docs/design/access-screens/`) shows.
- Every list of a Table says, while viewing, how many of the Table's rows the person reads out of how many there are,
  and leads to the check of why (Check access, `issue-1466-check-access`) for that person and Table. The total is
  told only to a tester who may know it, and the check only to one who may open Check access.
- A record opened while viewing says that View as is read-only, instead of only leaving Save out; a change asked for
  in the person's name is refused in those words.
- View as can be started from Check access and from the page of what a person can see; Exit goes back to the page
  the tester started from.

View as stays read-only, as #1222 built it: only reads run as the person viewed, and the pages offer no change. Its
design decision D2 stands (a change the tester still sends is the tester's own, never the person's; a server mode
that refuses every change was rejected by the owner, 16-Nov-2026). Not in this change: acting as the person, undo,
the mark on a change and giving Act as (the second half of piece 4 of #1466, which waits for an ADR).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `view-as`: the bar says who, read-only, by whom and until when; lists say how many rows the person reads and lead
  to why; a record says it is read-only; viewing starts from the pages about a person and Exit returns. `view-as` is
  still the change `view-as` (#1222), not yet archived, so these are added requirements beside its own.

## Impact

`apps/web/src/components/ViewAs.tsx` (the bar, starting from a page, Exit's return), `components/ViewAsRows.tsx`
(new: the count on a list and the check in place), `components/AccessCheckSteps.tsx` (which records the viewer may
open), `components/ListView.tsx`, `components/FormView.tsx`, `pages/AccessExplanation.tsx`;
`apps/server/src/view-as-rows.ts` (new) and three reads the tester asks as themself, `GET /api/view_as/rows`,
`GET /api/view_as/check` and `GET /api/view_as/may`, which answer counts and reasons, never a row;
`view-as.ts` (who is really signed in), `refusals.ts` (the refusal's words while viewing).
