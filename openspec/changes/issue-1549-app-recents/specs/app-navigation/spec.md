## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: An app's pages are recent places

On an app's page the platform SHALL record the page the person opens, with nothing declared by the app. A page that one of the app's sidebar rows names SHALL be recorded as a page: the row's words, the app's title and the row's address. A page no sidebar row names SHALL NOT be recorded. Recently Opened, Frequent and the command bar SHALL offer it like any other place, on every page (#1549).

#### Scenario: An app's page is recorded

- **WHEN** someone opens an app page that the app's sidebar row "Notes" names
- **THEN** Recently Opened lists Notes, and choosing it opens that page in that app

#### Scenario: Frequent counts an app's page

- **WHEN** someone has opened an app's page twice and five other places since
- **THEN** Frequent lists the page

#### Scenario: A page no sidebar row names

- **WHEN** someone opens an app page that no sidebar row names
- **THEN** nothing is added to Recently Opened

### Requirement: A record opened inside an app is a recent place

A click on a record link that opens on the app's own page SHALL record that record, under the identity the Admin gives it. A record SHALL have one entry, which reopens where the record was last opened. A record link that opens the Admin or another site SHALL be left to where it goes (#1549).

#### Scenario: A record opened inside an app

- **WHEN** someone clicks a record link that opens the record on the app's own page
- **THEN** Recently Opened lists the record by its title, and choosing it opens the app's page for it

#### Scenario: One entry per record

- **WHEN** someone opens a record in the Admin, then clicks its link inside an app
- **THEN** Recently Opened has one entry for the record, which opens the app's page for it
