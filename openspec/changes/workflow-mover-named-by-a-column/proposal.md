> **Proposal only, nothing built.** Written on 11-Dec-2026 while the owner was away, at the manager session's
> direction. The owner picks an option; the spec change and tasks below describe the recommended one.

## Why

A forecast change has a status (sent, approved, rejected, replaced, withdrawn) and rules for who may move it. Those
rules are hand-written in Forecasting's server (`CHANGE_MOVES` and `moveChange` in
`client-apps/jeyarama/forecasting/src/server.ts`, about 85 lines), although the platform has workflows: states,
actions, who may take each, a condition on the row, one winner when two people act together.

Forecasting could not use a workflow because of who its movers are. A workflow action is for roles. A change is
moved by a person the row names:

| Mover | Who that is | Can a workflow say it today? |
|---|---|---|
| The proposer | whoever sent the change (`created_by`) | no |
| Who decided | whoever approved or rejected it (`decided_by`) | no |
| The decider | the Store Manager of the line's store, from the org chart, and never the proposer | no (a role is not enough) |

The rest of `moveChange` is Forecasting's own: which fields are frozen once sent, stamping the decision, a note
required when sending back.

## Options

**A. A workflow action can be for the person a column names (recommended).** An action gains "by the person in
`created_by`" (or any column holding a person), beside "by these roles", and "not by the person in `created_by`".
Forecasting declares the change's states and moves as a workflow. The org-chart check for the decider and the
stamping stay in its hook.
- For: closes a real gap in workflows that other apps meet (a request withdrawn only by its sender, an approval
  undone only by its approver); the table of moves, the part people need to read, becomes data the Admin can show.
  About 40 of the 85 lines leave the app.
- Against: it changes how the most sensitive write in Forecasting is refused, so every refusal message and the
  page's buttons must be checked again. Not before go-live.

**B. A workflow action can also ask the instance's org chart.** As A, and an action may be for "whoever the org
chart places over this row" (the Store Manager of the row's store).
- For: nearly all 85 lines leave the app.
- Against: ties workflows to the scope provider, a much larger design (which place, which level, what when nobody
  holds it). One user today.

**C. Leave it as code.**
- For: it works, it is tested (the rules have their own tests), and it is short.
- Against: the moves stay invisible to anyone who doesn't read TypeScript.

## Recommendation

**A, after go-live.** It is a small, general addition to workflows, and it turns the table of moves into something
the owner can read on a screen. B's org-chart mover is left to its own proposal when a second app needs it.

## What Changes (option A)

- A workflow action may name a column holding a person: only that person may take it. It may also bar the person a
  column names.
- Forecasting's `forecast_change` gets a declared workflow over `change_status`; `CHANGE_MOVES` goes. Its hook keeps
  the decider's org-chart check, the frozen fields and the decision stamp.

## Impact

- Platform: the workflow's action shape (shared types), the action check on the server, the workflow form in Admin.
- Forecasting: `featherbase.json` (a workflow), `src/server.ts`, a version step with the workflow as its operation.
- Existing changes keep their status; no data moves.
