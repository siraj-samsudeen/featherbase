# Dash Reports

## MODIFIED Requirements

### Requirement: Every report opened is recorded
Each time a reader opens a report, Dash SHALL record it once in the Access Log, whichever report it is, naming the report, so that who looked at which report, and when, can be answered. A report that is refused, or whose Dive can't open, SHALL NOT be recorded as opened. Every request for a report's Dive, opened, failed or refused, SHALL name the report in the Request Log and in the log kept for whoever runs Dash.

#### Scenario: A Team Leader opens two reports

- **WHEN** a Team Leader opens the sales report, then the vendor report
- **THEN** the Access Log shows two openings by them, one naming each report

#### Scenario: A whole-stores report refused

- **WHEN** the same Team Leader opens the whole-stores report from its address
- **THEN** nothing is added to the Access Log, and the Request Log names the whole-stores report
