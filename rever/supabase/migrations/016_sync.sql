-- 016: סנכרון מצטבר. idempotent.
-- כל שורה נושאת sync_at (מתעדכן לבד בכל הוספה / שינוי), וכל מחיקה נרשמת ב-row_deletes.
-- הרענון של המסך (כל דקה / 15 שניות) מבקש רק מה שהשתנה מאז הפעם הקודמת, במקום את כל המסד.

create or replace function rever_touch_sync() returns trigger
language plpgsql set search_path = public as $$
begin
  new.sync_at := clock_timestamp();
  return new;
end $$;

create table if not exists row_deletes (
  tbl text not null,
  row_id text not null,
  at timestamptz not null default clock_timestamp()
);
create index if not exists row_deletes_at on row_deletes(at);
alter table row_deletes enable row level security;
revoke all on row_deletes from anon, authenticated;

create or replace function rever_log_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  insert into row_deletes(tbl, row_id) values (tg_table_name, old.id::text);
  return old;
end $$;

-- ניקוי: מחיקות בנות יותר מ-3 ימים (מסך שלא רוענן כל כך הרבה זמן טוען הכל מחדש)
create or replace function rever_gc_deletes() returns trigger
language plpgsql set search_path = public as $$
begin
  delete from row_deletes where at < now() - interval '3 days';
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['members','leads','activities','calendar_items','templates','payments','expenses','docs','settings','event_plans','suppliers','tasks','files','guests'] loop
    execute format('alter table %I add column if not exists sync_at timestamptz not null default clock_timestamp()', t);
    execute format('create index if not exists %I on %I(sync_at)', t || '_sync_at', t);
    execute format('drop trigger if exists rever_sync on %I', t);
    execute format('create trigger rever_sync before insert or update on %I for each row execute function rever_touch_sync()', t);
    execute format('drop trigger if exists rever_deleted on %I', t);
    execute format('create trigger rever_deleted after delete on %I for each row execute function rever_log_delete()', t);
    execute format('drop trigger if exists rever_deleted_gc on %I', t);
    execute format('create trigger rever_deleted_gc after delete on %I for each statement execute function rever_gc_deletes()', t);
  end loop;
end $$;

revoke all on function rever_touch_sync() from public, anon, authenticated;
revoke all on function rever_log_delete() from public, anon, authenticated;
revoke all on function rever_gc_deletes() from public, anon, authenticated;
