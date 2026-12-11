# app-navigation Specification

## Purpose
People move between the applications they can access and Featherbase through
consistent navigation, while keeping each application's own work and selection
state intact.

## Requirements

### Requirement: Change applications from the shared navigation

The user SHALL change between accessible applications and Featherbase through the existing application-name dropdown on both Tasker and Dash, without a separate administration control or duplicate platform link. Unavailable applications and destinations the user cannot access SHALL NOT be offered.

#### Scenario: Featherbase is a destination alongside the applications

```gherkin
Given the user can open Featherbase, Tasker and Dash
When the user chooses Featherbase from Tasker's application name
Then Featherbase opens
And no separate administration control is offered on Tasker
```

#### Scenario: A reader sees only accessible destinations

```gherkin
Given the user can open Tasker and Dash but cannot open Featherbase
When the user opens the application choices in Dash
Then Tasker and Dash are offered
But Featherbase is not offered
```

### Requirement: Applications share app-focused navigation

Tasker and Dash SHALL each use one app-focused sidebar with Featherbase's shared navigation presentation rather than competing platform menus. Tasker SHALL retain its task views, counts and project navigation; Dash SHALL retain its store selection alongside the application choice and its report destination in the shared navigation.

#### Scenario: Tasker keeps its project work

```gherkin
Given the user can open Tasker and Dash but cannot open Featherbase
And Tasker has a project named September stock review with two tasks
When the user opens September stock review through the shared navigation
Then the project's two tasks are shown
And the shared navigation identifies September stock review as current
```

#### Scenario: Dash keeps the selected store

```gherkin
Given the user can open Tasker and Dash but cannot open Featherbase
And the user has selected Lakeside in Dash
When the user opens the report through the shared navigation
Then Lakeside remains selected
And Dash shows the report state for Lakeside
```

### Requirement: Every page shares one sidebar chrome

Featherbase Admin, the account pages and every app SHALL share one chrome, the sidebar, with no top bar beside it on a wide window. Its top SHALL hold the application switcher and its foot the account. Every sidebar SHALL collapse to a rail of its icons by its own control or `Ctrl+B` / `Cmd+B`, never while the user types in a field, remembered per person in that browser across applications. At phone width it SHALL be a drawer opened from a slim header holding only its menu button.

#### Scenario: The sidebar collapses the same way in every application

```gherkin
Given the user can open Tasker and Dash but cannot open Featherbase
When the user presses Ctrl+B in Tasker
Then Tasker's navigation shows only its icons
When the user opens Dash
Then Dash's navigation shows only its icons too
When the user expands the sidebar from the sidebar itself
Then Dash's navigation is shown in full
```

#### Scenario: Typing keeps the shortcut for the field

```gherkin
Given the user can open Tasker and Dash but cannot open Featherbase
When the user presses Ctrl+B while typing in Tasker's search
Then Tasker's navigation stays shown
```

#### Scenario: The account pages carry the application switcher

```gherkin
Given the user can open Tasker and Dash but cannot open Featherbase
When the user opens Sign-in methods from Dash's account menu
Then the application name shows Dash
And Tasker is offered beside it
```

### Requirement: An address nothing answers says so

An address the server cannot open as an app SHALL lead to the shared page that
says nothing is available there. Signed in, it is the message in the white
panel of the person's own frame; signed out, the page alone. The address is
repeated as text only. That an app is turned off is said only to someone who
could use it; signed out, or without access, nothing tells whether an app
exists. The page offers one way forward (#1328).

#### Scenario: A mistyped address

- **WHEN** an administrator opens `/equipment/`
- **THEN** the page reads "Nothing Is Available at /equipment/" with "Go to Featherbase", in the sidebar's frame

#### Scenario: An app that is turned off

- **WHEN** an administrator opens a turned-off app's address
- **THEN** the page reads "<App> Is Turned Off" and asks them to ask their System Manager

#### Scenario: Signed out

- **WHEN** someone signed out opens a turned-off app's address
- **THEN** the page reads "Nothing Is Available at" that address, with no frame, exactly as for an address no app has

### Requirement: Every page offers Search or Command

Every signed-in page with a sidebar, the Admin's and every app's, SHALL offer the same Search or Command field at the top of its sidebar, opened by the same ⌘K / Ctrl+K (never with Shift, which is View As). The command bar SHALL offer only what the viewer can open: someone who cannot use the Admin finds their apps, the apps' tabs and their account pages, and no Table, record or Admin page (#1385).

#### Scenario: An app's page

- **WHEN** someone who can use the Admin presses Ctrl+K on an app's page and types a Table's name
- **THEN** the command bar opens and lists that Table

#### Scenario: Someone who cannot use the Admin

- **WHEN** someone who can open only an app searches the command bar for that app
- **THEN** it lists the app and their account pages, and no Table or Admin page

#### Scenario: View As keeps its key

- **WHEN** someone presses Ctrl+Shift+K
- **THEN** the command bar stays closed

### Requirement: Every sidebar carries the platform's defaults

The Admin's sidebar, the account pages' and every app's SHALL carry the platform's defaults, in an app drawn by the platform below the app's own rows, each opening by address. No app SHALL hide them. Everyone signed in SHALL get Recently Opened and Frequent. Only someone who can use the Admin SHALL get the bell and Saved Views; for anyone else the page SHALL ask for neither (#1385, #1549).

#### Scenario: Recently Opened on an app's page

- **WHEN** someone who can use the Admin opens a Table, then an app's page
- **THEN** the app's sidebar lists that Table under Recently Opened, and choosing it loads the Table's page

#### Scenario: No defaults without the Admin

- **WHEN** someone who can open only an app opens its page
- **THEN** its sidebar has no bell and no Saved Views, and the page asks for neither

#### Scenario: Recently Opened without the Admin

- **WHEN** someone who can open only an app opens one of its pages that a sidebar row names
- **THEN** the app's sidebar lists that page under Recently Opened

### Requirement: An app gives its sidebar rows as data

An app SHALL give its own sidebar rows as data, never markup: fixed sections in its manifest's `sidebar`, and
changing rows through one runtime call. The platform SHALL draw both above its defaults, as it draws the Admin's own
groups, marking the open row. A row named after a platform piece, or going to another site, SHALL never be drawn, and
nothing an app puts inside the sidebar element SHALL be drawn (#1385).

#### Scenario: Declared rows open under the app

- **WHEN** an app's manifest declares a row whose address is `#jobs`
- **THEN** its sidebar shows that row, linking to `#jobs` on the app's own page

#### Scenario: Rows given at run time

- **WHEN** an app's page gives a row with a count of 12 and names it the open one
- **THEN** its sidebar shows the row with 12 beside it, marked as the open page, and in the rail the count is a badge on its icon

#### Scenario: A section that folds

- **WHEN** an app gives a section with its own icon, and the sidebar is collapsed to a rail
- **THEN** the section is that one icon, whose menu lists its rows

#### Scenario: A copy of a default piece

- **WHEN** an app's manifest names a row Recently Opened
- **THEN** Featherbase refuses the app when it is found, saying the row is one of the platform's own pieces

### Requirement: Every sidebar reads in Title Case

Every section title and row label in a sidebar SHALL read in Title Case, "and" as "&", the words an app's data gives
included (#1385).

#### Scenario: Words from the app's data

- **WHEN** an app gives a row named "Access request" in a section titled "ticket types"
- **THEN** its sidebar shows the row as "Access Request" under "Ticket Types"

### Requirement: The command bar opens pages inside an app

The command bar SHALL list each row an app declares in its sidebar, its nested rows too, as a page of that app,
for anyone who can open the app, on every page. On an app's page it SHALL also list the rows that app gives its
sidebar there. Choosing one SHALL open that page of the app (#1385).

#### Scenario: A declared page from anywhere

- **WHEN** someone who can open Tasker types "My Work" in the command bar on another app's page
- **THEN** it lists "Tasker — My Work", and choosing it opens Tasker's My Work page

#### Scenario: A row the app's page gives

- **WHEN** someone on Tasker's page types the name of a project Tasker lists in its sidebar
- **THEN** the command bar lists that project's page, and choosing it opens the project in Tasker

### Requirement: A declared sidebar row can be for some roles

A row an app declares in its sidebar MAY name some of the app's own roles. Only someone holding one of them SHALL
see it, in the sidebar and in the command bar. A row naming a role that is not the app's own SHALL be refused when
the app is found (#1385).

#### Scenario: A row for leads

- **WHEN** an app declares a Team Board row for its Lead role, and a member without that role opens the app
- **THEN** the member's sidebar and command bar have no Team Board, and a lead's have it

### Requirement: The sidebar holds still between apps

Moving from one Featherbase page to another (an app, another app, the Admin) SHALL be a cross-page view transition
in which the sidebar keeps its place. The next page's sidebar SHALL draw what the tab last showed before the server
answers, and signing out SHALL forget it (#1385).

#### Scenario: Switching apps on a slow connection

- **WHEN** someone moves from Tickets to Tasker and the server is slow to answer
- **THEN** Tasker's sidebar shows their account and Tasker's rows from the tab's memory at once

### Requirement: The open row and counts read quietly

On an app's page the open row SHALL wear the app's own colour. A count of zero SHALL not be drawn. An item with
more than eight nested rows SHALL show the first eight and the open one, then Show More (#1385).

#### Scenario: Fifty projects

- **WHEN** Tasker lists twelve projects under Projects
- **THEN** the sidebar shows eight, and Show 4 More shows the rest

### Requirement: An app's pages are recent places

On an app's page the platform SHALL record the page the app's open sidebar rows name, with nothing declared by the app: the rows' words, the app's title and the row's address. Its identity SHALL be the app and those words, so it stays one entry when the app rewrites the row's address. A page no sidebar row names SHALL NOT be recorded. Recently Opened, Frequent and the command bar SHALL offer it like any other place (#1549).

#### Scenario: An app's page is recorded

- **WHEN** someone opens an app page that the app's sidebar row "Notes" names
- **THEN** Recently Opened lists Notes, and choosing it opens that page in that app

#### Scenario: Several open rows

- **WHEN** someone opens an app page on which two sidebar rows are open, "All Tickets" and the type "Backfill"
- **THEN** Recently Opened lists one place, "All Tickets · Backfill", which opens that page

#### Scenario: Frequent counts an app's page

- **WHEN** someone has opened an app's page twice and five other places since
- **THEN** Frequent lists the page

#### Scenario: A page no sidebar row names

- **WHEN** someone opens an app page that no sidebar row names
- **THEN** nothing is added to Recently Opened

### Requirement: A record opened inside an app is a recent place

A click on a record link that opens on the app's own page SHALL record that record, under the identity the Admin gives it. A record SHALL have one entry, which reopens where the record was last opened. A record link that opens the Admin or another site SHALL be left to where it goes. A record the server titles for no one SHALL be listed under the name its link showed (#1549).

#### Scenario: A record opened inside an app

- **WHEN** someone clicks a record link that opens the record on the app's own page
- **THEN** Recently Opened lists the record by its title, and choosing it opens the app's page for it

#### Scenario: A record only the app shows

- **WHEN** someone clicks the link of a record that only the app lets them read
- **THEN** Recently Opened lists it under the name the link showed

#### Scenario: One entry per record

- **WHEN** someone opens a record in the Admin, then clicks its link inside an app
- **THEN** Recently Opened has one entry for the record, which opens the app's page for it

### Requirement: A recent place is offered only where the person may open it

Recently Opened, Frequent and the command bar's recents SHALL offer an Admin address only to someone who can use the Admin, and an app's page or record only while the person can still open that app. A place the person may no longer open SHALL drop out, never shown as a dead link (#1549).

#### Scenario: Only places the person may open

- **WHEN** someone who cannot use the Admin has an Admin address and a page of an app they can no longer open in their history
- **THEN** Recently Opened and the command bar list neither, only the app pages and records they may open
