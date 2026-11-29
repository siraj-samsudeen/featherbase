## ADDED Requirements

### Requirement: Every sidebar reads in Title Case

Every section title and row label in a sidebar SHALL read in Title Case, "and" as "&", the words an app's data gives
included (#1385).

#### Scenario: Words from the app's data

- **WHEN** an app gives a row named "Access request" in a section titled "ticket types"
- **THEN** its sidebar shows the row as "Access Request" under "Ticket Types"
