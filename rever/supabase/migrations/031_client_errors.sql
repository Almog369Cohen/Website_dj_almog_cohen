-- 031: שגיאות מהדפדפן (window.onerror / unhandledrejection) → rever-api, פעולה client_error. תוספות בלבד, אפשר להריץ שוב.
-- בלי מידע אישי: רק הודעה, stack (עד 2KB), נתיב (בלי פרמטרים), גרסה ודפדפן. טלפונים / מיילים / אסימונים מוחלפים לפני השמירה.
-- אין גישה מהדפדפן (RLS בלי מדיניות): רק השרת כותב, ומנהל רואה בהגדרות ("שגיאות אחרונות"). נשמר 30 יום.

create table if not exists client_errors (
  id bigserial primary key,
  at timestamptz not null default now(),
  message text not null,
  stack text,
  route text,
  version text,
  ua text
);
create index if not exists client_errors_at on client_errors(at);
alter table client_errors enable row level security;
revoke all on client_errors from anon, authenticated;

-- שמירה 30 יום: כל הוספה מנקה את הישנות
create or replace function rever_client_errors_gc() returns trigger language plpgsql set search_path = public as $$
begin
  delete from client_errors where at < now() - interval '30 days';
  return null;
end $$;
create or replace trigger rever_client_errors_gc after insert on client_errors for each statement execute function rever_client_errors_gc();
revoke all on function rever_client_errors_gc() from public, anon, authenticated;
