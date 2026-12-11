# Running an Instance

## ADDED Requirements

### Requirement: A deploy shows what in it needs an owner

Before a deploy changes an instance's apps or settings, it SHALL show what the check of apps and
instances says of the instance: its errors, and what the deploy changes that needs an owner,
measured from the apps as they are installed. This SHALL be shown and SHALL NOT stop the deploy,
also when the check itself cannot run.

#### Scenario: A deploy that adds a grant

- **WHEN** an instance is deployed with an app whose new version adds a grant
- **THEN** the deploy's output names the grant as needing an owner, and the deploy goes on

#### Scenario: Nothing needs an owner

- **WHEN** an instance is deployed with the apps exactly as installed
- **THEN** the deploy's output says nothing in it needs an owner

## MODIFIED Requirements

### Requirement: The check lists the changes that wait for an owner

Given a commit to compare with, the check of apps and instances SHALL list the changes since
then that wait for an owner: a grant added, changed or removed, another declaration of who may
see or do what, an upgrade step that destroys data, and a changed way of signing in. Such a
change SHALL NOT fail the check. The grants of an app that is new since then SHALL be
summed up by role and operation, not listed one by one. The report SHALL also be available in a form a program can
read.

#### Scenario: A change that waits for an owner

- **WHEN** the developer compares with an earlier commit, since which a grant was added and an
  upgrade step that drops a column was written
- **THEN** both are listed as needing an owner, and the command still succeeds

#### Scenario: A new app

- **WHEN** the developer compares with a commit that did not have an app, and the app grants one
  role the same operation on four Tables
- **THEN** one line says what that role may do and on how many Tables
