-- #1469: Act as. A View as session is either for looking or for acting; an
-- acting one belongs to an act session, which outlives it so its changes can
-- be listed and undone later. Internal, like view_as_session: no Table
-- metadata, never read or written through the generic Table paths.
alter table featherbase.view_as_session add column if not exists acting boolean default false not null;
alter table featherbase.view_as_session add column if not exists act_session text;

-- One row per Act as session, from its start to its end, across switches.
create table if not exists featherbase.act_as_session (
  id text primary key,
  tester text not null,
  started_at timestamp with time zone default now() not null,
  ended_at timestamp with time zone,
  undone_at timestamp with time zone,
  undone_by text
);

-- One row per row changed while acting, in order, written in the change's own
-- transaction: who really did it, as whom, and the row before and after.
create table if not exists featherbase.act_as_change (
  id bigint generated always as identity primary key,
  session text not null references featherbase.act_as_session (id),
  tester text not null,
  person text not null,
  ref_table text not null,
  ref_name text not null,
  kind text not null check (kind in ('created', 'changed', 'deleted')),
  before jsonb,
  after jsonb,
  -- The columns the person could read, and the row's title if among them: all the session's list shows.
  shown jsonb default '[]'::jsonb not null,
  title text,
  created_at timestamp with time zone default clock_timestamp() not null,
  -- Set when Undo put this change back, or says why it could not.
  undone_at timestamp with time zone,
  skipped text
);
create index if not exists act_as_change_row on featherbase.act_as_change using btree (ref_table, ref_name);
create index if not exists act_as_change_session on featherbase.act_as_change using btree (session, id);
