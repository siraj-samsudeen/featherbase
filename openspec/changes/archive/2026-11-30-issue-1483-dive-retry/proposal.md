## Why

A report's Dive can stall inside its own embedded client: the warehouse finishes a query and the Dive never asks for the next one, so it never says it is ready. After the deadline the page says the report couldn't open, and people press Try Again several times, because a fresh attempt usually opens (#1483). Nobody can count how often this happens.

## What Changes

- Past the first deadline the page tries once more by itself, with a fresh session and frame, still saying it is opening. Only when the retry's deadline passes too does it say the report couldn't open, with Try Again.
- A Dive that says it is ready after that still takes over, as before.
- Each timeout is told to the server, naming the report and the attempt (1, or 2 for the automatic retry), and so is what the retry came to: opened, or failed twice. Each is logged (`dash_dive_timed_out`, `dash_dive_retry_outcome`) and has its Request Log row naming the report.

## Capabilities

### New Capabilities

### Modified Capabilities

- `dash-reports`: a Dive that stalls is tried once more before the report says it couldn't open.

## Impact

- Dash 0.13.53 (step `dive_retry`, no Table change): three reads the page sends (`dive_timed_out`, `dive_retry_opened`, `dive_retry_failed`); the page's loader retries once.
