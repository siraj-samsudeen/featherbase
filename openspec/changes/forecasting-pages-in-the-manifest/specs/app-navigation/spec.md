## ADDED Requirements

### Requirement: Forecasting's pages are declared sidebar rows
Forecasting SHALL declare in its manifest the sidebar rows that everyone using it sees. A row whose reader is decided
by the org chart or by a platform role, not by one of the app's own roles, SHALL stay a row given at run time.

#### Scenario: A member sees the declared rows

- **WHEN** a Forecasting member opens the command bar on another page of Featherbase
- **THEN** it lists Forecasting's review pages, and no Changes, Approvals or Reasons
