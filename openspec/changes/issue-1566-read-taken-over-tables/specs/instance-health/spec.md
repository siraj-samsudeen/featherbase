## ADDED Requirements

### Requirement: Every Table an app links can be read by it

Instance health SHALL have one check per installed app whose `linked_tables`
setting lists Tables, "Linked Tables can be read: <app>". It SHALL name each
linked Table the app cannot read: one the instance lacks, one that is not a
plain Table (a platform Table, a view, a Table read from an outside source, or
one with Sub-tables), or one missing a column the app declares reading. It
SHALL be a warning, never a fault.

#### Scenario: A linked Table that lost a column the app reads

- **WHEN** an app reads Placement's "label" as a linked base Table, and the
  instance removes that column
- **THEN** the app's "Linked Tables can be read" check warns, naming Placement
  and "label"
- **AND** once the column is back the check passes
