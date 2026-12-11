# Running an Instance

## Purpose

The person who runs a Featherbase instance gets a safe way to put new versions
live, a way to check an instance is healthy, protection against pointing the
wrong database or the wrong switches at the wrong instance, a small set of
commands for jobs done on the server itself, and a predictable way for the
server to say no. An "environment" is the kind of instance something is:
production, staging (a hosted trial), development or test. A "release" is
the step an operator runs when new code goes live.

## Requirements

### Requirement: One command starts an instance from nothing

A developer with a checkout, a running database server and the language tools
SHALL be able to start any instance by naming it, on Windows, macOS or Linux.
The command SHALL create what is missing, and SHALL be safe to run again.

#### Scenario: A new team member starts an instance

- **WHEN** the user names an instance on a machine that has never run it
- **THEN** the instance's apps are installed and its settings applied, and the
  user is told where to go and how to sign in

#### Scenario: A name that doesn't exist

- **WHEN** the user names an instance that doesn't exist
- **THEN** the command fails and lists the instances that do

#### Scenario: The database server is not running

- **WHEN** the database server can't be reached
- **THEN** the command says exactly that and how to fix it on the user's system

### Requirement: An app can be installed from the command line

The user SHALL be able to install an app from the command line. Installing one
that is already installed SHALL succeed and say so.

#### Scenario: Installing twice

- **WHEN** the user installs an app and then installs it again
- **THEN** the first installs it and the second says it is already installed

### Requirement: A release brings the database up to date

A release SHALL apply every database change that has not been applied yet,
and SHALL leave an instance that is already up to date as it was.

#### Scenario: Releasing an older instance keeps its data

- **WHEN** an operator releases a new version onto an instance last released
  some versions ago
- **THEN** its rows and permissions are all still there afterwards
- **AND** the instance is on the new version

#### Scenario: Releasing twice

- **WHEN** an operator releases again with nothing new to apply
- **THEN** nothing is applied a second time

### Requirement: A failed database change changes nothing

When a database change fails during a release, the instance SHALL be left as
it was before that change, and the next release SHALL carry on from the same
point.

#### Scenario: A change fails halfway

- **WHEN** a database change fails while the release is recording it
- **THEN** nothing it did remains
- **AND** the next release applies it once

### Requirement: Two releases at once do not collide

When two releases of the same instance start together, the second SHALL wait for the
first to finish, then find nothing left to do.

#### Scenario: A second release starts during the first

- **WHEN** a release starts while another release of the same database is
  still running
- **THEN** it waits, and applies nothing until the first has finished

### Requirement: A release checks what it can before changing anything

Before the first database change, a release SHALL check everything that does
not need the data and SHALL stop, naming the problem, if the instance must not
be released. Every check that passed is listed.

#### Scenario: The release does not say what it is

- **WHEN** an operator runs a release without saying which environment it is
- **THEN** the release stops and asks for the environment to be declared,
  rather than treating the instance as development

#### Scenario: A refusal comes before any change

- **WHEN** a production release finds a switch on that production must never
  have
- **THEN** the release stops and no database change has been applied

### Requirement: A release warns that system alerts would reach nobody

A release SHALL warn, and go ahead, when no System Manager other than the
built-in Administrator has an email address.

#### Scenario: Nobody to receive alerts

- **WHEN** a release finds no such System Manager
- **THEN** it prints a warning that system alerts will reach nobody
- **AND** the release still completes

### Requirement: A release stops a data feed that would break updates

On a Postgres version where this matters, a release SHALL refuse while a
data-replication feed would make every update to people's roles fail, and
SHALL say how to fix the feed.

#### Scenario: A feed that does not carry the new columns

- **WHEN** a release is about to give role records calculated columns while a
  replication feed copies them without those columns
- **THEN** the release stops before migrating and names the fix for that feed

### Requirement: A database remembers its environment

Each database SHALL record the environment it belongs to, and a server or
release of a different environment SHALL refuse to run against it, naming
both environments and the database but never its password. A brand-new
database is claimed by the first environment that migrates it.

#### Scenario: A test run pointed at production

- **WHEN** a process running as one environment is pointed at a database
  recorded as another
- **THEN** it refuses and names both environments

#### Scenario: A deliberate override

- **WHEN** the operator sets the break-glass override for this one run
- **THEN** the run goes ahead against the other environment's database

### Requirement: Sign-in shortcuts stay off outside development and trials

The server and the release SHALL refuse to start while a switch that signs
people in without proof is turned on in production: the test-mode password
shortcut, the mock Google sign-in and the one-link preview sign-in. The
test-mode shortcut and the preview link MAY run on a hosted trial (staging);
the mock Google sign-in runs only in development and test. A database recorded
as production never runs with test mode.

#### Scenario: Test mode on production

- **WHEN** an operator starts a production server with test mode switched on
- **THEN** it refuses to start and names the switch

#### Scenario: A trial instance

- **WHEN** an operator starts a staging server with test mode switched on
- **THEN** it starts

#### Scenario: Test mode against a production database

- **WHEN** a staging release has test mode on, but its database is recorded
  as production
- **THEN** the release refuses and names the database's label

### Requirement: A new production instance has no known password

A newly created production instance SHALL NOT have a password for the built-in
Administrator unless the operator supplied one, and an existing password SHALL
never be changed by a release or by seeding. A development or test instance
starts with an easy password so a checkout works at once.

#### Scenario: A fresh production instance

- **WHEN** an operator creates a production instance without choosing a password
- **THEN** the Administrator cannot sign in with a password
- **AND** the release warns that the first administrator still has to be set up

#### Scenario: A password already set

- **WHEN** a release or seed runs while the Administrator already has a password
- **THEN** that password is unchanged, even if the operator supplied another

### Requirement: An instance's web addresses are checked

An instance that lists its web addresses SHALL refuse to start, and a release
SHALL refuse, when the list is not valid. Each address must be a plain web
origin with no path, secure outside development and test, listed once. Each must open the
Admin screens or an app. Exactly one is marked for emailed links, and at least
one opens Admin.

#### Scenario: A plain http address in production

- **WHEN** a production instance lists an address that is not secure
- **THEN** it refuses to start and names the address

#### Scenario: No address used for emails

- **WHEN** the list marks no address, or two, for emailed links
- **THEN** the list is refused and the rule is named

### Requirement: Operator commands run when the server will not start

An operator on the server SHALL still be able to run the command-line tools
(setting a text setting, creating a person, listing tokens) while the server
or a release refuses for a missing variable, so the instance can be repaired
from inside.

#### Scenario: A required secret is missing

- **WHEN** a production instance is missing a required secret
- **THEN** the server and the release refuse
- **AND** the operator can still create a person and change a text setting from
  the command line

### Requirement: Rehearse an environment's start-up checks

An operator SHALL be able to run the server's start-up checks and the release
checks with a target environment's real settings, without starting the server
or changing anything, and read what each says.

#### Scenario: A production configuration that would refuse

- **WHEN** the operator rehearses with a switch on that production forbids
- **THEN** the rehearsal fails and names the switch

#### Scenario: A configuration that would start

- **WHEN** the operator rehearses a good configuration
- **THEN** it says the server will start and lists what the release checks passed

### Requirement: Send a test email from the server

An operator SHALL be able to send one test email through the configured
mail setup and be told whether it went out, without the recipient or
credentials appearing in the output.

#### Scenario: Mail works

- **WHEN** the operator sends a test email through a working mail server
- **THEN** the message is delivered and the command says so

#### Scenario: The mail server refuses

- **WHEN** the mail server refuses the message
- **THEN** the command fails and shows the server's reply with every address and
  the password hidden

### Requirement: The command line lists what it can do

Running the command line with no command or an unknown one SHALL list the
available commands, and an unknown command SHALL count as a failure.

#### Scenario: A mistyped command

- **WHEN** the operator types a command that does not exist
- **THEN** the available commands are listed and the command fails

### Requirement: A running server can be checked

The server SHALL answer a public check, without signing in, to say it is up,
that its database answers, which environment it is, and whether its database
is on the same machine.

#### Scenario: A healthy server

- **WHEN** anyone asks a running server whether it is up
- **THEN** it says it is, that the database answers, and which environment it runs as

### Requirement: A person who sends too many requests is slowed down

Each signed-in person SHALL have a limit on how many requests they can make in a short
window. Past it they SHALL be told to wait, and for how long, and other people
SHALL be unaffected. An administrator can give one person a different limit.

#### Scenario: Over the limit

- **WHEN** a person with a limit of three requests makes a fourth in the same window
- **THEN** they are told they sent too many and how many seconds to wait

#### Scenario: Someone else is unaffected

- **WHEN** one person has used up their limit
- **THEN** another person's requests in the same window still succeed

### Requirement: Every failure answers in one shape

Every refusal or failure from the server SHALL name a kind of error and a plain message, in the same
shape, including for pages that do not exist. A failure the server did not
expect SHALL say only that something went wrong.

#### Scenario: Something that does not exist

- **WHEN** a signed-in client asks for a page or row that does not exist
- **THEN** it is told it was not found, in the usual shape

#### Scenario: A bad request

- **WHEN** a client sends text that is not valid data, or a number where a
  number is needed
- **THEN** it is told the request was malformed rather than that the server failed

#### Scenario: A value that is wrong

- **WHEN** a save is refused because a value is wrong
- **THEN** the answer names the field and what is wrong with it

#### Scenario: An unexpected fault

- **WHEN** the server meets a fault it did not expect
- **THEN** the client is told only that an internal error occurred, never the detail

### Requirement: Only the instance's own web pages may call it from another site

The server SHALL let pages from the instance's configured web origins call it from a
browser on another origin, and SHALL give any other origin no permission to.

#### Scenario: An allowed origin

- **WHEN** a page from a configured origin calls the server
- **THEN** the browser is allowed to read the answer

#### Scenario: Any other origin

- **WHEN** a page from another origin calls the server
- **THEN** the browser is not given permission

### Requirement: Browser protections on every response

Every answer SHALL carry the standard browser protections: no guessing of file
types, no showing the page inside another site's frame, and no sending the
page address to other sites.

#### Scenario: Any response

- **WHEN** anyone requests any page from the server
- **THEN** the answer carries those protections

### Requirement: Open pages hear about changes as they happen

A signed-in page SHALL be told when a row it watches is created, changed or
deleted, and when something happens that is just for that person, so it can
refresh without being reloaded.

#### Scenario: Someone else saves a row

- **WHEN** one user saves a row and another user's page is watching that table
- **THEN** the other page is told that row changed

#### Scenario: A private notice

- **WHEN** something happens that is for one person only
- **THEN** only that person's pages are told

### Requirement: A page only hears about what its person may see

A page SHALL only be able to watch tables its person can read, and its own
personal notices. It SHALL only be told about rows its person can see now,
checked at the moment of each change.

#### Scenario: A table the person cannot read

- **WHEN** a user asks to watch a table they have no read permission on
- **THEN** the request is refused and nothing from that table reaches them

#### Scenario: Access removed while watching

- **WHEN** a user loses read permission, or has a row narrowed out of their reach, while their page is watching
- **THEN** their next update from it is not delivered

#### Scenario: Another person's notices

- **WHEN** a user asks to watch another person's personal notices
- **THEN** the request is refused

### Requirement: Only a signed-in page can listen

Live updates SHALL be offered only to a page whose person is signed in. A
sign-in key placed in the connection's web address SHALL NOT count.

#### Scenario: Connecting without signing in

- **WHEN** a page connects with no valid sign-in
- **THEN** the connection is closed as unauthorised and nothing is sent

### Requirement: Rehearse a release on a copy

An operator SHALL be able to try every pending database change on a copy of
an instance, with nothing kept afterwards, and read what each change reported.
The rehearsal SHALL run each change as the release would.

#### Scenario: A copy of an instance last released long ago

- **WHEN** the operator rehearses on a copy of an instance released many
  versions ago
- **THEN** each pending change runs and reports as it would in the release
- **AND** the copy is left exactly as it was

#### Scenario: A copy the release would refuse

- **WHEN** the operator rehearses on a database the release would refuse
- **THEN** the rehearsal refuses with the same reason the release would give

### Requirement: A rehearsal does not hold up a live instance

A rehearsal SHALL refuse a database that others are connected to unless the
operator says they mean it, and SHALL give up within seconds rather than wait
behind someone else's work.

#### Scenario: Pointing the rehearsal at the live instance by mistake

- **WHEN** the operator rehearses against a database the running server is
  connected to
- **THEN** the rehearsal refuses before it changes anything, and says it looks
  like a live instance rather than a copy

#### Scenario: A change that would have to wait

- **WHEN** someone else is using a table a pending change needs to alter
- **THEN** the rehearsal stops within a few seconds and names the change that
  could not get the table, instead of waiting

### Requirement: A preview deploy ends with its preview person, or fails

A deploy's pre-deploy step SHALL run the release and then the preview seed as one command, and SHALL fail the deploy when either fails. Where preview sign-in is configured, a deploy that succeeds SHALL leave the person the preview link names in place; where it is not configured, the seed SHALL create nothing.

#### Scenario: A preview deploy

- **WHEN** an operator deploys with the preview sign-in key and person set
- **THEN** the release runs, then the preview person and the demo Table are created, and the preview link signs in as that person

#### Scenario: The preview seed fails

- **WHEN** the release succeeds but the preview person cannot be created
- **THEN** the deploy fails, and the old version keeps serving

#### Scenario: Not a preview

- **WHEN** an operator deploys without the preview variables
- **THEN** the release runs and no preview person is created

### Requirement: A release warns when the configured Administrator password is not the live one

When the operator has set the Administrator password in the deployment settings, a release and its rehearsal SHALL warn, and go ahead, if that is not the Administrator's live password. Changing the setting never changes the live password, so the warning names the command that does. Neither password is ever shown.

#### Scenario: A half-done password rotation

- **WHEN** an operator changes the Administrator password setting but not the live password, and releases
- **THEN** the release warns that the setting is not the live password and names the command that changes it
- **AND** the release still completes, and neither password appears in its output

#### Scenario: The setting matches

- **WHEN** the setting holds the Administrator's live password
- **THEN** the release says they match and gives no warning

### Requirement: A new instance starts in one step

A release onto an empty database SHALL build the platform from one starting
point, and SHALL list only a few steps.

#### Scenario: Installing a new instance

- **WHEN** an operator releases onto an empty database
- **THEN** it has every table and starting record the platform needs, and the
  release lists only a few steps

### Requirement: A release refuses a database it did not install

A release SHALL refuse a database that has no record of Featherbase's changes
but already holds tables, before changing anything, and SHALL say to use a new
database.

#### Scenario: Pointing a release at someone else's database

- **WHEN** an operator releases onto a database that already holds tables but
  was never installed by Featherbase
- **THEN** the release stops, says to use a new database, and changes nothing

### Requirement: Start with only the platform

Starting a new instance without choosing any apps SHALL provide only
Featherbase. Example apps, client apps and test apps SHALL require an explicit choice.

#### Scenario: A fresh checkout opens only Featherbase

```gherkin
Given the user has a fresh checkout and an empty development instance
When the user starts Featherbase without choosing an instance or any apps
Then the user can sign in to Featherbase
And no example app, client app or test app is installed
And no client app or test app was built by the startup command
```

#### Scenario: Starting again keeps a chosen app

```gherkin
Given the user has explicitly installed Tasker on a development instance
When the user starts Featherbase again without choosing an instance or any apps
Then Tasker and its existing tasks are still installed
```

### Requirement: Discover the command line without prior knowledge

The command line SHALL introduce itself as Featherbase and show a small set of
plain-language starting actions before advanced administration. Help SHALL work
before a database is configured, and an unknown command SHALL fail with a useful next action.

#### Scenario: The user has not chosen a command

```gherkin
Given the user has installed the checkout dependencies but has not configured a database
When the user opens Featherbase command-line help
Then the user sees how to prepare an instance, start it and check its health
And each action explains what it does and what to run next
And help does not require a database connection
```

#### Scenario: A command is mistyped

```gherkin
Given the user has installed the checkout dependencies
When the user enters an unknown Featherbase command
Then the command fails and points to the relevant help
And no setup or installation is performed
```

### Requirement: Prepare a local instance deliberately

The user SHALL be able to prepare a platform-only local instance with one
repeatable command, with a clear summary of changes and the next action.

#### Scenario: Setup is safe to repeat

```gherkin
Given the user has prepared a local Featherbase instance
When the user runs the preparation command again
Then existing data and installed apps are preserved
And the user is told what changed and how to start the instance
```

### Requirement: Read a useful health report from the command line

The user SHALL be able to read setup readiness and operational health without
opening the browser. The command SHALL provide a machine-readable report and
fail when an operational fault or required setup prevents the intended use.

#### Scenario: A clean local instance needs no optional services

```gherkin
Given the user has a new local instance using built-in defaults
When the user checks its health from the command line
Then the report succeeds and says it is ready to explore
And optional configuration is reported separately from faults
```

#### Scenario: A real failure is actionable for a person or an agent

```gherkin
Given the user has a local instance with an enabled scheduled job whose last run failed
When the user requests a machine-readable command-line health report
Then the command fails and the report identifies the failed check and next action
And the report does not contain secret values
```

#### Scenario: Required hosted setup is not ready

```gherkin
Given the user has a hosted instance missing required notice recipients
When the user requests a machine-readable command-line health report
Then the command fails with a setup-readiness finding and the next action
And the missing setup is distinguished from an operational fault
```

### Requirement: Local instances keep separate uploads

Local commands SHALL keep each selected database's uploads separate. Existing shared uploads SHALL remain untouched when isolation is introduced.

#### Scenario: Two local instances have different uploads

```gherkin
Given the user has two disposable local reset instances with different uploads
When the user confirms resetting the first local instance
Then only the first instance's database and isolated uploads are removed
And the other instance and legacy shared uploads remain unchanged
And the user is told to prepare the instance separately
```

### Requirement: Reset requires deliberate local development selection

Reset SHALL require explicit confirmation and a local database recorded as development. It SHALL refuse connected processes or ambiguous upload ownership without killing a process or deleting data. Without confirmation it SHALL describe the selected database, storage location and file count, then fail without changes.

#### Scenario: Preview before confirming

```gherkin
Given the user has two disposable local reset instances with different uploads
When the user previews resetting the first local instance
Then the reset describes the first instance's database and upload count without changing either instance
```

#### Scenario: Unsafe targets remain untouched

```gherkin
Given the user has two disposable local reset instances with different uploads
When the user attempts reset with unsafe target selections
Then every unsafe reset is refused without changing either instance
```

### Requirement: A deploy waits out long work by itself

A deploy SHALL keep trying to start for about ten minutes while the live server is busy, and SHALL say what it is doing at each try. Between tries, the live server SHALL be left free to answer people. If it still cannot start, the deploy SHALL fail with nothing changed.

#### Scenario: A long copy is running when the deploy starts

- **WHEN** the user deploys while a long copy is being applied
- **THEN** the deploy reports each try, and starts once the copy has finished

#### Scenario: The server stays busy for the whole wait

- **WHEN** the live server is still busy after about ten minutes
- **THEN** the deploy fails, says nothing changed, and the old version keeps serving

### Requirement: A code-only fix reaches production without a new version

A deploy SHALL take an app's changed code under the same version on production as on dev, when what
the app declares (its tables, roles and grants) is unchanged. A change to what it declares SHALL
still need a new version.

#### Scenario: Production takes a fixed screen under the same version

```gherkin
Given production runs version 1 of an app
When a deploy ships version 1 with one of its files changed
Then production runs the changed files, still as version 1
```

#### Scenario: Production still refuses a changed declaration under the same version

```gherkin
Given production runs version 1 of an app
When a deploy ships version 1 with a changed declaration
Then the deploy is refused and asks for a new version
```

### Requirement: Apps and instances can be checked from their files alone

A developer SHALL be able to check every app and every instance under a folder with one
command that needs no database and runs no app code. An app SHALL be read exactly as installing
reads it. An instance's apps, settings file and linked Tables SHALL be checked, and so SHALL
what one app says about another's Tables. What the files alone cannot settle SHALL be listed
and SHALL NOT fail the check.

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
