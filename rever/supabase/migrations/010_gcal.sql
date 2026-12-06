-- 010: סנכרון דו-כיווני עם יומן Google (הפונקציה rever-gcal). idempotent: אפשר להריץ שוב.

-- פריטי יומן: מאיפה הגיעו (system / google), אירוע של יום שלם, ומתי נערכו לאחרונה (להתנגשות: המאוחר גובר)
alter table calendar_items add column if not exists source text;
alter table calendar_items add column if not exists all_day boolean;
alter table calendar_items add column if not exists updated_at text;

-- סודות של השרת בלבד (refresh token של Google, מוצפן ב-AES-GCM עם מפתח שנגזר מ-SECRET). אף פעם לא נשלח לדפדפן
create table if not exists app_secrets (
  key text primary key,
  value text not null,
  updated timestamptz not null default now()
);

-- מיפוי: פריט במערכת (item:<id> / lead:<id> לתאריך חתונה) ↔ אירוע ב-Google.
-- etag = הגרסה האחרונה שראינו / כתבנו (אותו etag = הד של עצמנו, לא כותבים חזרה). local_hash = התוכן האחרון שסונכרן
create table if not exists gcal_map (
  key text primary key,
  cal text not null,
  gcal_id text not null,
  etag text,
  local_hash text,
  updated timestamptz not null default now(),
  unique (cal, gcal_id)
);

-- נעילה קצרה: סנכרון אחד בכל פעם (כל 5 דקות + "סנכרן עכשיו")
create table if not exists app_locks (
  key text primary key,
  until timestamptz not null
);
create or replace function rever_try_lock(p_key text, p_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare got text;
begin
  insert into app_locks(key, until) values (p_key, now() + make_interval(secs => p_seconds))
  on conflict (key) do update set until = excluded.until where app_locks.until < now()
  returning key into got;
  return got is not null;
end $$;
create or replace function rever_unlock(p_key text)
returns void language sql security definer set search_path = public as $$ delete from app_locks where key = p_key $$;

do $$
declare t text; p record;
begin
  foreach t in array array['app_secrets','gcal_map','app_locks'] loop
    execute format('alter table %I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on %I', p.policyname, t);
    end loop;
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;
revoke all on function rever_try_lock(text, integer) from public, anon, authenticated;
revoke all on function rever_unlock(text) from public, anon, authenticated;

-- סנכרון כל 5 דקות (מריצים ידנית פעם אחת, אחרי שמגדירים את הסוד GCAL_CRON_SECRET בפונקציה ובכספת). ראו docs/GOOGLE-CALENDAR.md:
--   create extension if not exists pg_cron; create extension if not exists pg_net;
--   select vault.create_secret('<אותו ערך כמו GCAL_CRON_SECRET>', 'rever_gcal_cron');
--   select cron.schedule('rever-gcal-sync', '*/5 * * * *', $$
--     select net.http_post(url := 'https://<project-ref>.supabase.co/functions/v1/rever-gcal/cron',
--       headers := jsonb_build_object('x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'rever_gcal_cron')))
--   $$);
