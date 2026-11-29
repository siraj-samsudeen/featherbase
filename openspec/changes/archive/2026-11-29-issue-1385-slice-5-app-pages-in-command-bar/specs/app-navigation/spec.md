## ADDED Requirements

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
