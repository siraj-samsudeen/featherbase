# Tickets workspace

## Purpose
How Tickets sits inside Featherbase. A person moves around Tickets the way they move around every other app, and the top of the page goes to the work: the queue and the ticket being handled.

## Requirements

### Requirement: Tickets uses Featherbase's shared navigation

Tickets SHALL show its views and ticket types in Featherbase's shared app navigation, under the shared top bar, and SHALL draw no navigation, sign-in or account controls of its own.

#### Scenario: Moving between views in the shared navigation

```gherkin
Given the user is support staff with tickets assigned to them
When the user opens Tickets
Then Tickets' views are listed in the shared app navigation
And Tickets shows no navigation or account controls of its own
When the user chooses the view of tickets assigned to them
Then the queue shows only the tickets assigned to the user
```

#### Scenario: Narrowing the queue to one ticket type

```gherkin
Given the queue holds an access request and a data quality issue
When the user chooses the access request type in the shared app navigation
Then the queue shows the access request and not the data quality issue
```

### Requirement: The work comes first

When Tickets opens, the queue and the selected ticket SHALL be the first things on the page, with the ticket's state, the person it is assigned to and the actions the user can take now. No introductory text SHALL sit above them.

#### Scenario: The ticket and its actions are at the top

```gherkin
Given the user is support staff and a new access ticket waits in the queue
When the user opens Tickets and selects that ticket
Then the ticket's title, state and assignee are shown at the top of the page
And the actions the user can take on it now are offered beside them
```

### Requirement: Connection status stays out of the way

Tickets SHALL show whether its outside connections are set up as one short status beside its queue's toolbar rather than as a banner over the work; the shared sidebar holds only rows (#1385). The status SHALL lead someone who can change Tickets' settings to them, and never lead anyone else to a page they can't open.

#### Scenario: Unconfigured connections show as a short status

```gherkin
Given none of Tickets' outside connections is set up
When the user opens Tickets
Then a short status beside the queue's toolbar says the connections are not set up
And no connections banner is shown above the queue
```

#### Scenario: Only someone who can change the settings is led to them

```gherkin
Given none of Tickets' outside connections is set up
When a System Manager opens Tickets
Then the status leads to Tickets' settings
When the user opens Tickets
Then the status leads nowhere
```

### Requirement: Feedback on a report
Tickets SHALL keep "Feedback on a report", raised from a report by the person themselves. Its details SHALL be only its known fields, its quick pick one of the five a report offers, and its link back to the view a path on this instance. They SHALL be private to the raiser and support, and the ticket SHALL start New with nobody assigned.

#### Scenario: A link that leaves the instance is refused

- **WHEN** a report raises feedback whose link back is "https://elsewhere.example"
- **THEN** Tickets refuses it and no ticket is created

### Requirement: Feedback on a report shows where it came from
The ticket page SHALL show feedback on a report under "From the report", the report a link back to the view. A person SHALL be able to read their own open feedback on one report.

#### Scenario: The raiser reads their open feedback on a report

- **GIVEN** a reader raised two pieces of feedback on Sales versus target and one on Stock on hand
- **WHEN** they ask for their open feedback on Sales versus target
- **THEN** they get the two, newest first, and nobody else's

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
