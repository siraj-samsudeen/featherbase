-- #1470: web forms, the portal and web pages are removed. Nothing reads the Web Form and Web Page
-- Tables any more, so they are dropped with their rows. The owner checks both are empty on
-- production before the deploy.
--
-- What points at either Table goes the way it does when a Table is deleted in the Admin
-- (deleteTable in table-engine.ts): a row that links to the Table is deleted, and a link to a row
-- of any Table only forgets which Table it named. History (system-written Tables) keeps the name.
delete from featherbase.file where ref_table in ('Web Form', 'Web Page');
do $$
declare
  p record;
  naive text;
  rel regclass;
begin
  for p in
    select cd.column_name, td.name, td.physical_schema, td.physical_relation,
      exists (select 1 from featherbase.column_def l
              where l.parent = cd.parent and l.table_column = cd.column_name) as any_table_link
    from featherbase.column_def cd
    join featherbase.table_def td on td.name = cd.parent
    where cd.column_type = 'Reference' and cd.reference_table = 'Table'
      and cd.parent not in ('Web Form', 'Web Page')
      and td.kind <> 'settings' and td.data_source is null and not td.system_written
  loop
    naive := lower(regexp_replace(p.name, '\s+', '_', 'g'));
    rel := to_regclass(case
      when p.physical_schema is not null and p.physical_relation is not null
        then format('%I.%I', p.physical_schema, p.physical_relation)
      else format('featherbase.%I', case naive when 'table' then 'table_def' when 'column' then 'column_def' else naive end)
    end);
    -- A view stores nothing of its own.
    continue when rel is null or (select relkind from pg_class where oid = rel) <> 'r';
    if p.any_table_link then
      execute format('update %s set %I = null where %I in (''Web Form'', ''Web Page'')', rel, p.column_name, p.column_name);
    else
      execute format('delete from %s where %I in (''Web Form'', ''Web Page'')', rel, p.column_name);
    end if;
  end loop;
end $$;

-- The system home page had a Website card holding only these two Tables. A Website card left with
-- no link goes; one that holds anything else stays.
delete from featherbase.home_page_link card
where card.type = 'Card Break' and card.label = 'Website'
  and not exists (
    select 1 from featherbase.home_page_link link
    where link.parent = card.parent and link.type <> 'Card Break' and link.position > card.position
      and link.position < coalesce((
        select min(next.position) from featherbase.home_page_link next
        where next.parent = card.parent and next.type = 'Card Break' and next.position > card.position
      ), 2147483647));

delete from featherbase.column_def where parent in ('Web Form', 'Web Page');
delete from featherbase.table_view_default where ref_table in ('Web Form', 'Web Page');
delete from featherbase.table_def where name in ('Web Form', 'Web Page');
drop table if exists featherbase.web_form;
drop table if exists featherbase.web_page;
