# Tickets workspace

## ADDED Requirements

### Requirement: The queue opens on open work

The queue SHALL show the tickets still to be worked on and keep finished tickets out of the way until the user asks for them. A link to a finished ticket SHALL still open it, and a search SHALL find it.

#### Scenario: Finished tickets are out of the way

```gherkin
Given support has one open ticket and one finished ticket in the queue
When the user opens Tickets
Then the queue shows the open ticket and not the finished one
When the user asks for finished tickets
Then the queue shows the finished ticket and not the open one
```

#### Scenario: A link to a finished ticket opens it

```gherkin
Given support has one open ticket and one finished ticket in the queue
When the user follows a link to the finished ticket
Then the finished ticket is open on the page
```

### Requirement: The queue says who has each ticket and how long it has waited

Each ticket in the queue SHALL name the person who raised it and the person it is assigned to, and say how long ago it was raised. A ticket assigned to nobody SHALL say so.

#### Scenario: A ticket nobody has says so

```gherkin
Given Anjali raised a ticket three days ago that is assigned to nobody
When the user opens Tickets
Then the ticket's line names Anjali and says it is unassigned
And the line says it was raised three days ago
```

### Requirement: The queue narrows to one person's tickets

Support SHALL be able to narrow the queue to the tickets assigned to one person, or to the tickets assigned to nobody. The queue SHALL list the longest-waiting ticket first unless the user picks another order.

#### Scenario: The tickets nobody has, on their own

```gherkin
Given the queue holds a ticket assigned to Bala and a ticket assigned to nobody
When the user chooses the view of tickets assigned to nobody
Then the queue shows the unassigned ticket and not Bala's
```

#### Scenario: One person's tickets

```gherkin
Given the queue holds a ticket assigned to Bala and a ticket assigned to nobody
When the user narrows the queue to Bala
Then the queue shows Bala's ticket and not the unassigned one
```

#### Scenario: The longest-waiting ticket is first

```gherkin
Given the queue holds a ticket raised three days ago and a ticket raised today
When the user opens Tickets
Then the ticket raised three days ago is listed first
When the user asks for the newest first
Then the ticket raised today is listed first
```

### Requirement: The queue works from the keyboard

The user SHALL be able to move to the next and the previous ticket, go to the search and start a new ticket from the keyboard. A key typed into a field SHALL do none of these.

#### Scenario: Moving to the next ticket by keyboard

```gherkin
Given the queue holds two tickets and the first is open
When the user presses the key for the next ticket
Then the second ticket is open
When the user types that key into the search
Then the second ticket is still open
```

### Requirement: A ticket's updates read as one thread

A ticket SHALL show everything said and done on it as one list under the request, oldest first, each entry naming who wrote it, how long ago, and who can read it. A person SHALL see only the entries they are allowed to read.

#### Scenario: Support reads public updates and internal notes together

```gherkin
Given support posted a public update and then an internal note on Anjali's ticket
When the user opens the ticket as support
Then the public update and the internal note are listed together, the update first
And each says who can read it
When Anjali opens the ticket
Then Anjali sees the public update and not the internal note
```

### Requirement: Support writes an update in one place

Support SHALL write a public update or an internal note in the same box under the thread, choosing which before sending.

#### Scenario: An internal note from the same box

```gherkin
Given support has Anjali's ticket open
When the user writes a public update and sends it
Then the update joins the thread, marked as public
When the user switches to an internal note, writes it and sends it
Then the note joins the thread, marked as for support only
```

### Requirement: Support takes a ticket in one step

Support SHALL be able to assign a ticket to themselves in one step when it is not already theirs.

#### Scenario: Taking an unassigned ticket

```gherkin
Given support has Anjali's unassigned ticket open
When the user takes the ticket
Then the ticket is assigned to the user
And taking it is no longer offered
```
