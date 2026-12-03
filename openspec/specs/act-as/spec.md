# act-as Specification

## Purpose
A trusted tester works as another person to test what that person can do, without their password. Every change says who really made it.

## Requirements

### Requirement: A tester works as another person
A person given the Act as grant SHALL be able to choose another person and change things as that person does. A change succeeds exactly when the person could make it themselves, and is refused when they could not.

#### Scenario: The change is the person's

```gherkin
Given Priya may act as others, and Meena can change her own work
When Priya acts as Meena and changes one of Meena's rows
Then the row is changed, and it reads as changed by Meena
```

#### Scenario: What the person cannot do is refused

```gherkin
Given Priya may act as others, and Meena can change only her own work
When Priya acts as Meena and changes a row that is someone else's
Then it is refused, and the row is as it was
```

### Requirement: One way in for viewing and acting
A person who may act as others SHALL be offered acting, and a person who may only view SHALL be offered viewing, in the same place and the same way. While acting, every page says who is being acted as, that changes are saved as theirs, and who the tester really is.

#### Scenario: A person who may act is offered acting

```gherkin
Given Priya may act as others
When Priya opens the bar
Then she is offered to act as someone, not to view as them
```

#### Scenario: The bar says whose changes these are

```gherkin
Given Priya is acting as Meena
When Priya opens any page
Then the bar says she is acting as Meena, that what she changes is saved as Meena's, and that she is Priya
```

### Requirement: Every change says who really made it
A change made while acting SHALL be marked for good with the tester, wherever the system shows who created, changed, decided, asked, answered or explained a row: in the Admin and in every app, the same words from the one record the platform keeps. It reads "<person> · by <tester> (acting)". Later changes by others leave the mark in place.

#### Scenario: History names both people

```gherkin
Given Priya, acting as Meena, changed one of Meena's rows
When Meena later changes the same row herself
Then the row's history shows the first change as Meena's, by Priya acting as her, and the second as Meena's alone
```

#### Scenario: The mark cannot be left out

```gherkin
Given Priya is acting as Meena
When Priya sends a change that claims no one was acting
Then the change is still marked as made by Priya acting as Meena
```

#### Scenario: A decision names both people

```gherkin
Given a row whose "decided by" names a person
And Priya, acting as Meena, decided it
When anyone who may read the row asks who decided it
Then the platform answers Meena, by Priya acting as her
```

#### Scenario: The mark reads the same on every screen

```gherkin
Given Priya, acting as Meena, created a row
When the row's creator is shown
Then it reads "Meena Leader · by Priya Tester (acting)"
```

### Requirement: Viewing stays for looking
A person who may only view as others SHALL not be able to change anything while viewing, and is told that viewing is read-only.

#### Scenario: A viewer's change is refused

```gherkin
Given Ravi may view as others but not act as them
When Ravi views as Meena and tries to change one of Meena's rows
Then it is refused as read-only, and the row is as it was
```

### Requirement: What acting can never change
While acting, nobody SHALL be able to change a person's password, ways of signing in or access tokens, or anyone's roles, permissions or row rules. A System Manager can be acted as only by a System Manager, and a tester who is acting cannot start another session through the person they act as.

#### Scenario: Roles cannot be changed while acting

```gherkin
Given Priya, a System Manager who may act as others, is acting as Arun, another System Manager
When Priya gives Meena a role
Then it is refused, and Meena's roles are as they were
```

#### Scenario: A System Manager is not acted as by someone who is not one

```gherkin
Given Priya may act as others and is not a System Manager
When Priya chooses Arun, a System Manager, to act as
Then it is refused, and Priya stays herself
```

### Requirement: Acting ends when the grant goes
Acting SHALL end like viewing does, and also as soon as the tester's grant is taken away: the next thing they do is not done as the person.

#### Scenario: The grant is taken away mid-session

```gherkin
Given Priya is acting as Meena
When a System Manager takes Priya's grant away and Priya changes one of Meena's rows
Then the change is not made, and Priya is herself again
```

### Requirement: Every session is on record
Each time a tester starts, switches or stops acting as someone, the system SHALL record it under the tester's own name, naming the person.

#### Scenario: The log names both people

```gherkin
Given Priya may act as others
When Priya acts as Meena and then stops
Then the access log shows Priya started and ended acting as Meena
```

### Requirement: A session's changes can be seen and undone
The tester of a session, and a System Manager, SHALL be able to see every row the session changed and undo them together: a changed row gets its earlier values back, its grid rows included; a row the session made is retired, never deleted, and keeps its history; and a row it deleted comes back. The Table's own rules for retiring run, told it is an undo, and a refusal is the reason the row is left. A row someone has changed since is left as it is, and the tester is told which and why. The tester is told how many rows were retired and how many put back. Before undoing, the tester is told what cannot be taken back: notices already sent, and anything that left the system.

#### Scenario: Undo puts the row back

```gherkin
Given Priya, acting as Meena, changed one of Meena's rows
When Priya undoes the session
Then the row is as it was before, and its history says Priya undid the change
```

#### Scenario: A row changed since is left alone

```gherkin
Given Priya, acting as Meena, changed one of Meena's rows, and Meena has changed it again herself
When Priya undoes the session
Then the row keeps Meena's own change, and Priya is told it was left as it is
```

#### Scenario: Someone else cannot undo it

```gherkin
Given Priya, acting as Meena, changed one of Meena's rows
When Ravi, who is neither the tester nor a System Manager, tries to undo the session
Then it is refused, and the row is as the session left it
```

#### Scenario: A row the session made is retired with its grid

```gherkin
Given Priya, acting as Meena, made a row with two lines in its grid
When Priya undoes the session
Then the row is retired with its lines, its history is kept, and Priya is told 1 row was retired
```

#### Scenario: A changed row gets its grid back

```gherkin
Given Priya, acting as Meena, changed one of Meena's rows and replaced the lines in its grid
When Priya undoes the session
Then the row and its lines are as they were before
```

#### Scenario: The Table's own rule can refuse

```gherkin
Given Priya, acting as Meena, made a row of a Table whose rules refuse to retire it
When Priya undoes the session
Then the row is left, and Priya is told the Table's reason
```

### Requirement: Notices say who really did it
A notice sent because of a change made while acting SHALL say it was done by the tester, acting as the person.

#### Scenario: A mention made while acting

```gherkin
Given Priya is acting as Meena
When Priya mentions Arun in a comment on one of Meena's rows
Then Arun's notice says Priya, acting as Meena, mentioned him
```
