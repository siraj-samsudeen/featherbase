## Why

Support works from the queue, and the queue did not say what they need to decide what to do next: who has a ticket, how long it has waited, or which tickets nobody has. Finished tickets sat among the open ones. On a ticket, what was said and done was split between a "Public Progress" card and an Activity tab with three lists, and writing an update meant choosing a different form for each kind (#1535, the first phase of the redesign the owner agreed on 11-Dec-2026).

## What Changes

- **The queue opens on open work.** Finished tickets are one choice away; a link to a finished ticket still opens it, and a search finds it.
- **Each ticket in the queue names who raised it, who has it and how long ago it was raised.** A ticket nobody has stands out.
- **The queue narrows to one person's tickets, or to those nobody has**, and sorts oldest first unless the user picks another order. Support has a view of the tickets nobody has.
- **The queue works from the keyboard**: next and previous ticket, search, new ticket.
- **A ticket's updates read as one thread** under the request, oldest first, each marked with who can read it. The Activity tab goes.
- **Support writes in one box** and chooses whether the update is public or an internal note.
- **Support takes a ticket in one step.**
- The ticket shows when it was raised and last updated as elapsed time.

## Capabilities

### New Capabilities

### Modified Capabilities

- `tickets-workspace`: what the queue shows and how it narrows; how a ticket's updates are read and written.

## Impact

- Tickets only (`example-apps/tickets`), version 0.2.27. The queue read also returns when each ticket was raised. No table changes.
- Not in this change: the status control (shipped in #1492) and the header's action row (kept as #1252 built it). The second phase (the three-zone ticket page, the table queue, team queues, priority and targets) follows in its own changes.
