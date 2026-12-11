# Transactional Runtime Actions

## Purpose

An installed app can offer its own named actions — one command that does
several things at once, like moving a task and telling someone about it.
Featherbase guarantees that action either fully happens or doesn't happen at
all, that repeating the same request never runs it twice, and that the app
still answers only to what the calling person is actually allowed to do.

## Requirements

### Requirement: declared_app_actions_fail_closed

The host SHALL execute only version-2 declared named actions with an explicit
recognized policy for every operation through one authenticated app-identity/
action-name endpoint.

#### Normative details for the whole requirement

Declaration and handler names SHALL match exactly. Missing,
disabled, incompatible, inaccessible or undeclared actions SHALL fail before
handler execution or replay-result disclosure. Manager diagnostics SHALL expose
declared names and policy-upgrade requirements. Identical local names in different
apps SHALL remain distinct. Historical version-1 artifacts SHALL remain readable
for exact-identity upgrade planning but SHALL NOT acquire a default policy.

#### Scenario: stale_or_unauthenticated_action_call
- **WHEN** a caller has no session or submits a stale action after disable
- **THEN** the host rejects without running the handler or replaying private results

#### Scenario: two_applications_declare_same_action_name
- **WHEN** two active applications declare `transform`
- **THEN** the app identity selects only that application's implementation

#### Scenario: absent_policy_requires_explicit_upgrade
- **WHEN** an exact installed historical action artifact has no policy declaration
- **THEN** actions fail with an operator-visible upgrade requirement and stored
  data/results remain intact for an explicit reviewed package upgrade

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

### Requirement: action_writes_and_replay_are_atomic

An action SHALL execute within one host-owned transaction. A successful command
SHALL atomically persist its JSON result, immutable complete authorization scope
metadata and payload identity under caller, app, action and idempotency key.

#### Normative details for the whole requirement

Same-key identical-payload retries SHALL return that result without business
handler execution only after fresh current authorization of the original scope;
different-payload retries SHALL conflict without result disclosure. Store sets
SHALL be normalized before identity comparison while object IDs and all other
payload fields remain bound. Authorization metadata MAY be read before full scope
approval; protected result data SHALL NOT be read until approval. Fresh checks
SHALL follow idempotency/scope lock waits. Missing/incompatible required scope
metadata SHALL deny replay. Explicit table/generic policies MAY replay historical
metadata-null table results under their current permissions, but stores/product
policies SHALL NOT treat those results as authorized.

Failed handlers or stale source revisions SHALL roll back all writes and Versions
and SHALL NOT consume a key. Update and delete SHALL require source revision
checks. Replay SHALL authorize the original recorded scope without requiring a
deleted source row or rerunning its scope resolver. Required current product gates
SHALL run against the immutable original footprint before result disclosure.

#### Scenario: asymmetric_multi_row_command_rolls_back
- **WHEN** a handler creates one row, changes a different row and then throws
- **THEN** neither change, shared relation change nor partial Version persists

#### Scenario: action_response_lost_and_caller_retries
- **WHEN** a committed request is repeated, including across restart
- **THEN** current authorization is checked before the original result returns
- **AND** no second destination is created, even when the source was deleted

#### Scenario: narrowed_retry_cannot_disclose_old_scope
- **WHEN** an A+B result is committed and B access is removed
- **THEN** the unchanged request refuses and the same key rewritten to A cannot
  disclose the A+B result
- **AND** neither request reads the protected result or executes the handler

#### Scenario: equivalent_store_order_replays_once
- **WHEN** unchanged authorized stores A+B are retried as B+A with the same IDs/key
- **THEN** the original result returns without a second mutation

#### Scenario: queued_retry_sees_revocation
- **WHEN** a duplicate waits for its idempotency lock while rights are removed
- **THEN** post-wait authorization refuses without result disclosure

### Requirement: Work that happens after an action commits doesn't repeat

An action may schedule follow-up work — such as a notification — to happen
right after its changes are saved. That follow-up SHALL run only once the
action's own changes are safely saved, never if the action failed, and a
failure in the follow-up itself SHALL NOT undo what was already saved or let
the action run again on retry. Disabling an app SHALL wait for any action
and its follow-up work already under way to finish first.

#### Scenario: A failed follow-up doesn't undo the action or repeat it

- **WHEN** an action's own changes are saved but its follow-up work then
  fails
- **THEN** the saved changes and the result already returned stay exactly
  as they were
- **AND** retrying does not run the follow-up work again

#### Scenario: Disabling waits for work already under way

- **WHEN** an app is disabled while one of its actions, or that action's
  follow-up work, is still running
- **THEN** disabling waits for it to finish
- **AND** any further call after that is refused

### Requirement: Deleting through an action respects the same delete guard

An action that deletes a row SHALL be refused under the same rule that
blocks deleting an installed app's row any other way — a comment, a
recorded edit, an attached file or an active share still on it, or an
out-of-date view of it — and SHALL tell the app what's holding the row back
so it can explain that to the person who asked. That refusal SHALL survive
being replayed later exactly as it was first given.

#### Scenario: An action explains why deletion was refused

- **WHEN** an action tries to delete a row that still has a comment and a
  file attached
- **THEN** the action is told what's still attached
- **AND** neither the row nor what's attached to it is deleted

#### Scenario: A replayed refusal stays the same

- **WHEN** that same refused request is submitted again later
- **THEN** it reports the same reason as before
- **AND** still deletes nothing

### Requirement: An action can ask who is enabled

An app's action or read SHALL be able to ask which of some people are enabled, as far as the calling person may see them. A built-in account, a person merged into another, and a service account are never enabled people.

#### Scenario: A person who has left is not enabled

- **WHEN** an action asks about a person who has been disabled and one who has not
- **THEN** only the person who has not been disabled is answered

### Requirement: A System Manager's action can hand over a row

An action SHALL be able to make an enabled person the creator of one row of a Table the app declares, so that a grant on rows a person created follows the row. The host SHALL refuse this when the calling person does not hold the System Manager role.

#### Scenario: A row handed over follows its new creator

- **WHEN** a System Manager's action hands a row of the app's own Table to a person
- **THEN** that person reaches it through a grant on rows they created, and its earlier creator no longer does

#### Scenario: Anyone else is refused

- **WHEN** the action runs for someone who does not hold the System Manager role
- **THEN** the row stays with its creator

### Requirement: An app reads and proposes only on Tables it declares and an administrator lists

An app MAY declare base Tables of the instance, another app's included, with the columns it reads and the columns it proposes on. It SHALL read and propose on one only when the Table is both declared and listed by an administrator in the app's linked Tables setting, and only the declared columns. These reads SHALL run as the app, so the caller needs no permission on the Table. A read SHALL NOT be able to propose or decide.

#### Scenario: Not listed

- **WHEN** an app reads a declared Table an administrator hasn't listed
- **THEN** the read is refused

#### Scenario: A column it didn't declare

- **WHEN** an app asks for a column it didn't declare, or proposes on one
- **THEN** it is refused

### Requirement: An app can ask whether a base Table can be read now
An app SHALL be able to ask whether a declared base Table can be read now, and be told no, without failing its read, for one not listed, deleted, unsupported or missing a declared column.

#### Scenario: A base Table that no longer fits

- **WHEN** an app asks whether a declared Table can be read, and it was deleted or has lost a declared column since
- **THEN** it is told no, and the rest of its read goes on

### Requirement: An action can email a person after it commits
A runtime action SHALL be able to queue an email to a person by Person ID, and to ask whether that person may read one row of the app's own Tables. The platform SHALL resolve the address, never handing it to the app, and SHALL queue the email only after the action's transaction commits. A failure to queue SHALL NOT undo the action.

#### Scenario: A rolled-back action queues nothing

- **WHEN** an action queues an email and its transaction then rolls back
- **THEN** no email is queued
- **WHEN** the same action is retried with the same idempotency key after it committed
- **THEN** the handler does not run again and no second email is queued

#### Scenario: A person who can't be emailed

- **WHEN** an action emails a person who is unknown, disabled, built in, merged away or has no email
- **THEN** no email is queued, the skip is logged without an address, and the action succeeds

#### Scenario: An emailed link

- **WHEN** an action's email links to the app
- **THEN** the link uses the address that opens the app, or else the Admin address, never an address that would redirect the page away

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

### Requirement: A read asks whether its caller was named a reader

An app's action or read SHALL be able to ask whether its caller is one of the people named to read a row, and the answer SHALL be no once that row no longer opens for them.

#### Scenario: A colleague who was not named

- **WHEN** a read asks for someone who reads the row only through their own role
- **THEN** the answer is no

### Requirement: An action or read counts rows as its caller
An app's action or read SHALL count the rows of a Table it may read that match a filter, as its caller: rows
the caller may not read SHALL NOT be counted. A linked Table the caller may not read at all, that no longer
exists, or whose columns no longer fit the filter, SHALL give no count rather than zero or a failure.

#### Scenario: An app counts only what its caller reads

```gherkin
Given a linked Table "Buyer Assignment" with 3 rows, and a person who may not read it
When the app counts the rows of "Buyer Assignment" for that person
Then there is no count
And for a person who reads it, the count is 3
```

### Requirement: A scope provider can ask whether a Table can be read now
A scope provider SHALL be able to ask whether one of its Tables can be read now. It SHALL be told no, without
failing the person's scope, for a Table it did not declare, one the instance does not have, or one it may not read.
A Table it is told no about SHALL contribute nothing to the scope; reading it anyway SHALL still refuse the scope.

#### Scenario: A Table not installed yet contributes nothing

- **WHEN** a scope provider asks about a declared Table the instance does not have
- **THEN** it is told no, and the person's scope is what its other Tables give, never more

#### Scenario: Reading a Table that is not available still refuses

- **WHEN** a scope provider reads a Table it was told is not available
- **THEN** the person gets no scope, as for any failed read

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
