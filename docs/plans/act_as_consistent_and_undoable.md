# Act as: one label everywhere, and Undo that works for grids

Absorbs #1496 (Forecasting `proposed_by`) and #1498 (Undo refuses grids). Builds on #1469.
Coordinates with #1497 (hide write actions while View as) and #1500 (Forecasting Changes
page redesign): this plan changes *who* is named, not the layout #1500 redesigns.

## The rule (owner, 02-Dec-2026)

No place where a change made while acting shows only the acted-as person. Every place that
names who created, changed, decided, withdrew or explained something says both, the same way,
from one source.

## One source

`act_as_change` (tester, person, table, row, kind, before, after) stays the only truth. Nothing
copies the tester onto app rows.

- **Server**: `/api/acting_marks` (already there) answers, for rows of one Table, whether each was
  created while acting and whether its last change was. It is extended to also answer **named
  columns** (for example Forecasting's `decided_by`): for a Link-to-Person column, the change
  that set it is found in `act_as_change` by its `after`, so "Decided by" carries the mark too.
- **Shared UI**: the mark moves from `apps/web/src/components/ActAs.tsx` into
  `@featherbase/shop-floor`, beside `PersonLabel`, as one component and one hook:
  - `PersonLabel` gains an optional `acting` prop and draws the mark after the meta.
  - `useActingMarks(table, rows)` lives in shop-floor, so the Admin and every app read the
    same endpoint the same way.
  - `ActingBy` in apps/web becomes a re-export, then goes.

## The label (wording proposed; needs the owner's yes)

```
Asha R  ·  by Ravi Tester (acting)
E1001 · Store Manager · Lakeside
```

- The name is the person acted as (the change is theirs), as a link.
- ` · by <tester> (acting)`: the tester's name as a link, then "(acting)".
- The code · role · place line is the person's, as `PersonLabel` draws it today.
- Inline layout (list cells, activity lines): `Asha R E1001 · Store Manager · by Ravi Tester (acting)`.
- Hover title on "(acting)": "Ravi Tester made this change while acting as Asha R. It counts as hers."
  (wording pronoun-free: "It counts as theirs.")

This replaces today's `Asha R · by Ravi Tester, acting as`.

## Surfaces (each must use the shared label)

From the audit of 02-Dec-2026. "Mark today" = shows the acting tester already.

**Admin (apps/web)**: mark today
- History "created this" / each change / comment author (ActivityTimeline): yes
- Change record "Changed by" (ChangeRecord): yes
- Form footer "Last changed … by" (SaveState): yes
- List table cells created_by / updated_by: yes; **retired_by: no**
- Phone list cards, "List and record" cards: **no** (outside the marks provider)
- Read-only form line "Created … by, updated … by" (BookkeepingLine): **no**
- Retired notice "Retired … by" (RowRetirement): **no**
- Home activity feed, Team tab (ActivityFeed): **no**
- Act as session list, Exit dialog, Access Log panel: yes ("Undone by" plain text)
- Not row changes, left alone: archive banner, import conflicts/batches, access grants
  "given by", sign-in "linked by", access tokens, merged person, renamed-Table page.
  None of these can be done while acting (#1469 refuses them), so no mark can arise.

**Forecasting**: none have the mark
- Changes page "Changed by" (proposed_by), "Approved/Replaced/Sent back by" (decided_by)
- Changes page questions "X asked Y", answer author (asked_by, answered_by)
- Proposal cards (Proposals.tsx), Store Manager table "Sent by"
- Line questions "answered by" (Questions.tsx), RB questions "asked by" (RbParts.tsx)

**Dash**: buyer-move card "who asked", report grants "Given by", department setup requester.
**Equipment**: transfers "Requested/Approved by", finance "recorded/matched/approved by",
counts "scanned/tagged/recorded/signed/recounted by", custody "Returned by".
**Tasker** (example app): activity, discussion, attention, "Submitted/Verified by", issue log.
**Tickets** (example app): history events, "Raised By", "replaced by".

**Server-rendered**: emails carry "This was done by T, acting as P." already (queueEmail);
mention notices yes; **assignment notice, app bell notices, invitation email: no**.

## Forecasting (#1496)

1. Drop `forecast_change.proposed_by`. Who sent = `created_by`.
2. `decided_by` becomes a Link to Person, filled by the server from `ctx.user`.
3. Approval rules compare ids: take back own = `me === old.created_by`; decide = `me !== old.created_by`;
   take back a decision = `me === old.decided_by`.
4. `reviewer()` loses the admin-by-name path.
5. Changes page "Changed by" / "Decided by" use the shared label with the mark.
6. Version bump, with an upgrade step (production has 0 changes; staging rows are converted or
   cleared, owner's call).

## Undo (#1498)

1. Created while acting → **retire** (not delete), grid and all, in Undo's one transaction,
   through the Table's hooks. An app refusal becomes the skip reason.
2. Changed while acting → restore parent fields and grid rows from `before`; `before`/`after`
   gain the grid rows.
3. A row changed since by someone else is skipped, as today.
4. Summary: "N retired · M put back · K skipped".

## Owner's decisions (02-Dec-2026)

1. **Label**: "Asha R · by Ravi Tester (acting)", the person's code · role · place under the name;
   inline: after the meta. Hover on "(acting)": "Ravi Tester made this change while acting as
   Asha R. It counts as theirs." Replaces "…, acting as" in the Admin too.
2. **Scope**: Forecasting first (with the shared label, the endpoint, the Admin gaps and Undo).
   Dash, Equipment, Tasker and Tickets go to a cloud session that builds on the shared label once
   it is pushed, merged when done.
3. **All seven Forecasting name columns become Person**: `proposed_by` and `reviewer`,
   `explained_by`, `asked_by` are dropped for `created_by`; `decided_by`, `asked_of` and
   `answered_by` become Links to Person, filled by the server. Every rule compares ids.
4. **Forecasting accepts a retire only from an Act as Undo** (the platform tells the hook so);
   any other retire of a Forecasting row is refused.
5. **Undo retires on every Table**: it never deletes. A created row is retired with reason
   "Undone: Act as session …" and keeps its history. A Table that can't be retired: skipped
   with that reason.

Data: production has 1 forecast change (withdrawn, no decision), 4 line answers whose
`created_by` is each answerer, no questions or day explanations; staging 2 changes and 1
answer. Dropping the text columns loses nothing; no conversion.

## Tests

- Shared label: same text on record page, list, history, Forecasting Changes page.
- Two people with the same name: approval rules by id.
- System Manager without a place is refused and stores no label.
- Undo: created-with-grid retired; changed-with-grid restored; changed since → skipped;
  app refusal → skip reason; Forecasting change with two reasons retired.
- `runtime-upgrade-chain.test.ts` from the release branch's Forecasting version.

## Verification

All `test.yml` jobs, both typechecks, then the staging walk-through in the brief.
