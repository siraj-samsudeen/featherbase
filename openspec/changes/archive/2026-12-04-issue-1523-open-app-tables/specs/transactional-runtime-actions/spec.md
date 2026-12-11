# Transactional Runtime Actions

## RENAMED Requirements

- FROM: `### Requirement: A System Manager's action can hand over one of the app's own rows`
- TO: `### Requirement: A System Manager's action can hand over a row`

- FROM: `### Requirement: An action names who else reads one of the app's own rows`
- TO: `### Requirement: An action names who else reads a row`

## MODIFIED Requirements

### Requirement: action_helpers_preserve_caller_authority

Handlers SHALL receive unknown payload, caller identity, immutable host-authorized
operation scope, host validation rejection and narrow document helpers, never a
raw SQL transaction or caller override.

#### Normative details for the whole requirement

Helpers SHALL restrict access to declared tables (the app's own or another
app's), ordinary caller table, row, field and reference permissions, and
current app availability. Platform tables SHALL require package permission
declarations as well as caller permission. Bound sources and privileged platform
configuration SHALL be refused. Activity reads SHALL require document read access
and redact inaccessible version fields. Comment helpers SHALL be append-only;
discussion reads SHALL use the authorized document activity helper. List helpers
SHALL refuse cross-table related filters. Every action SHALL use the declaration's
action-role semantics; labelling an action read-only SHALL NOT grant mutation
helpers to read-only roles.

#### Scenario: malformed_action_payload_or_attempted_bypass
- **WHEN** a handler rejects malformed payload or requests undeclared/private storage
- **THEN** the command fails and no partial rows or history survive

### Requirement: A System Manager's action can hand over a row

An action SHALL be able to make an enabled person the creator of one row of a Table the app declares, so that a grant on rows a person created follows the row. The host SHALL refuse this when the calling person does not hold the System Manager role.

#### Scenario: A row handed over follows its new creator

- **WHEN** a System Manager's action hands a row of the app's own Table to a person
- **THEN** that person reaches it through a grant on rows they created, and its earlier creator no longer does

#### Scenario: Anyone else is refused

- **WHEN** the action runs for someone who does not hold the System Manager role
- **THEN** the row stays with its creator

### Requirement: An action names who else reads a row

An action SHALL be able to name the people who, besides those its grants already let read it, read one row of a Table the app declares, replacing the people it named before. They SHALL read only that row, and only read it. A person who is not enabled is left out.

#### Scenario: A person named reads the row until they are no longer named

- **WHEN** an action names a person as a reader of one of the app's rows
- **THEN** that person opens the row, and no other row of that Table
- **AND** when the action names someone else instead, the first person no longer opens it

### Requirement: Only someone who reads the row names its readers

The host SHALL refuse to name readers for a caller who cannot read the row, and SHALL leave alone a share that lets someone change the row.

#### Scenario: Someone who cannot read the row cannot name its readers

- **WHEN** the action runs for someone who cannot read the row
- **THEN** it is refused and nobody is named

### Requirement: An app reads and proposes only on Tables it declares and an administrator lists

An app MAY declare base Tables of the instance, another app's included, with the columns it reads and the columns it proposes on. It SHALL read and propose on one only when the Table is both declared and listed by an administrator in the app's linked Tables setting, and only the declared columns. These reads SHALL run as the app, so the caller needs no permission on the Table. A read SHALL NOT be able to propose or decide.

#### Scenario: Not listed

- **WHEN** an app reads a declared Table an administrator hasn't listed
- **THEN** the read is refused

#### Scenario: A column it didn't declare

- **WHEN** an app asks for a column it didn't declare, or proposes on one
- **THEN** it is refused

## ADDED Requirements

### Requirement: An action works with another app's tables as the person acting

An app SHALL be able to declare another app's table for its actions and reads, and read and write it with the acting person's permissions. Each change shows in the row's history as that person's, like any other.

#### Scenario: An action changes a task in another app's table

```gherkin
Given an app with a Task table, and a person who may edit tasks
When an action of another app, which declares Task, changes a task's quantity for that person
Then the task has the new quantity, with that person as who changed it
```

#### Scenario: A person who may only read tasks is refused

```gherkin
Given an app with a Task table, and a person who may only read tasks
When an action of another app, which declares Task, changes a task's quantity for that person
Then the change is refused and the task keeps its quantity
```
