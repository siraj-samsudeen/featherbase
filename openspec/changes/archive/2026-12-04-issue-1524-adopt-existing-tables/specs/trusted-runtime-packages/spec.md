## ADDED Requirements

### Requirement: An app takes over an existing Table that belongs to no app

An app SHALL be able to declare a Table by a plain name, as it stands on an
instance, such as "Site". Installing or upgrading an app that declares such a
Table, when a Table of that name already exists and belongs to no app, SHALL
make it the app's Table without changing, moving or deleting a single row.
Its links, comments, history and grants SHALL stay as they were.

#### Normative details for the whole requirement

- A column the app declares and the Table lacks SHALL be added.
- A column the Table has and the app does not declare SHALL be kept, as the
  instance's own column.
- A property the app declares (of the Table or of a column it shares with the
  Table) and the Table holds differently SHALL keep the instance's value, and
  the difference SHALL be listed. A property the app does not declare is never
  a difference.
- A difference SHALL never refuse the install. A Table that belongs to
  another app, one of Featherbase's own Tables, or a Table of another kind (a
  view, a Settings Table, a Table read from an outside source) SHALL still be
  refused, naming the Table and why.
- Before an install, the app's catalog entry SHALL list each Table it would
  take over with its differences; an upgrade's preview SHALL do the same for
  a Table the upgrade adds. Each takeover SHALL be written to the activity
  log, and a deploy SHALL print it.
- A plainly named app Table SHALL stay readable and writable while its app is
  turned off: it is the instance's Table that the app maintains.

#### Scenario: A hand-made Site becomes the app's

- **WHEN** an instance has a hand-made Site Table with 3 rows, a column
  "region" and a link from Employee, and an app declaring Site with columns
  "site_name" and "opened_on" is installed
- **THEN** Site belongs to the app and still holds the same 3 rows
- **AND** "opened_on" is added, "region" is kept as the instance's own column,
  and the link from Employee and the grants on Site still work

#### Scenario: A different label is shown, not refused

- **WHEN** the hand-made Site column "site_name" is labelled "Site Name" and
  the app declares it as "Name"
- **THEN** the install succeeds and the column is still labelled "Site Name"
- **AND** the catalog entry before the install and the activity log after it
  both say the label differs

#### Scenario: Another app's Table is refused

- **WHEN** an app declares Site and Site already belongs to another app
- **THEN** the install is refused, saying Site belongs to that app
- **AND** nothing of the app is left behind

#### Scenario: Deploying again changes nothing

- **WHEN** a deploy that adopted Site runs a second time
- **THEN** it reports the app already installed and Site is unchanged

## MODIFIED Requirements

### Requirement: Installing fresh and upgrading give the same tables

Installing a version of an app directly and upgrading to it from an earlier
version, one version at a time, SHALL give exactly the same tables, columns,
rules and access.

#### Normative details for the whole requirement

A Table the app took over from the instance is the one exception: it SHALL
also keep the columns and property values the instance gave it that the app
does not declare or declares differently, listed as differences. Every other
column, rule and access is the same by either route.

#### Scenario: Two routes, one result

- **WHEN** one instance installs version 0.3.0 of an app and another installs
  0.1.0 and upgrades to 0.2.0 and then 0.3.0
- **THEN** both have the same tables, columns, rules and access

#### Scenario: An adopted Table keeps what the instance added

- **WHEN** one instance installs an app that declares Site with nothing there
  before, and another installs it over a hand-made Site with an extra column
  "region"
- **THEN** both Site Tables have every column the app declares
- **AND** only the second also has "region", listed as the instance's own

### Requirement: Platform storage is explicit
Featherbase-owned relations and functions SHALL live in PostgreSQL schema
`featherbase`.

#### Normative details for the whole requirement

A fresh install SHALL create them there. Core logical identities
SHALL remain compatible and unqualified; an app's prefixed logical and
physical identities SHALL remain scoped to the app. A Table an app declares by
a plain name SHALL be stored as the instance's own Tables are, under that
name. Runtime and migration paths SHALL resolve physical relations
deterministically without pooled mutable `search_path` routing.
Security-definer functions SHALL restrict name resolution and explicitly address
their dependencies.

`public.site` SHALL remain an explicitly named pre-tenant host registry. It SHALL
NOT be treated as tenant data or moved into the core schema. Site data SHALL remain
isolated in its selected site schema.

#### Scenario: A fresh install uses the platform schema
- **WHEN** a fresh database runs the production migration command
- **THEN** every Featherbase-owned object is in the platform schema, and only the
  site registry is at `public.site`
