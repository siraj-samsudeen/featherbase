## 1. Web forms, the portal and web pages (#1470)

- [ ] 1.1 Tests first: the shared-destinations scenario without the portal; the three public addresses and the form and portal pages answer as addresses with nothing there; the lists of routes and reserved names stop naming them
- [ ] 1.2 Top-bar promises that used the portal as their page without a sidebar move to another such page
- [ ] 1.3 Remove the server code, the three public addresses and the form limit's environment variable
- [ ] 1.4 Remove the form and portal pages and their routes

## 2. The Helpdesk sample app

- [ ] 2.1 Check each promise its tests make about a kept feature is tested elsewhere; move a test only where it is the sole cover
- [ ] 2.2 Remove the app, its registration, its three scripts and its tests

## 3. The Tables

- [ ] 3.1 Test first, then a migration that drops the Web Form and Web Page Tables and every row that names them

## 4. Hand-off

- [ ] 4.1 Words and documents: the glossary's Portal entry, the deploy guide, the README
- [ ] 4.2 The owner checks both Tables are empty on production before the deploy
- [ ] 4.3 Archive
