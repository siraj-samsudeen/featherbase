# tickets-queue-table Specification

## Purpose
How the queue shows many tickets at once, so a lead can scan, sort and re-deal them, and see who holds what.

## Requirements

### Requirement: A view shows as a split list or as a table

Every view SHALL offer two layouts, Split and Table. Assigned To Me SHALL open in Split and every other view in Table, until the person picks otherwise for that view; the pick SHALL be remembered on their device.

#### Scenario: Each view opens in its own layout

```gherkin
Given Anjali raised a ticket and it is assigned to the support user
When the user opens Tickets
Then All Tickets shows as a table
When the user opens Assigned To Me
Then it shows the list beside the open ticket
When the user switches Assigned To Me to Table and opens Tickets again there
Then Assigned To Me shows as a table
```

### Requirement: The table lists one ticket per row and sorts by a column

The table SHALL show each ticket's ID, subject, type, status, priority, requester, assignee, when it was raised and updated, and its due time. A column heading SHALL sort the table by that column and a second click SHALL reverse it. A subject SHALL open its ticket, with a way back to the table.

#### Scenario: Sorting by priority

```gherkin
Given three tickets with priorities Low, Urgent and Normal
When the user opens Tickets and sorts the table by Priority
Then the rows run Urgent, Normal, Low
When the user sorts by Priority again
Then the rows run Low, Normal, Urgent
```

#### Scenario: Opening a ticket from the table

```gherkin
Given Anjali raised a ticket and support has the table open
When the user opens the ticket's subject
Then the ticket shows in place of the table
When the user goes back
Then the table shows again
```

### Requirement: Support changes several tickets in one step

Support SHALL be able to tick rows and assign them to a person or to nobody, or set their priority, in one step. The page SHALL say how many tickets changed. People who are not support SHALL NOT be offered it.

#### Scenario: Assigning two tickets at once

```gherkin
Given two unassigned tickets and support has the table open
When the user ticks both and assigns them to Support
Then the page says 2 tickets changed
And both rows show Support as the assignee
```

#### Scenario: A requester has nothing to tick

```gherkin
Given Anjali raised a ticket
When Anjali opens Tickets
Then her ticket shows in a table with no tick boxes
```

### Requirement: Team Queues shows who holds the open work

Support SHALL have a Team Queues view with one row per person holding open tickets and one for unassigned tickets, counting each one's open, new, in-progress, waiting and overdue tickets, the age of the oldest and the longest any has gone untouched. A row SHALL open that holder's tickets.

#### Scenario: Who holds what

```gherkin
Given two tickets assigned to Support, one of them waiting on the requester, and one unassigned ticket
When the user opens Team Queues
Then Support's row counts 2 open, 1 new and 1 waiting
And the Unassigned row counts 1 open
When the user opens Support's tickets from the row
Then the table lists the two tickets assigned to Support
```
