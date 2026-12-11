## Why

Since priority, waiting and the two targets arrived (#1553), the ticket's header carries ten facts in a wrapping row above the actions, and the conversation starts half a screen down. A person opening a ticket wants two things at once: what is being said, and what the ticket is. Good ticketing systems give each its own column (#1575, the third slice of the redesign's second phase).

## What Changes

- **A Properties panel** at the right of the conversation holds what the ticket is: status, who raised it, who has it, when, its priority, who it waits on and its two targets. Support changes priority, assignee and waiting there. The header keeps the number, type, title, status and actions.
- **A Next Step card** opens the panel: the one thing the ticket needs now (an owner, a first reply, the requester's answer, its resolution) and when it is due. For support, an unassigned ticket offers "Assign to me" there.

## Capabilities

### New Capabilities

- `tickets-ticket-page`: the ticket's Properties panel and its Next Step.

### Modified Capabilities

## Impact

- Tickets 0.2.28 (not yet released), page only.
- Not here: "then set status" in the composer (each type's moves carry their own rules and required fields), saved views, replying by email.
