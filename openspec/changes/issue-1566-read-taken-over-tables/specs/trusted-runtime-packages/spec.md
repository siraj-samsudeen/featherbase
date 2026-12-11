## ADDED Requirements

### Requirement: Other apps keep reading a Table an app takes over

When an app takes over a plainly named Table, every other installed app that
read it SHALL read it as before: the same read SHALL give the same answer.
Ownership SHALL never decide whether another app may read a Table; the
instance's `linked_tables` setting and the reading app's declaration do.

#### Normative details for the whole requirement

- A base-Table read of a linked Table SHALL be answered the same before and
  after another app takes it over.
- A scope provider SHALL read, unmarked, a Table it names as read unmarked
  whoever owns it, except one of its own app's Tables, which must carry the
  decides-scope mark.
- Before an install, the app's catalog entry SHALL name, for each Table it
  would take over, the installed apps that read that Table (as a linked base
  Table or from their scope provider).

#### Scenario: A base-Table read answers the same after another app takes the Table over

- **WHEN** an instance has a hand-made Placement Table with one row, an
  installed app reads it as a linked base Table, and another app that declares
  Placement is installed and takes it over
- **THEN** the first app's read returns the same row as before

#### Scenario: A scope provider's unmarked Table stays available after another app takes it over

- **WHEN** a scope provider names a hand-made Table as read unmarked, and
  another app takes that Table over
- **THEN** the Table is still available to the provider and the person's scope
  is the same as before

#### Scenario: The preview names the apps that read a Table it would take over

- **WHEN** an installed app reads Placement as a linked base Table, and the
  catalog lists an app not yet installed that declares Placement
- **THEN** that app's catalog entry shows Placement as taken over and names
  the installed app that reads it
