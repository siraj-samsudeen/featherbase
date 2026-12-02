# Moving a ticket

## Purpose
A ticket moves from new to resolved, and back when needed, by the people it belongs to: the person who raised it, the person it is assigned to, and support. Each move is kept in the ticket's history so they all see who moved it, when and why.

## Requirements

### Requirement: The raiser and the assignee move a plain ticket

On a plain ticket, a built-in kind other than an access request or a type without actions of its own, the person who raised it and the person it is assigned to SHALL be able to start it, resolve it and reopen it, as support can. Resolving and reopening SHALL each need a reason. Anyone who is neither of them nor support SHALL be refused by the server (#1492).

#### Scenario: The raiser resolves their own request

- **WHEN** the user raised a general request and resolves it because "Printer works again"
- **THEN** the ticket is resolved, and the user may reopen it with a reason

#### Scenario: Someone else is refused

- **WHEN** a colleague who did not raise the ticket, is not assigned it and is not support tries to resolve it
- **THEN** the server refuses, and the ticket stays as it was

### Requirement: Approval steps and type actions still decide

An access request SHALL still be resolved only through its verification, approval and fulfillment, and a ticket whose type has actions SHALL still move only through them, whoever asks (#1492).

#### Scenario: The raiser cannot resolve an access request

- **WHEN** the user raised an access request and tries to resolve it
- **THEN** the server refuses, saying access is completed through fulfillment

### Requirement: The assignee hands a ticket on

The person a ticket is assigned to SHALL be able to hand it to another person Tickets assigns work to. The new assignee SHALL be emailed, as when support assigns, and the old assignee SHALL no longer act or read as the assignee (#1492).

#### Scenario: Handing on

- **WHEN** the user, assigned a ticket, hands it to Bala
- **THEN** Bala is the assignee and is emailed, and the user can no longer resolve the ticket

### Requirement: Every move is in the ticket's history

Each start, resolution, reopening and hand-over SHALL be recorded with who made it, when, the state it moved from and to, and the reason; a hand-over SHALL record from whom and to whom. The ticket's raiser, its current assignee and support SHALL be able to read these in the ticket's history (#1492).

#### Scenario: The raiser reads who resolved their ticket

- **WHEN** the assignee resolves the user's private request because "Toner replaced"
- **THEN** the user reads, in the ticket's history, that the assignee moved it from In progress to Resolved because "Toner replaced"

### Requirement: A ticket not needed is cancelled, not resolved

The raiser, the assignee and support SHALL be able to cancel an open built-in ticket, other than an access request, with a reason. A cancelled ticket SHALL count as closed, SHALL be in the ticket's history like any other move, and SHALL be reopenable (#1492).

#### Scenario: Raised by accident

- **WHEN** the user cancels the general request they raised because "Raised by accident"
- **THEN** the ticket is Cancelled, leaves the open queue, and the assignee reads why in its history
