# Dash Reports

## ADDED Requirements

### Requirement: A Dive that stalls is tried once more
When a Dive doesn't say it is ready in time, Dash SHALL first try once more by itself, with a fresh Dive, still showing the report as opening, and say it couldn't open only when that try runs out of time too. A Dive that says it is ready after that SHALL still take over. Each time a Dive runs out of time, and whether the second try opened it, SHALL be recorded for whoever runs Dash, naming the report.

#### Scenario: A Dive that stalls opens on the second try

- **WHEN** a Team Leader opens the sales report and its Dive never says it is ready, then the second try's Dive does
- **THEN** the page shows the report as opening throughout, never says it couldn't open, and the timeout and the second try opening it are recorded

#### Scenario: A Dive that stalls twice

- **WHEN** the second try's Dive never says it is ready either
- **THEN** the page says the report couldn't open and offers to try again, and both timeouts are recorded
