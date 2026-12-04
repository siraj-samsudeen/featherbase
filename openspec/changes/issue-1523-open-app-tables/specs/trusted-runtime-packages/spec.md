# Trusted Runtime Packages

## REMOVED Requirements

### Requirement: A new access rule needs a new, reviewed version

**Reason**: Replaced by "An upgrade applies the access its version declares": a rule for everyone, signed-out visitors, a platform role or another role is listed and applied, not refused.

**Migration**: None.

### Requirement: Customizing an app's table can't change what it is

**Reason**: An admin now renames an app's table (see "An admin can rename an app's table"). A relabel stays a change to what people read.

**Migration**: None.

### Requirement: An upgrade can't give a job new access

**Reason**: Replaced by "An upgrade can give a job new access, and says so": the gain is listed, not refused.

**Migration**: None.

## ADDED Requirements

### Requirement: An upgrade applies the access its version declares

An app SHALL only gain a new access rule — such as who may read or act on
one of its tables — by shipping a new version; Featherbase SHALL NOT let an
already-installed version quietly pick up a rule it didn't originally
declare. Deploying a version is its review: an upgrade SHALL apply every rule
that version adds, for any role on any table.

#### Normative details for the whole requirement

A new version MAY withdraw a rule its predecessor
declared; applying it SHALL remove only the grant that app created, and
record the withdrawal in the activity log. Every rule an upgrade adds SHALL be
listed in its preview and the deploy's log, and recorded in the activity log.

#### Scenario: An old version can't gain a new rule for free

- **WHEN** an app adds an access rule that its currently installed version
  never declared
- **THEN** using it requires installing that new version, previewed and
  turned on like any other upgrade

#### Scenario: A new version lets an existing role edit

- **WHEN** an upgrade's version lets the app's Reviewers role, which could
  only read tasks, also edit them
- **THEN** the preview lists that access, and after the upgrade reviewers can
  edit tasks
- **AND** the activity log records the access added

#### Scenario: A rule for everyone shows before it applies

```gherkin
Given an installed app whose version lets every signed-in person read its tasks
When the user previews a version that lets every signed-in person edit them
Then the preview lists that rule
And after the upgrade every signed-in person can edit the tasks
And the activity log records the rule added
```

#### Scenario: A new version can withdraw a rule

- **WHEN** an upgrade's new version no longer declares an access rule its
  installed version declared
- **THEN** the preview lists the rule as withdrawn
- **AND** applying the upgrade removes the grant the app created, and no other
- **AND** the activity log records the withdrawal

### Requirement: An admin can rename an app's table

An admin SHALL be able to rename an app's table. It stays the app's table, its rows, history, links (another app's included) and access follow it, and the access log records who renamed it.

#### Scenario: A renamed master table keeps another app's links

```gherkin
Given an app with a Site table, and another app whose visits each link to a site
When the user renames Site to Location
Then each visit still links to its site, now in Location
And the access log records that the user renamed Site to Location
```

### Requirement: Differences from what an app declares show before its upgrade

Where an instance's tables of an app no longer match what the app declares — a table renamed or deleted, a column added, renamed or removed by hand — the app's upgrade preview SHALL list each difference, and so SHALL the message of a preview that is refused.

#### Scenario: A renamed table shows in the next preview

```gherkin
Given the user renamed an app's Site table to Location
When the user previews the app's next version
Then the preview says the app's Site table is missing
And it says Location is a table the app does not declare
```

### Requirement: An upgrade can give a job new access, and says so

An upgrade SHALL let an app's job gain the access its new version declares. The preview SHALL list each gain, and the activity log SHALL record it when the upgrade is applied.

#### Scenario: A job's new right to disable people is listed

```gherkin
Given an installed app whose job may only see people
When the user previews a version that lets the job disable people
Then the preview lists the job gaining the right to disable people
And once the upgrade is applied, the activity log records the gain
```
