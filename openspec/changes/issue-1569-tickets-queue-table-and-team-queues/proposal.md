## Why

The queue was a narrow list beside one open ticket. That suits a person working their own tickets, but a lead who has to scan, sort and re-deal thirty tickets needs each ticket on one row, a way to change several at once, and a picture of who holds what (#1569, the second slice of the redesign's second phase; the owner agreed the layout default on 11-Dec-2026).

## What Changes

- **A Split | Table switch** on every view. Assigned To Me opens in Split, every other view in Table. A person's choice for a view is remembered on their device.
- **The table**: ID, subject, type, status, priority, requester, assignee, raised, updated and due. A heading sorts by its column. A subject opens the ticket full width, with a way back.
- **Bulk changes** for support: tick rows, then assign them to a person or to nobody, or set their priority. Each ticket is changed through its own edit, so every rule still holds; the page says how many changed and names any that did not.
- **Team Queues** for support: one row per person holding open tickets and one for Unassigned, with Open, New, In Progress, Waiting, Overdue, Oldest Open and Quiet For. A row's Open count opens that person's tickets.

## Capabilities

### New Capabilities

- `tickets-queue-table`: the table layout, bulk changes and Team Queues.

### Modified Capabilities

## Impact

- Tickets 0.2.28 (not yet released), page only: no column, action, setting or grant changes.
- Not here: changing status in bulk (each type's moves carry their own rules and required fields), saved views, the three-zone ticket page.
