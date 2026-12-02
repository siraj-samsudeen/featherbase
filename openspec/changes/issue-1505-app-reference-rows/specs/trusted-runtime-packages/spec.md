# Trusted Runtime Packages

## ADDED Requirements

### Requirement: An app brings the fixed rows its code relies on
An app SHALL be able to declare fixed rows of its own tables that its pages and checks rely on, such as a list of reasons. Installing the app SHALL create them. An instance that already holds a row with the same id SHALL keep that row and give it the app's values, never a second copy.

#### Scenario: Installing brings the reasons

- **WHEN** an admin installs an app whose version declares ten reasons
- **THEN** the ten reasons are there, recorded as made by the app

#### Scenario: Reasons loaded by hand are taken over

- **WHEN** an instance holds nine of the reasons, loaded by hand, and upgrades to the version that declares ten
- **THEN** it has the ten reasons, none twice
- **AND** whatever linked to the nine still links to them

### Requirement: An upgrade keeps the app's fixed rows in step
A new version SHALL add, change and retire its fixed rows. A row it stops declaring SHALL be retired, never deleted, so whatever links to it keeps working. Rows the instance made itself SHALL be left alone.

#### Scenario: A reason the app drops is retired

- **WHEN** an upgrade stops declaring a reason that past changes name
- **THEN** the reason is retired, saying which version stopped declaring it
- **AND** the past changes still link to it

#### Scenario: A reason people added stays

- **WHEN** an upgrade runs on an instance where people added a reason of their own
- **THEN** that reason is as they left it

### Requirement: The app's fixed values are changed only by the app
What an app fixes in a row SHALL be read-only everywhere else, with a note that the app sets it. The row SHALL NOT be removed, retired or renamed by hand, and its other columns stay editable. A value changed outside the app anyway SHALL be put back by the next upgrade, which records that it did.

#### Scenario: Admin can't rename a fixed reason

- **WHEN** an admin opens a reason the app declares
- **THEN** its fixed fields are read-only, with a note that the app sets them
- **AND** the admin can still write its description

#### Scenario: A hand change is put back and recorded

- **WHEN** a fixed reason's name was changed outside the app, and the app is upgraded
- **THEN** the reason has the app's name again
- **AND** the activity log records that the upgrade overwrote it

### Requirement: Fixed rows stay within the app and its history
An app SHALL fix rows only in its own tables, never Featherbase's, another app's, or a table that decides people's scope. A version whose fixed rows differ from the version before it without a step saying so SHALL be refused, as an undeclared column change is.

#### Scenario: Rows in another app's table are refused

- **WHEN** an app's version declares fixed rows in another app's table
- **THEN** that version is refused when it is loaded, naming the table

#### Scenario: A reason changed without a step is refused

- **WHEN** a new version renames a fixed reason but has no step that says so
- **THEN** the upgrade is refused before anything runs
