-- #1468: one record of every server call a person causes. One row per call to /api, /mcp, a private file or an app
-- delivery, written by the server when the call ends and outside the call's own transaction, so a refused save
-- (rolled back) still leaves its row: who, what, the result and the message they saw. Job runs write a row too.
-- Plain text columns, not Reference columns: a row here must never stop a person, a Table or a row being deleted.
-- Never holds a request body, a query string, a token, or anything typed into a field. System Managers only (no grants); nobody edits it.
create table if not exists featherbase.request_log (
  row_id character varying(140) not null primary key,
  created_by character varying(140) default 'Administrator' not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  updated_by character varying(140) default 'Administrator' not null,
  submission_status text default 'draft' not null,
  "position" integer default 0 not null,
  started_at timestamp with time zone default now() not null,
  person character varying(140),
  person_name character varying(140),
  viewing_as character varying(140),
  viewing_as_name character varying(140),
  key_label character varying(140),
  kind text not null,
  outcome text not null,
  ref_table character varying(140),
  ref_row character varying(140),
  operation character varying(280),
  message text,
  error_type character varying(140),
  http_status integer,
  duration_ms integer,
  method character varying(16),
  path text,
  started_from character varying(64),
  started_by text,
  started_label character varying(200),
  page text
);
alter table featherbase.request_log enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'featherbase' and tablename = 'request_log' and policyname = 'fc_select') then
    create policy fc_select on featherbase.request_log for select using (featherbase.fc_has_read('Request Log'::text));
  end if;
end $$;
-- The searches the Admin's list makes: by time, by person, by Table and row, and by the click a call started from.
create index if not exists request_log_started on featherbase.request_log (started_at);
create index if not exists request_log_person on featherbase.request_log (person, started_at);
create index if not exists request_log_row on featherbase.request_log (ref_table, ref_row, started_at) where ref_table is not null;
create index if not exists request_log_started_from on featherbase.request_log (started_from) where started_from is not null;

insert into featherbase.table_def ("name", "module", "kind", "is_submittable", "id_pattern", "title_column", "sort_column", "sort_order", "track_changes", "description", "custom", "system", "created_by", "updated_by", "submission_status", "position", "label", "system_written", "decides_scope")
values ('Request Log', 'Core', 'table', false, 'hash', null, 'started_at', 'desc', false,
        'Every server call a person, an access token or a job causes: who, what, the result and the message they saw. A refused save is here too. Written by the server; nobody edits it.',
        false, true, 'Administrator', 'Administrator', 'draft', 0, 'Request Log', true, false)
on conflict ("name") do nothing;

insert into featherbase.column_def ("row_id", "parent", "position", "column_name", "label", "column_type", "choices", "choice_labels", "reqd", "unique", "read_only", "hidden", "in_list_view", "tier", "parenttype", "parentfield", "custom", "description")
select gen_random_uuid()::text, 'Request Log', c.position, c.column_name, c.label, c.column_type, c.choices, c.choice_labels::jsonb, false, false, true, false, c.in_list_view, 'basic', 'Table', 'columns', false, c.description
from (values
  (1, 'started_at', 'When', 'Datetime', null, null, true, 'When the server received the call.'),
  (2, 'person_name', 'Person', 'Data', null, null, true, 'The name, when the call was made, of the person or service account who made it. While viewing as someone, the tester.'),
  (3, 'kind', 'Kind', 'Choice', E'read\nsave\ndelete\naction\napp_read\napp_action\nsign_in\nmcp\njob\nclick',
      '{"read": "Read", "save": "Save", "delete": "Delete", "action": "Action", "app_read": "App read", "app_action": "App action", "sign_in": "Sign-in", "mcp": "MCP", "job": "Job", "click": "Click"}', true, 'Click: a click on a button, a link or a tab, as the page reported it. Every other kind is a call the server answered.'),
  (4, 'ref_table', 'Table', 'Data', null, null, true, 'The Table the call read or changed.'),
  (5, 'ref_row', 'Row', 'Data', null, null, true, 'The id of the row the call read or changed.'),
  (6, 'operation', 'Operation', 'Data', null, null, true, 'The app read, the action or the job, by name.'),
  (7, 'outcome', 'Result', 'Choice', E'ok\nrefused\nerror', '{"ok": "OK", "refused": "Refused", "error": "Error"}', true, 'Refused: the server said no (a rule, a permission, a sign-in). Error: the server failed.'),
  (8, 'message', 'Message', 'Text', null, null, true, 'What the person was told when the call was refused or failed.'),
  (9, 'error_type', 'Error Type', 'Data', null, null, false, null),
  (10, 'http_status', 'HTTP Status', 'Int', null, null, false, null),
  (11, 'duration_ms', 'Took (ms)', 'Int', null, null, false, null),
  (12, 'person', 'Person Id', 'Data', null, null, false, 'The id of the person or service account.'),
  (13, 'viewing_as_name', 'Viewing As', 'Data', null, null, false, 'The person a tester was viewing as when they made the call.'),
  (14, 'viewing_as', 'Viewing As Id', 'Data', null, null, false, null),
  (15, 'key_label', 'Access Token', 'Data', null, null, false, 'The label of the access token, when an agent or an integration made the call.'),
  (16, 'method', 'Method', 'Data', null, null, false, null),
  (17, 'path', 'Path', 'Data', null, null, false, 'The address called, without its query string.'),
  (18, 'started_from', 'Started From', 'Data', null, null, false, 'The id the page gave the click or page opening that caused the call. Calls sharing it came from one click. For a call an MCP tool made, the id of the MCP call.'),
  (19, 'page', 'Page', 'Data', null, null, false, 'The page the call came from.'),
  (20, 'started_by', 'Started By', 'Choice', E'click\nkey\ntyping\nhover\npage\nback\nbackground',
      '{"click": "Click", "key": "Key press", "typing": "Typing", "hover": "Hover", "page": "Page opening", "back": "Back or forward", "background": "Background"}', true,
      'What the person did that caused the call, as the page said. Background: the page asked by itself; nobody did anything.'),
  (21, 'started_label', 'Started On', 'Data', null, null, true, 'The button, link, tab or field the person used, by its name on the page. Never what was typed.')
) as c(position, column_name, label, column_type, choices, choice_labels, in_list_view, description)
where not exists (select 1 from featherbase.column_def d where d.parent = 'Request Log' and d.column_name = c.column_name);

insert into featherbase.scheduled_job ("row_id", "created_by", "updated_by", "submission_status", "position", "method", "title", "cadence", "enabled", "description", "problem_alert_queued")
values ('purge_request_log', 'Administrator', 'Administrator', 'draft', 0, 'purge_request_log', 'Purge The Request Log', 'daily', true,
        'Removes Request Log rows past their time: reads and job runs that succeeded after 30 days, everything else (saves, actions, sign-ins, refusals, errors) after 400 days.', false)
on conflict ("row_id") do nothing;
