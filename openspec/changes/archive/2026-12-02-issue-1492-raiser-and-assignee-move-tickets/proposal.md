## Why

Only Tickets support can move a ticket today. The person who raised it cannot even mark it resolved, and the person it is assigned to cannot work it unless they are support (#1492). Agreed with Mohammad on 02-Dec-2026: the raiser and the assignee move a plain ticket as support does, the assignee may hand it on, and every move is kept in the ticket's history.

## What Changes

- On a plain ticket (a built-in kind other than an access request, or a type without actions) the raiser and the assignee may start it, resolve it with a reason and reopen it with a reason. The ticket page offers them these.
- The assignee may hand the ticket to another person Tickets assigns work to. The new assignee is emailed; the old one loses the assignee's rights.
- Each start, resolution, reopening and hand-over is in the ticket's history, which the raiser and the assignee now read as support does.
- Access requests keep their approval steps; types with actions still move only through them; anyone else is refused by the server.
- The raiser, the assignee and support may cancel a ticket raised by accident or no longer needed, with a reason; it closes as Cancelled, not Resolved, and can be reopened.
- Not in this change: the managers above the raiser and the assignee, and attachments (#1493).

## Capabilities

### New Capabilities

- `tickets-moving-a-ticket`: who may move a plain ticket, hand it on, and read what happened.

### Modified Capabilities
