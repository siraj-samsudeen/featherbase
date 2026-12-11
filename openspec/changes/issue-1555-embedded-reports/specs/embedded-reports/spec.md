# Embedded Reports

## ADDED Requirements

### Requirement: A report is sent only what the reader reaches
A report built elsewhere SHALL be opened for a reader with filters filled from the places that reader covers, and nothing wider. A place names where the reader works (a branch) and, sometimes, only a part of it (some product lines).

#### Scenario: Asha sees only her part of a branch

```gherkin
Given Asha covers the whole of branch "B1" and only product lines "1001" and "1002" of branch "B2"
When a report that takes one branch is opened for her on branch "B2"
Then the report is sent branch "B2" with product lines "1001" and "1002", and nothing about branch "B1"
```

#### Scenario: Asha sees the whole of a branch she covers whole

```gherkin
Given Asha covers the whole of branch "B1" and only product lines "1001" and "1002" of branch "B2"
When a report that takes one branch is opened for her on branch "B1"
Then the report is sent branch "B1" as a whole branch
```

### Requirement: A report that cannot show a reader's reach is refused
When a report's filters cannot express what a reader covers, the report SHALL be refused with the reason, never opened wider.

#### Scenario: A whole-branch report for someone with only part of one

```gherkin
Given Asha covers only product lines "1001" and "1002" of branch "B2"
When a report that shows whole branches is opened for her
Then it is refused because it covers whole branches only, and nothing is sent
```

#### Scenario: A branch outside her reach

```gherkin
Given Asha covers only product lines "1001" and "1002" of branch "B2"
When a report that takes one branch is opened for her on branch "B9"
Then it is refused because the branch is not hers, and nothing is sent
```

### Requirement: A long reach is sent short, never wider
Where product-line codes nest by their leading digits, a reader's reach SHALL be sent as the shortest leading digits they hold completely, so a reader of many whole lines opens a report as easily as a reader of one. Leading digits are sent only when the reader holds every code under them.

#### Scenario: Asha holds every line starting with "10"

```gherkin
Given the product lines are "1001", "1002" and "2001"
And Asha covers product lines "1001" and "1002" of branch "B2"
When a report that takes each branch's reach is opened for her
Then branch "B2" is sent as "10"
```

#### Scenario: One line under "10" is not hers

```gherkin
Given the product lines are "1001", "1002", "1003" and "2001"
And Asha covers product lines "1001" and "1002" of branch "B2"
When a report that takes each branch's reach is opened for her
Then branch "B2" is sent as "1001" and "1002"
```

### Requirement: A report opens through its engine, and a failure never shows a secret
A report SHALL be opened by its engine, the tool that built it, with the reader's filters and nothing else. When the engine refuses, does not answer in time or cannot be reached, the report SHALL not open, and whoever runs the system gets the engine's reason with every secret removed.

#### Scenario: Asha's report opens in a frame

```gherkin
Given a report built in an engine that answers
When the report is opened for Asha with branch "B2"
Then the engine is asked once, with branch "B2" and the account the report opens as
And the report comes back as a frame to show
```

#### Scenario: The engine refuses, and its answer names a secret

```gherkin
Given a report built in an engine that refuses and repeats the token it was sent
When the report is opened for Asha with branch "B2"
Then the report does not open
And the reason kept for whoever runs the system holds the engine's answer without the token
```

#### Scenario: The engine does not answer in time

```gherkin
Given a report built in an engine that never answers
When the report is opened for Asha with branch "B2"
Then after the time allowed the report does not open, and the reason says the engine gave no answer
```

### Requirement: A report reaches only whoever it was given to
A report SHALL reach a person only when it was given to them: to the person, to a role they hold, or to a group the app says they are in (a job or a team, say). Being given adds up, and no grant means no report.

#### Scenario: Given to Asha herself

```gherkin
Given the report "Sales by branch" is given to Asha
When Asha's reports are worked out
Then "Sales by branch" reaches her, because it was given to her
```

#### Scenario: Given to a group the app says Asha is in

```gherkin
Given the report "Sales by branch" is given to the team "Night shift"
And the app says Asha is in the team "Night shift"
When Asha's reports are worked out
Then "Sales by branch" reaches her, because of the team "Night shift"
```

#### Scenario: Given to a group Asha is not in

```gherkin
Given the report "Sales by branch" is given to the team "Night shift"
And the app says Asha is in no team
When Asha's reports are worked out
Then no report reaches her
```

### Requirement: A bundle gives every report in it
Reports SHALL be given together as a bundle: whoever is given the bundle is given each report in it, and is told which bundle.

#### Scenario: Asha's role is given a bundle

```gherkin
Given the bundle "Month end" holds the reports "Sales by branch" and "Stock cover"
And the bundle "Month end" is given to the role "Analyst", which Asha holds
When Asha's reports are worked out
Then "Sales by branch" and "Stock cover" reach her, because of the role "Analyst" through the bundle "Month end"
```

### Requirement: A grant that is not clear gives nothing
A grant that names more than one receiver, or both a report and a bundle, SHALL give nothing, so a wrong entry can never show a report to someone it was not meant for.

#### Scenario: A grant naming Asha and a role

```gherkin
Given a grant of "Sales by branch" that names both Asha and the role "Analyst"
When Asha's reports are worked out
Then no report reaches her
```

### Requirement: A group can be given every report
The app SHALL be able to say a group sees every report there is, now and later, without a grant for each.

#### Scenario: Asha is in a group that sees every report

```gherkin
Given the reports are "Sales by branch" and "Stock cover", and nothing was given to anyone
And the app says the team "Directors" sees every report, and Asha is in it
When Asha's reports are worked out
Then "Sales by branch" and "Stock cover" reach her, because the team "Directors" sees every report
```

### Requirement: What was given is read fresh, and a grant taken back gives nothing
Who a report was given to SHALL be read from the app's records each time it is asked, so a grant taken back, or a report taken out of a bundle, stops giving at once.

#### Scenario: A grant to Asha is taken back

```gherkin
Given the report "Sales by branch" was given to Asha, and "Stock cover" too
And the grant of "Stock cover" is marked as taken back
When Asha's reports are read
Then only "Sales by branch" reaches her
```

#### Scenario: A report is taken out of a bundle

```gherkin
Given the bundle "Month end" is given to Asha and holds "Sales by branch" and "Stock cover"
And "Stock cover" is marked as taken out of the bundle
When Asha's reports are read
Then only "Sales by branch" reaches her, through the bundle "Month end"
```
