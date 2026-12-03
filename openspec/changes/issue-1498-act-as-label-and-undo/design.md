## Decisions

### D1. Apps read the mark from the platform; nothing copies the tester onto app rows

`act_as_change` stays the only record, read by one function (`actingByColumn`). Apps ask
`POST /api/row_people` for the person columns of their rows (created, changed, retired by, and
Link-to-Person columns such as Forecasting's `decided_by`): each person's name, label and, where a
tester acting as them put them there, the tester. `RowPersonLabel` / `PersonLabel` in
`@featherbase/shop-floor` draw it. The Admin keeps `/api/acting_marks` for its own cells, read by the
same function, and draws the shared mark.

Rejected: an `acting_tester` column stamped on each row by the save path. Every app Table
would grow a platform column, a row changed twice would need history to tell which change it
names, and an app could still forget to show it.

### D2. Undo runs the Table's own rules, told it is an Undo

Retiring a row the session made goes through the same hooks as Retire, with `ctx.undo` set
(the Act as session). An app may refuse; its message is the skip reason. Forecasting accepts a
retire only under `ctx.undo` (owner, 02-Dec-2026).

Rejected: writing directly, as Undo did for changed rows. A retired forecast change would then
skip Forecasting's status rules and could leave a replaced change pointing at nothing.

### D3. Undo never deletes

A row the session made is retired with reason "Undone: Act as session <id>", on every Table,
and keeps its history (owner, 02-Dec-2026). A Table that cannot be retired is skipped with
that reason. Rejected: deleting where there is no grid, which loses what the tester did and
gives two behaviours.
