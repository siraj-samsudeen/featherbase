# Table addresses

## MODIFIED Requirements

### Requirement: Table destinations retain their context

Generated Table destinations SHALL retain filters, initial values for new rows, and view selections without changing their values. Print, map and settings destinations SHALL use the same Table spelling while retaining canonical Table and row identity.

#### Scenario: Shared destinations retain the selected work

```gherkin
Given the user manages a Table named Route Probe with a row called Stock review
When the user follows filtered, new-row, print and map destinations for Route Probe
Then the destinations retain their selected work and unchanged row identity
And the settings destination still opens System Settings by its real name
```
