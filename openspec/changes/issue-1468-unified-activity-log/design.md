## Decisions

### One middleware writes the record; no route does

Access Log is written by the routes that call `logAccess`, which is how an app read and a refused save came to be missed. The Request Log is written by one middleware ahead of every other, after the call's answer is known. A route added later is covered without knowing the log exists.

Rejected: widening Access Log and calling it from more routes. Its rows written inside a transaction vanish with a refused save, and View as, purge and rename read it for what it means today.

### The record is written after the call, outside its transaction, and waited for

A refused save rolls its transaction back; the record is inserted afterwards on its own, so it stays. The insert is awaited before the answer leaves, so a record is never lost to a restart between the answer and the write.

Rejected: writing after the answer, unawaited, or in batches. It saves the insert's time on the call (measured in #1468) at the cost of losing the records nearest a crash, which are the ones most wanted.

A record that cannot be written is reported on the server's log and dropped: recording a call never fails the call.

### Plain text columns, not Reference columns

A Reference column anywhere stops its target being deleted. The log names every person and nearly every Table, so Reference columns here would stop them all being deleted. It keeps ids and the name as it was, as Access Log and Activity Log do.

### The page's id is a header the server only keeps

The page sends `X-Featherbase-Started-From` (an id it makes per click, key press that submits, or page opening) and `X-Featherbase-Page`. The server stores them and trusts them for nothing: who made the call comes from the session alone. Each call also gets the server's own id, answered in `X-Request-Id`. A call an MCP tool makes carries the outer `/mcp` call's id.

Rejected: the browser's Referer. The instance answers `Referrer-Policy: no-referrer`, and loosening a security header for this was not worth it.

### Clicks that cause no call are the browser's word, kept in the same log

A Cancel, an alert opening and a tab whose data is loaded never reach the server, so only the page can report them. The owner accepted the browser's report as a record (29-Nov-2026). The page reports clicks on buttons, links and tabs in batches; each becomes a row of kind `click` in the Request Log, sharing its id with the calls it caused. The session says who; the page's claim about who is ignored. A control is named by its label on the page and a field by its label, never its value.

Rejected: a separate table for page-reported clicks. One timeline is the point; the kind tells the browser's word from the server's.

Whether a call is "background" is a rule of thumb in the page: no action by the person and no call of theirs ending in the last two seconds, or thirty seconds since they acted. It can misplace a slow chain's late call; it never changes who made the call.

### Reads in full, bounded by retention

A sample cannot answer "did this person open this row". Every call is recorded; a daily job removes reads and job runs that succeeded after 30 days and everything else after 400 days. The health ping and the page's own batch of viewed pages (already User Event) are not recorded.

```mermaid
flowchart LR
  Page[Page: click id + page] -->|headers| MW[Request Log middleware]
  Agent[Agent via /mcp] --> MW
  MW --> Auth[Sign-in / token check] --> Route[Route] --> Save[Save path, in its transaction]
  Auth -. who .-> Notes[(request notes)]
  Save -. Table, row .-> Notes
  Route -->|answer| MW
  Notes --> MW
  MW -->|one insert, after the answer is known| Log[(Request Log)]
  Jobs[Job run] --> Log
  Purge[Daily purge job] --> Log
  Admin[System Manager: the Admin's list] --> Log
```
