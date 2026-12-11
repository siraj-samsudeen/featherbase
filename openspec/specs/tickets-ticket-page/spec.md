# tickets-ticket-page Specification

## Purpose
How an open ticket is laid out, so the conversation and what the ticket is can be read side by side.

## Requirements

### Requirement: A ticket's properties sit beside its conversation

An open ticket SHALL show a Properties panel with its status, who raised it, who it is assigned to, when it was raised and updated, its priority, and its targets. Support SHALL change the priority, the assignee and who the ticket waits on there; a requester SHALL read the panel and change nothing in it.

#### Scenario: The panel for support and for the requester

```gherkin
Given Anjali raised a ticket and support has it open
Then the Properties panel lists its status, people, times, priority and targets
And the user can change its priority there
When Anjali opens the ticket
Then Anjali reads the same panel and can change nothing in it
```

### Requirement: The panel opens with the ticket's next step

The panel SHALL open with the one thing the ticket needs now: an owner, a first reply, the requester's answer or its resolution, with when it is due. For support, an unassigned ticket SHALL offer to take it there.

#### Scenario: From needing an owner to waiting on the requester

```gherkin
Given Anjali raised a ticket and support has it open
Then the next step says the ticket needs an owner
When the user takes the ticket from the next step
Then the ticket is assigned to the user
And the next step is to send the first reply
When the user asks a question in a public update and sets the ticket to wait on the requester
Then the next step says the ticket is waiting on the requester
When Anjali opens the ticket
Then Anjali's next step says her reply is needed
```
