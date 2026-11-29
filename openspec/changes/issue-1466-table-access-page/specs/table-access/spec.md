# Table Access

## ADDED Requirements

### Requirement: A table's access is on one page
A System Manager SHALL be able to see, on one page, who reaches a table and which of its rows they read. A table with no row rule (what says which of its rows a person granted the table may read) SHALL say that only System Managers read its rows.

#### Scenario: A new table says it is closed

```gherkin
Given a table "Vendor Visits" with no row rule
When a System Manager opens the access page of "Vendor Visits"
Then the page says only System Managers read its rows
And no row rule is chosen
```

#### Scenario: Someone who is not a System Manager is told why

```gherkin
Given a table "Vendor Visits" with no row rule
And the user may read "Vendor Visits" but is not a System Manager
When the user opens the access page of "Vendor Visits"
Then the page says a System Manager is needed
And it shows no grants and no row rule
```

### Requirement: Every table's access page opens for a System Manager
The page reads a table's definition and settings, never its rows. It SHALL open for a System Manager on every table, including one whose access policy keeps that System Manager from its rows, and SHALL then say who the policy lets in.

#### Scenario: A table whose access policy keeps the System Manager out

```gherkin
Given a table "Member Notes" whose access policy admits only the role "Notes Member"
And the System Manager does not hold "Notes Member"
When the System Manager opens the access page of "Member Notes"
Then the page shows its grants and its row rule
And it says a grant reaches only those who also hold "Notes Member"
And "Member Notes" is named without a link to its rows
```

#### Scenario: A policy that admits System Managers does not say it keeps them out

```gherkin
Given a table "Member Notes" whose access policy admits the roles "Notes Member" and "System Manager"
When a System Manager opens the access page of "Member Notes"
Then it says a grant reaches only those who also hold "Notes Member" or "System Manager"
And it does not say a System Manager is kept out
```

### Requirement: Grants are changed on the page
The page SHALL list the roles that hold a grant on the table, and SHALL let a System Manager change what each may do and give a grant to another role.

#### Scenario: Another role is given the table

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read
When a System Manager opens the access page of "Vendor Visits"
Then "Store Staff" is listed and "Store Manager" is not
And once the System Manager adds "Store Manager" with reading and saves, a Store Manager may read "Vendor Visits"
```

### Requirement: The row rule is chosen and read back in words
A System Manager SHALL be able to choose a table's row rule from the kinds a table can take, and SHALL read the rule as a sentence that follows their choices before they save.

#### Scenario: The rule reads in words before it is saved

```gherkin
Given a table "Vendor Visits" with no row rule and a "Host" naming a person
When a System Manager chooses each person's own rows, and the rows naming them as "Host"
Then the page says a person reads the rows they created or where they are named in "Host"
And the table still has no row rule
And once saved, "Vendor Visits" gives each person their own rows and the rows naming them as "Host"
And the change is in the Access Log
```

#### Scenario: Some roles are given every row

```gherkin
Given a table "Vendor Visits" that gives each person their own rows
When a System Manager names the role "Store Manager" as reading every row, and saves
Then "Vendor Visits" gives every row to the role "Store Manager"
```

#### Scenario: A role that reads every row is named once

```gherkin
Given a table "Vendor Visits" that gives each person their own rows, and every row to the roles "Store Manager" and "System Manager"
When a System Manager opens the access page of "Vendor Visits"
Then the page says those holding "Store Manager" read every row, and that System Managers always do, once
```

#### Scenario: An app policy that narrows the rows is said with the rule

```gherkin
Given a table "Member Notes" that gives every row, whose access policy leaves each person the rows marked "Shared" and their own
When a System Manager opens the access page of "Member Notes"
Then the page does not say everyone reads every row
And it says everyone reads the rows marked "Shared" and the rows they created
```

#### Scenario: Rows are read through the table they belong to

```gherkin
Given a table "Vendor Visits" with no row rule, each visit belonging to a row of "Vendors"
When a System Manager chooses the rows of a "Vendors" row a person can read, and saves
Then "Vendor Visits" follows "Vendors"
```

#### Scenario: Rows are read within a person's places

```gherkin
Given an org chart that gives people stores and sections
And a table "Vendor Visits" with no row rule, each visit naming a store
When a System Manager chooses a person's places, with the store read from the visit's store, and saves
Then "Vendor Visits" gives each person the visits at their stores
```

### Requirement: A refused rule says why where it was chosen
When a row rule cannot be saved, the page SHALL say the reason beside the choice it concerns, and the table SHALL keep the rule it had.

#### Scenario: Places with nothing to read them from

```gherkin
Given a table "Vendor Visits" that gives every row to those granted it
When a System Manager chooses a person's places, names no place, and saves
Then the reason is shown beside the places choice
And "Vendor Visits" still gives every row to those granted it
```

#### Scenario: One column for two kinds of place

```gherkin
Given an org chart that gives people stores and sections
And a table "Vendor Visits" with no row rule, each visit naming a store
When a System Manager chooses a person's places, reads both the store and the section from the visit's store, and saves
Then the page says "Store code" is chosen for two kinds of place
And "Vendor Visits" still has no row rule
```

### Requirement: Access is saved whole, and not lost by leaving
Save SHALL store the page's changes to the grants and to the row rule together or not at all: when either is refused, nothing is saved and the page does not say it is saved. Every change on the page SHALL wait for Save. Leaving the page with a change unsaved SHALL ask first.

#### Scenario: A refused rule saves no grant

```gherkin
Given a table "Vendor Visits" that gives every row to those granted it
When a System Manager gives "Store Manager" reading, chooses a person's places, names no place, and saves
Then the reason is shown beside the places choice
And the page does not say it is saved
And "Store Manager" still holds no grant on "Vendor Visits"
```

#### Scenario: Leaving with a change unsaved asks first

```gherkin
Given a table "Vendor Visits" with no row rule
When a System Manager chooses every row and leaves the page without saving
Then the page asks whether to leave without saving
And staying keeps the choice, still unsaved
```

### Requirement: A table is offered only the rules it can take
The page SHALL offer only the row rules a table can take. A table that has no rule of its own SHALL say which table it follows.

#### Scenario: A settings table is read whole or by System Managers

```gherkin
Given a settings table "Visit Settings"
When a System Manager opens the access page of "Visit Settings"
Then only every row and System Managers only are offered
```

#### Scenario: A sub-table follows the table that holds its rows

```gherkin
Given a table "Vendor Visits" holding the rows of a sub-table "Visit Items"
When a System Manager opens the access page of "Visit Items"
Then no row rule is offered
And the page says its rows follow "Vendor Visits"
```

### Requirement: An app's table says where its rule comes from
For a table an app brings, the page SHALL say whether its row rule is the app's or the instance's own, and SHALL let a System Manager return to the app's rule.

#### Scenario: The instance's rule, and back to the app's

```gherkin
Given an app brings the table "answer" with a row rule of its own
When a System Manager opens the access page of "answer"
Then the page says the rule is set by the app, and its path starts at the app's details
And once the System Manager changes it for this instance and saves, the page says it is set on this instance
And once they return to the app's rule, "answer" keeps this instance's rule until it is saved
And once saved, the page says it is set by the app again
```

### Requirement: Further limits are shown with the rule
The page SHALL show what else narrows the table's rows, and what opens them further: how many people have a Data Scope (a limit a System Manager puts on one person) on it, saying that such a limit applies on top of the rule; how many of its rows are shared, said as rows opened to more people; and the app's access policy. It SHALL show no row. Each count SHALL lead to the list where that limit is edited, narrowed to this table.

#### Scenario: A limited person and a shared row are counted

```gherkin
Given a table "Vendor Visits" where one person has a Data Scope and one visit is shared with another person
When a System Manager opens the access page of "Vendor Visits"
Then the page says Data Scope limits 1 person, on top of the rule
And it says 1 row is also opened to 1 person
And it says the table has no access policy
```

#### Scenario: The counts lead to where the limits are edited

```gherkin
Given a table "Vendor Visits" where one person has a Data Scope and one visit is shared with another person
When a System Manager opens the access page of "Vendor Visits"
Then the Data Scope count leads to the Data Scopes on "Vendor Visits"
And the shares count leads to the shares of "Vendor Visits"
```

### Requirement: A new table leads to its access page
After a table is made, by building it, by importing a file, or by connecting or copying a table of an outside database, the result SHALL say the table is closed and lead to its access page.

#### Scenario: A built table says it is closed

```gherkin
Given a System Manager builds a table "Vendor Visits"
When the table is created
Then the result says "Vendor Visits" is closed until it has a row rule
And it leads to the access page of "Vendor Visits"
```

#### Scenario: An imported table says it is closed

```gherkin
Given a System Manager imports a file into a new table "Vendor Visits"
When the import finishes
Then the result says "Vendor Visits" is closed until it has a row rule
And it leads to the access page of "Vendor Visits"
```

#### Scenario: A table connected from an outside database says it is closed

```gherkin
Given a System Manager connects the table "depot" of an outside database
When the table "Web Depot" is created
Then the result says "Web Depot" is closed until it has a row rule
And it leads to the access page of "Web Depot"
```
