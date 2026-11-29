# Access Check

## ADDED Requirements

### Requirement: One person's access to one table is checked step by step
A System Manager SHALL be able to choose a person and a table and see, in the order the system applies them, each thing that decides which of the table's rows the person reads, from signing in and the grant that reaches the table to the rows shared with them, with the rows left after each. The check SHALL show no row, and SHALL open only for a System Manager.

#### Scenario: The steps and the rows left after each

```gherkin
Given a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving each person their own rows and the rows naming them as "Host"
And "Ravi", who holds "Store Staff", wrote 2 of the visits and is the "Host" of 1 more
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then the steps are signing in, reaching the table, the row rule, Data Scope, the app's policy and shares, in that order
And 5 rows are left after reaching the table, and 3 after the row rule
And the check shows no visit
```

#### Scenario: A check has an address of its own

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff"
When a System Manager chooses "Ravi" and "Vendor Visits" on the check
Then the address names "Ravi" and "Vendor Visits"
And opening that address again shows the same check
```

#### Scenario: Someone who is not a System Manager is sent away

```gherkin
Given a user who opens the Admin but is not a System Manager
When the user opens the check
Then the user is sent to the Admin's home
And the server refuses them a check
```

### Requirement: Each step says what was found and where it comes from
A step SHALL say in words what it found for this person, and where that comes from: the role and how the person came by it, who set the rule, who set the limit. A step that does not concern this person and table SHALL say so, and SHALL stay on the page.

#### Scenario: A role, and who gave it

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff"
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then reaching the table says "Ravi" reads through "Store Staff", and who gave them that role
And the row rule says who set it
And every role and table named is a link
```

#### Scenario: A step that does not apply says so

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff", with no Data Scope and no row shared with them
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then Data Scope, the app's policy and shares each say they do not apply
And each still shows the rows left
```

#### Scenario: Whoever gave a role or set a rule is a link

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff"
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then whoever gave "Ravi" the role is a link to their record
And whoever set the rule is a link to their record
```

#### Scenario: A grant for their own rows is not read as every row

```gherkin
Given a table "Vendor Visits" with 5 visits whose rule gives every row, which the role "Store Staff" may read for the rows they created only
And "Ravi", who holds "Store Staff", wrote 2 of the visits
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then 2 rows are left after reaching the table
And the row rule says it narrows no further than the rows the grant leaves, not that every row is read
```

### Requirement: A person is told from another of the same name
Wherever the check and a table's access page name a person who shares their name with someone else, they SHALL say what tells that person from the other, in the words the person picker offers people by. The person picker SHALL show such a person, once chosen, as it offered them.

#### Scenario: Two people of one name

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And two people named "Kumar" who hold "Store Staff"
When a System Manager checks what one "Kumar" reads of "Vendor Visits"
Then the person chosen and the outcome each say which "Kumar" it is
And the access page of "Vendor Visits" tells the two apart
```

### Requirement: A step that stops the person is marked
When a step leaves the person nothing to read (no grant reaches the table, the table is closed or kept to System Managers, the person cannot sign in), the check SHALL mark that step as the one that stops them, and SHALL NOT count the steps after it.

#### Scenario: No grant stops them at the table

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Kumar", who holds no role
When a System Manager checks what "Kumar" reads of "Vendor Visits"
Then reaching the table is marked as the step that stops "Kumar"
And the row rule, Data Scope and the app's policy are not counted
```

#### Scenario: A closed table stops them at the rule

```gherkin
Given a table "Vendor Visits" with no row rule that the role "Store Staff" may read
And "Ravi", who holds "Store Staff"
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then the row rule is marked as the step that stops "Ravi", saying the table is closed
And Data Scope and the app's policy are not counted
```

### Requirement: The outcome is said in one sentence
The check SHALL end with one sentence: how many of the table's rows the person reads, and whether they can change them. Rows shared with the person that they would not otherwise read SHALL be said apart, as rows that open by their link.

#### Scenario: How many rows, and whether they can change them

```gherkin
Given a table "Vendor Visits" with 5 visits that the role "Store Staff" may read but not change, giving each person their own rows
And "Ravi", who holds "Store Staff", wrote 2 of the visits
And 1 visit "Ravi" did not write is shared with them
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then the outcome says "Ravi" reads 2 of 5 rows and cannot change them
And it says 1 row shared with them opens by its link
```

### Requirement: The check says what the person's own list gives
The number of rows the check says a person reads SHALL be the number their own list of the table gives them, for every kind of row rule, with a Data Scope and with an app's access policy.

#### Scenario Outline: The check agrees with the person's list

```gherkin
Given a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, read by <rule>
And "Ravi", who holds "Store Staff", wrote 2 of the visits, is the "Host" of 1 more, and may read the vendor of 2
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then the check says "Ravi" reads <rows> rows
And "Ravi"'s own list of "Vendor Visits" holds <rows> rows

Examples:
  | rule                                  | rows |
  | every row                             | 5    |
  | their own rows                        | 2    |
  | their own rows and those naming them  | 3    |
  | the rows of a vendor they can read    | 2    |
  | every row for the role "Store Staff"  | 5    |
  | System Managers only                  | 0    |
  | no rule yet                           | 0    |
```

#### Scenario: Within a person's places

```gherkin
Given an app brings the table "answer", read within each person's places on the org chart
And "Ravi" reads "answer" and has the places "North" and "South kids"
When a System Manager checks what "Ravi" reads of "answer"
Then the check says "Ravi" reads the rows within those places
And "Ravi"'s own list of "answer" holds as many rows
```

#### Scenario: With a Data Scope and an app's policy

```gherkin
Given a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff", has a Data Scope on one vendor
And the table's access policy leaves each person the visits marked "Shared" and their own
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then the rows left shrink at Data Scope and again at the app's policy
And "Ravi"'s own list of "Vendor Visits" holds as many rows as the check says
```

### Requirement: A slow count is not waited for
All the counts of one check SHALL share one short length of time, about two seconds, however many they are, and so SHALL all the counts of what a rule gives on a table's access page. A count not had within it SHALL be shown as not counted, and the rest SHALL still be shown.

#### Scenario: Slow counts share one short time

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, where every count runs for as long as it is given
And "Ravi", who holds "Store Staff"
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then the check answers in about the time one count is given, though it asks for six
And each step's rows are said to be not counted
```

#### Scenario: A count that takes too long

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, whose rows take too long to count
And "Ravi", who holds "Store Staff"
When a System Manager checks what "Ravi" reads of "Vendor Visits"
Then each step is shown, with its rows said to be not counted
And the outcome says the rows were not counted in time
```

### Requirement: The check leads to viewing as the person
The check SHALL offer to view as the person (to see the system as they see it) when the viewer may view as that person, and SHALL NOT offer it otherwise.

#### Scenario: Offered to someone who may view as the person

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff"
When a System Manager who may view as "Ravi" checks what "Ravi" reads of "Vendor Visits"
Then the check offers to view as "Ravi"
And a System Manager who may not view as "Ravi" is not offered it
```

### Requirement: A rule is tried before it is saved
A table's access page SHALL show, for a few of the people who reach the table, how many rows each would read with the rule as chosen on the page, before it is saved, and SHALL lead from each person to their check.

#### Scenario: The rule as chosen is counted before it is saved

```gherkin
Given a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff", wrote 2 of the visits
When a System Manager opens the access page of "Vendor Visits"
Then the page says "Ravi" reads 5 rows
And once the System Manager chooses each person's own rows, the page says "Ravi" reads 2 rows
And the table still gives every row
And "Ravi" leads to the check of "Ravi" on "Vendor Visits"
```

#### Scenario: What a rule gives is counted again after a save

```gherkin
Given a table "Vendor Visits" with 5 visits that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff"
When a System Manager takes reading from "Store Staff" on the access page of "Vendor Visits" and saves
Then the page says no one but System Managers reaches the table
And once the System Manager gives "Store Staff" reading again and saves, the page says "Ravi" reads 5 rows
```

#### Scenario: A policy that keeps System Managers out is not said to give them every row

```gherkin
Given a table "Member Notes" that an app's access policy keeps to the role "Notes Member", which "Ravi" holds and may read
When a System Manager opens the access page of "Member Notes"
Then what the rule gives lists "Ravi"
And it says System Managers are let in only when they hold "Notes Member", not that they read every row
```

### Requirement: The screens about a table and a person lead to the check
A table's access page SHALL lead to the check with that table chosen. A person's page of what they can see SHALL lead a System Manager from each table it lists to the check of that person on that table.

#### Scenario: From a table's access page

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
When a System Manager asks, on the access page of "Vendor Visits", to check a person
Then the check opens with "Vendor Visits" chosen and no person yet
```

#### Scenario: From a person's page

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving every row
And "Ravi", who holds "Store Staff"
When a System Manager opens the page of what "Ravi" can see, by area
Then "Vendor Visits" leads to the check of "Ravi" on "Vendor Visits"
```
