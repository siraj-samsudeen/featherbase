# Access Overview

## ADDED Requirements

### Requirement: Every table's access is on one list
A System Manager SHALL be able to see, on one list, each table with who reaches it, which of its rows they read and what else narrows them. A sub-table and a view SHALL NOT be listed: they follow another table. The list SHALL show no row of any table, and SHALL open only for a System Manager.

#### Scenario: One line per table

```gherkin
Given a table "Vendor Visits" that the role "Store Staff" may read, giving each person their own rows and the rows naming them as "Host"
And a sub-table "Visit Items" and a view "Recent Visits" of "Vendor Visits"
When a System Manager opens the list of access to tables
Then "Vendor Visits" is listed with no app, reached by "Store Staff", read as "Their own" by "Host"
And "Visit Items" and "Recent Visits" are not listed
And the line leads to the access page of "Vendor Visits"
```

#### Scenario: Someone who is not a System Manager is sent away

```gherkin
Given a user who opens the Admin but is not a System Manager
When the user opens the list of access to tables
Then the user is sent to the Admin's home
And the server refuses them the list
```

#### Scenario: An app's table names its app

```gherkin
Given an app brings the table "answer"
When a System Manager opens the list of access to tables
Then "answer" names its app, leading to that app's details
```

### Requirement: A closed table and an open one stand out
A table with no row rule SHALL read "Closed · no rule yet" and offer to set it up. A table whose every row is read by everyone who signs in SHALL say so and be marked as a warning. A table no role holds a read grant on SHALL say that only System Managers reach it.

#### Scenario: A table with no rule offers to set it up

```gherkin
Given a table "Vendor Visits" with no row rule and no grants
When a System Manager opens the list of access to tables
Then "Vendor Visits" reads "System Managers only" and "Closed · no rule yet"
And its action is "Set up"
```

#### Scenario: A table everyone reads whole is a warning

```gherkin
Given a table "Vendor Visits" that everyone who signs in may read, giving every row
And a table "Vendors" that the role "Store Staff" may read, giving every row
When a System Manager opens the list of access to tables
Then "Vendor Visits" reads "Everyone who signs in" and its "Every row" is marked as a warning
And "Vendors" reads "Every row" with no warning
And the action of each is "Open"
```

#### Scenario: A grant for a person's own rows is said, and counts as narrowed

```gherkin
Given a table "Vendor Visits" whose rule gives every row, which everyone who signs in may read for the rows they created only
When a System Manager opens the list of access to tables
Then "Vendor Visits" reads "Everyone who signs in" and, beneath it, "their own rows only"
And its "Every row" is not marked as a warning
And "Vendor Visits" is among the tables under "Narrowed"
```

### Requirement: Further limits are named beside the rule
The list SHALL name what else narrows a table's rows: Data Scope (a limit a System Manager puts on one person) with the number of people it limits, leading to where those limits are edited, and an app's access policy in words.

#### Scenario: Data Scope and an access policy are named

```gherkin
Given a table "Vendor Visits" where one person has a Data Scope
And a table "Member Notes" whose access policy admits only the role "Notes Member"
When a System Manager opens the list of access to tables
Then "Vendor Visits" says Data Scope limits 1 person, leading to the Data Scopes on "Vendor Visits"
And "Member Notes" says its app policy admits only "Notes Member"
```

### Requirement: The list is filtered and searched
The list SHALL offer filters, each with its count: all tables, those everyone reads whole, those closed with no rule yet, and those narrowed: the tables where not everyone who reaches them reads every row, because of the rule, a Data Scope or an app's access policy. A search box SHALL narrow the list by table name.

#### Scenario: The filters count and narrow

```gherkin
Given a table "Vendor Visits" with no row rule
And a table "Vendors" that everyone who signs in may read, giving every row
And a table "Member Notes" whose access policy admits only the role "Notes Member"
And a table "Store Notes" that gives each person their own rows
When a System Manager opens the list of access to tables
Then each filter says how many tables it holds
And "Closed, no rule yet" lists "Vendor Visits" and not "Vendors"
And "Everyone reads every row" lists "Vendors" and not "Vendor Visits"
And "Narrowed" lists "Member Notes" and "Store Notes", and not "Vendors"
And searching "vendor v" under "All" lists "Vendor Visits" and not "Vendors"
```

### Requirement: The screens about access are one group
A System Manager's sidebar SHALL hold a group "Access" leading to the screens about access: the list of access to tables, the people, the roles, the check of one person's access and the Access Log. Someone who is not a System Manager SHALL NOT see the group.

#### Scenario: The Access group leads to its screens

```gherkin
Given a System Manager in the Admin
When they look at the sidebar
Then the group "Access" offers "Tables", "People", "Roles", "Check Access" and "Access Log"
And "Tables" opens the list of access to tables
And "People", "Roles" and "Access Log" lead to the lists of those tables
And "Check Access" opens the check of one person's access
```

#### Scenario: The group is a System Manager's

```gherkin
Given a user who opens the Admin but is not a System Manager
When they look at the sidebar
Then there is no group "Access"
```
