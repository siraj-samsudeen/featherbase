# Running an Instance

## ADDED Requirements

### Requirement: Apps and instances can be checked from their files alone

A developer SHALL be able to check every app and every instance under a folder with one
command that needs no database and runs no app code. An app SHALL be read exactly as installing
reads it, so its upgrade steps replay to what it declares. An instance SHALL be checked for the
apps it lists, its settings file and the Tables that file links. What one app says about
another app's Tables SHALL be checked. What the files alone cannot settle, such as a role or a
Table that may be the instance's own, SHALL be listed and SHALL NOT fail the check. The command
SHALL fail only when it found an error.

#### Scenario: A valid repository of apps

- **WHEN** the developer checks a folder holding two valid apps and an instance that lists them
- **THEN** each app is named with its version and the number of upgrade steps that replay, the
  instance is named with its apps and the environments its settings file names, and the command
  succeeds

#### Scenario: An upgrade chain that does not replay

- **WHEN** an app's upgrade steps do not lead to what the app declares
- **THEN** the command fails and names the app's folder and the step that does not fit

#### Scenario: An instance lists an app that is not there

- **WHEN** an instance lists an app whose folder has no manifest
- **THEN** the command fails and names the instance and the missing app

#### Scenario: A link into another app

- **WHEN** an app links, grants or describes a Table of another app in the folder, and that app
  does not declare it
- **THEN** the command fails and names the Table

#### Scenario: A role nobody here declares

- **WHEN** an app grants to a role that no app in the folder declares
- **THEN** the role is listed and the command still succeeds

### Requirement: The check lists the changes that wait for an owner

Given a commit to compare with, the check of apps and instances SHALL list the changes since
then that wait for an owner: a grant added, changed or removed, another declaration of who may
see or do what, an upgrade step that destroys data, and a changed way of signing in. Such a
change SHALL NOT fail the check. The report SHALL also be available in a form a program can
read.

#### Scenario: A change that waits for an owner

- **WHEN** the developer compares with an earlier commit, since which a grant was added and an
  upgrade step that drops a column was written
- **THEN** both are listed as needing an owner, and the command still succeeds
