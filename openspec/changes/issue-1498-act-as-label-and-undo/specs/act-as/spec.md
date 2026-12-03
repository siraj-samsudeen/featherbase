## MODIFIED Requirements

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
