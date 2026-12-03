# #1509 · Change a total: spread down, one batch, Withdraw the batch

Builds on #1500 (Forecasting 0.20.0): the change form's parts (number box, valued quick picks, reason tiles by
direction, Comment box, Withdraw) are reused, not copied.

## Decisions taken here (none is a new product rule; each is read from #1509 or #1500)

1. **No new Table, no new column, no manifest change.** A total change is N ordinary `forecast_change` rows (month,
   set_value) sharing `change_batch`. The batch id carries the total it changed:
   `T~<random>~<Level>=<label>/<Level>=<label>…` (e.g. `T~k3f9q2~Store=LKS/Floor=Ground floor`), within the column's
   140 characters. So the release is code-only.
2. **% on a total is on its Feather Forecast**, as #1500's form takes % on a line's Feather Forecast; quick picks
   −10% / +10% likewise, Last year and AOP are the node's sums. The live line reads `Feather Forecast total → new total
   ±change`, as #1500's does.
3. **The spread** (`shared/spread.ts`, pure): kept lines stay at their Final; the rest share
   `new total − kept Finals` in proportion to their Feather Forecast, rounded to rupees, the remainder on the largest
   line, so the After column adds up exactly. A line whose After equals its Final is not written. Refused when the
   lines being changed have no Feather Forecast, or the total left for them is below zero.
4. **Kept by default:** a line whose Final differs from Feather Forecast on the page (someone's change shows there).
   A tick includes it; an included line with the viewer's own change has that change replaced, as a single change does.
5. **Who may change which total** (`shared/can.ts`, `mayChangeTotal`, the one rule the page and server share):
   - Chief Executive (RB): any level;
   - Store Manager: Store, Floor, Section rows (and the page total when it is one store) of their own store;
   - a head: Category rows, when every line under it is theirs;
   - anyone else: none.
   The page draws the button only where it says yes and the person may change every line under it. The server checks
   each batch row twice: the line, as any change (`reviewer`), and the batch's level for the role found there.
6. **Save** writes the rows in turn; if one is refused, the ones already written are withdrawn and the reason shown.
   **Withdraw the batch** withdraws each of the viewer's live rows in that batch through the existing proposer move.
7. **Changes page:** rows sharing a total batch fold into one entry ("Category Kurti at LKS · 12 lines"), with the
   batch's Feather Forecast, Final and Change summed, its reasons and comment once, and the made-by label (with the
   Act as mark) from the platform. Expanding shows its lines.

## Tests first

- `shared/spread.test.ts`: exact sum; remainder on the largest line; kept lines untouched unless included; refusals.
- `shared/can.test.ts`: `mayChangeTotal` for Store Manager, head, RB, Team Leader (refused), and a store that is not
  theirs.
- `server.test.ts`: a batch row by a Store Manager at Category level is refused; by a Team Leader refused; RB passes;
  bad batch ids refused; reasons by direction and the comment rule hold for batch rows (existing `checkReasons`).
- `shared/totalChange.test.ts` (or the form's test): reasons offered follow the direction of the total change; the
  comment is Required until a reason is ticked.
- `chainWrites` batch writes: all saved, one refused → the saved ones withdrawn; Withdraw the batch.
- `changes/feed.test.ts`: a batch folds into one entry with its lines.
- Final and Change totals net after a batch (MeasureTable's `finalOfItem` over the batch lines).

## Staging (Act As)

As RB, a category −5%, preview sums; as a Store Manager, their store +3% with one line kept; Withdraw a batch; Final
and Change totals net. A verifier subagent returns spec-vs-built with screenshots.
