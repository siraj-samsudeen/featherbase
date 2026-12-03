-- Who was given access from the Waiting for access page, and what: one row
-- per approve that gave something. The request itself goes once its person
-- can open the app, so this is the record a System Manager reads afterwards
-- (the Approved tab): the person, the app, what the app said about them then
-- (their job, site and section), the roles and app access given, anything
-- the app refused, who approved it and when.
create table if not exists featherbase.access_approval (
  row_id character varying(140) not null primary key,
  created_by character varying(140) default 'Administrator' not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  updated_by character varying(140) default 'Administrator' not null,
  submission_status text default 'draft' not null,
  "position" integer default 0 not null,
  person character varying(140) not null,
  email character varying(140),
  app character varying(140) not null,
  app_name character varying(140) not null,
  about text,
  roles_given text,
  access_given text,
  refused text,
  opens boolean default false not null,
  approved_by character varying(140) not null,
  approved_at timestamp with time zone default now() not null
);
create index if not exists access_approval_approved_at on featherbase.access_approval (approved_at desc);
alter table featherbase.access_approval enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'featherbase' and tablename = 'access_approval' and policyname = 'fc_select') then
    create policy fc_select on featherbase.access_approval for select using (featherbase.fc_has_read('Access Approval'::text));
  end if;
end $$;

insert into featherbase.table_def ("name", "module", "kind", "is_submittable", "id_pattern", "title_column", "sort_column", "sort_order", "track_changes", "description", "custom", "system", "created_by", "updated_by", "submission_status", "position", "label", "system_written", "decides_scope")
values ('Access Approval', 'Core', 'table', false, 'hash', 'person', 'approved_at', 'desc', false,
        'Someone given access from the Waiting for access page: what was given, who gave it and when.',
        false, true, 'Administrator', 'Administrator', 'draft', 0, null, true, false)
on conflict ("name") do nothing;

insert into featherbase.column_def ("row_id", "parent", "position", "column_name", "label", "column_type", "reference_table", "choices", "reqd", "unique", "read_only", "hidden", "in_list_view", "tier", "parenttype", "parentfield", "custom", "description")
select gen_random_uuid()::text, 'Access Approval', c.position, c.column_name, c.label, c.column_type, c.reference_table, null, c.reqd, false, true, c.hidden, c.in_list_view, 'basic', 'Table', 'columns', false, c.description
from (values
  (0, 'approved_at', 'Approved on', 'Datetime', null, true, false, true, null),
  (1, 'person', 'Person', 'Reference', 'Person', true, false, true, null),
  (2, 'email', 'Email', 'Data', null, false, true, false, null),
  (3, 'app', 'App', 'Data', null, true, false, true, 'The app they asked for, as its name read.'),
  (4, 'app_name', 'App id', 'Data', null, true, true, false, null),
  (5, 'about', 'Job, site and section', 'Text', null, false, false, true, 'What the apps said about them when they were approved.'),
  (6, 'roles_given', 'Roles given', 'Text', null, false, false, true, null),
  (7, 'access_given', 'Access given', 'Text', null, false, false, true, 'What each app gave, such as Dash reports and bundles.'),
  (8, 'refused', 'Refused', 'Text', null, false, false, false, 'Anything an app would not give, and why.'),
  (9, 'opens', 'Opens the app', 'Check', null, false, false, false, 'Whether, once approved, they could open the app they asked for.'),
  (10, 'approved_by', 'Approved by', 'Reference', 'Person', true, false, true, null)
) as c(position, column_name, label, column_type, reference_table, reqd, hidden, in_list_view, description)
where not exists (select 1 from featherbase.column_def d where d.parent = 'Access Approval' and d.column_name = c.column_name);
