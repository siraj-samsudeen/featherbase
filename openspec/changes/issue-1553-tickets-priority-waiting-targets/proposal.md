## Why

A queue is run by three questions the ticket could not answer: how urgent is this, whose move is it, and is it late. Tickets had no priority, no way to say "we are waiting for the requester", and no target times; and a requester could not answer a question in the ticket, so the conversation left for email or chat (#1553, the first slice of the redesign's second phase; the owner agreed its decisions on 11-Dec-2026).

## What Changes

- **Priority**: Urgent, High, Normal or Low, set by support only. A ticket starts Normal.
- **Waiting on**: support marks a ticket as waiting on its requester or on a third party. A ticket that moves stops waiting.
- **Four status groups** for every ticket type (New, In Progress, Waiting, Done), so one queue can hold types with different states. A type's first state is New and its done states are Done; a type lists the states that mean waiting.
- **The requester replies in the ticket.** The reply joins the public thread, ends a wait on the requester, and is emailed to the assignee. Support's public update is emailed to the requester.
- **Two targets**, counted in the working week: a first reply (4 working hours), and a resolution by priority (1, 2, 5 or 10 working days). The time a ticket waits on its requester is given back. The numbers and the working week are a setting.
- Support has views of what waits on a requester and of what is overdue.

## Capabilities

### New Capabilities

- `tickets-priority-and-targets`: priority, waiting on someone, the requester's reply, and the two targets.

### Modified Capabilities

## Impact

- Tickets 0.2.28. Eight columns on Ticket and one on Ticket type; a `reply` action; a `targets` setting; two emails. No grant changes.
- The platform's Service Level Agreement rows are not used: they stamp a deadline once, when a row is created, and can neither follow a later priority nor stop while a ticket waits. Tickets counts its own.
- Not here: replying by email (needs an inbound mailbox), the table queue and bulk changes, Team Queues, the three-zone ticket page.
