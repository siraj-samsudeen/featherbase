## Why

When a person opens a Dash report, or retries one, the Access Log and the Request Log say a Dive session was asked for but not which report (#1482). Whoever runs Dash can't tell which report people open, or which one they keep retrying.

## What Changes

- The Access Log row of a report opened names the report's key, in its existing reference column.
- The Request Log row of each Dive session read names the report (`dash.report` and its key) in its existing Table and row columns, whether the session opened, failed or was refused.
- The server log events of a Dive session opened, failed or refused carry the report key.
- Platform: an app read may name the record it opened when it records a view (`recordView({ record })`), and the row of one of the app's own Tables it is about, for the Request Log (`noteRecord`). No new column.

## Capabilities

### New Capabilities

### Modified Capabilities

- `dash-reports`: every report opened is recorded, naming the report.

## Impact

- Platform: `recordView` takes `{ record }`; app reads get `noteRecord`. No migration.
- Dash: the two Dive session reads name the report in both logs and in their log events.
