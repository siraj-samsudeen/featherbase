# Request Log

## ADDED Requirements

### Requirement: Every server call leaves a record
Each call a person causes, whether by opening a page, following a link or pressing a button, SHALL leave one record saying who made it, when, what it was about and how it ended.

#### Scenario: An app's read names who asked

```gherkin
Given an app with a read called "yes"
And a made-up Team Leader who may use the app
When the Team Leader's page asks the app for "yes"
Then the Request Log has a record naming the Team Leader, the read "barproof.yes" and the result "ok"
```

### Requirement: A refused save is recorded with what the person was told
A save the server refuses SHALL be recorded with the person, the Table, the row and the message they saw, although nothing the save changed is kept.

#### Scenario: A refused save says who, which row and why

```gherkin
Given an app that refuses a note saying "over the cap"
And a made-up Team Leader who may use the app
When the Team Leader saves note "n-1468" saying "over the cap"
Then the save is refused saying "This note is over the cap"
And the note is not saved
And the Request Log has a record naming the Team Leader, the note's Table, row "n-1468", the result "refused" and that message
```

### Requirement: The calls one click causes are found together
The page SHALL give each click or page opening an id, and every record of a call it caused SHALL carry that id and the page it came from.

#### Scenario: A read and a refused save from one click carry its id

```gherkin
Given an app that refuses a note saying "over the cap"
And a made-up Team Leader who may use the app
When one click on the page "/barproof/notes" asks the app for "yes" and saves note "n-1468" saying "over the cap"
Then both records carry that click's id and the page "/barproof/notes"
And each record has an id of its own, which the server also answered the call with
```

### Requirement: Each call says what the person did to cause it
Each record of a call SHALL say what the person did (a click, a key press, typing, resting on a link, opening the page, going back) and name the button, link, tab or field they did it on. A call the page made by itself, such as a count it refreshes, SHALL be marked as nobody's doing. What a person typed SHALL never be recorded; the field is named by its label.

#### Scenario: A preview fetched by resting on a link says so

```gherkin
Given an app that refuses a note saying "over the cap"
And a made-up Team Leader who may use the app
When the Team Leader rests on the link "North store" and the page fetches the list of notes for its preview
Then the record of that read says it was started by a hover on "link: North store"
```

#### Scenario: A count the page refreshes by itself is nobody's doing

```gherkin
Given an app that refuses a note saying "over the cap"
And a made-up Team Leader who may use the app
When the Team Leader's page asks for the list of notes by itself
Then the record of that read says it was started in the background, with no control named
```

### Requirement: A click that causes no call is recorded too
A click on a button, a link or a tab SHALL be recorded as the page reports it, whether or not it caused a call, so a Cancel or a change of tab is found beside the calls around it. Such a record SHALL be marked as a click the page reported, and SHALL name the signed-in person whatever the page says.

#### Scenario: A Cancel is found beside the refused save before it

```gherkin
Given a made-up Team Leader whose save of note "n-1468" was refused
When the Team Leader's page reports a click on the button "Cancel"
Then the Request Log has a click record naming the Team Leader and "button: Cancel"
And a System Manager searching for the Team Leader's calls finds the refused save and then the Cancel
```

### Requirement: Viewing as someone keeps the tester's name
While a tester views as another person, each record SHALL name the tester and say whom they were viewing as.

#### Scenario: A read made while viewing as a Team Leader

```gherkin
Given a tester viewing as a made-up Team Leader
When the tester opens the list of notes
Then the Request Log has a record naming the tester, viewing as the Team Leader
```

### Requirement: Agents and jobs are recorded too
A call made with an access token SHALL be recorded with the token's label and its person, and a job's run SHALL be recorded with the job's name and how it ended.

#### Scenario: An agent's refused change names its token

```gherkin
Given an app that refuses a note saying "over the cap"
And an agent connected with the Team Leader's access token "Planning agent"
When the agent adds a note saying "over the cap"
Then the Request Log has a record naming the Team Leader, the token "Planning agent", the result "refused" and the message "This note is over the cap"
And that record says it started from the agent's own call
```

#### Scenario: A job that fails says why

```gherkin
Given a job that fails saying "The warehouse did not answer"
When the job runs
Then the Request Log has a record of the job with the result "error" and that message
```

### Requirement: An administrator finds records by person, Table, row and time
A System Manager SHALL be able to search the records by person, Table, row and time. Nobody else SHALL read them, and nobody SHALL add, change or remove one.

#### Scenario: An administrator finds the refused save and the read

```gherkin
Given a made-up Team Leader whose read was answered and whose save of note "n-1468" was refused
When a System Manager searches the Request Log for the Team Leader's calls of the last hour
Then both calls are listed
And searching for row "n-1468" of the note's Table lists the refused save alone
```

#### Scenario: The Team Leader cannot read or change the records

```gherkin
Given a made-up Team Leader whose save of note "n-1468" was refused
When the Team Leader asks for the Request Log
Then they are refused
And a System Manager who tries to change a record is refused too
```

### Requirement: Nothing secret is recorded
A record SHALL never hold what was sent with a call: no password, no token, no form values, nothing typed into a field and nothing after the "?" of an address.

#### Scenario: A failed sign-in records neither the name nor the password

```gherkin
Given someone signs in as "meena.rao" with the password "not-her-password" and is refused
When a System Manager reads that record
Then it says a sign-in was refused with the message they saw
And it holds neither "meena.rao" nor "not-her-password"
```

#### Scenario: What follows the "?" of an address is left out

```gherkin
When the Team Leader opens a list with "?secret=hunter2" on its address
Then the record holds the address up to the "?" and nothing after it
```

### Requirement: Records are kept for a set time
Reads and job runs that succeeded SHALL be kept for 30 days. Every other record, such as a save, a sign-in, a refusal or an error, SHALL be kept for 400 days.

#### Scenario: An old read goes and an old refusal stays

```gherkin
Given a read that succeeded and a refused save, both 31 days old
And a refused save 401 days old
When the daily clean-up runs
Then the read and the 401-day-old refusal are gone
And the 31-day-old refusal is still there
```
