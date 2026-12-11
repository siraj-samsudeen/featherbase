# tickets-priority-and-targets Specification

## Purpose
How a ticket says how urgent it is, whose move it is and whether it is late, so support can run a queue by it.

## Requirements

### Requirement: Support sets a ticket's priority

A ticket SHALL carry one of four priorities, starting at Normal. Only support SHALL change it; the requester sees it.

#### Scenario: Support raises the priority

```gherkin
Given Anjali raised a ticket and support has it open
When the user sets its priority to Urgent
Then the ticket shows Urgent
And its line in the queue is marked Urgent
When Anjali opens the ticket
Then Anjali sees Urgent and cannot change it
```

### Requirement: A ticket says who it is waiting on

Support SHALL be able to mark a ticket as waiting on its requester or on a third party, and clear it. The ticket SHALL say who it waits on and for how long, and support SHALL have a view of the tickets waiting on a requester.

#### Scenario: Waiting on the requester

```gherkin
Given Anjali raised a ticket and support has it open
When the user marks it as waiting on the requester
Then the ticket and its line in the queue say it is waiting on the requester
And the view of tickets waiting on a requester lists it
```

### Requirement: The requester replies in the ticket

The person who raised a ticket SHALL be able to reply in its thread. The reply SHALL be public like support's updates, and a ticket that was waiting on the requester SHALL stop waiting.

#### Scenario: A question and its answer

```gherkin
Given Anjali raised a ticket and support has it open
When the user asks a question in a public update and sets the ticket to wait on the requester
Then the ticket says it is waiting on the requester
When Anjali opens the ticket and replies
Then the reply joins the thread under the question
And the ticket no longer says it is waiting
```

### Requirement: A ticket shows its two targets

A ticket SHALL show a target for support's first reply and a target for its resolution, each as due, overdue or met. Support's first public update SHALL meet the first-reply target, and the resolution target SHALL follow the priority.

#### Scenario: The first reply meets its target

```gherkin
Given Anjali raised a ticket and support has it open
Then the ticket shows its first reply and its resolution as due
When the user posts a public update
Then the first reply shows as met
```

#### Scenario: A late ticket is marked overdue

```gherkin
Given Anjali raised a ticket whose targets have passed
When the user opens Tickets
Then the ticket's line is marked overdue
And the view of overdue tickets lists it
And the ticket shows its resolution as overdue
```

### Requirement: Waiting on the requester stops the clock

While a ticket waits on its requester its resolution target SHALL be paused, and the time waited SHALL be given back when the wait ends.

#### Scenario: A paused target is not overdue

```gherkin
Given Anjali raised a ticket whose targets have passed
When the user marks it as waiting on the requester
Then the ticket shows its resolution as paused
```
