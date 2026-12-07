-- 015: הקשחה (סבב יועצים). idempotent. כל פונקציה עם search_path קבוע (לא תלוי במי שקורא)
alter function rever_hit(text, integer) set search_path = public;

-- מחיקות: "מצבה" לכל שורה שנמחקה (משימות, יומן, ספקים בקטלוג, תשלומים, מוזמנים), כדי ששמירה ישנה מתור לא מכשיר אחר לא תחזיר אותה. 90 יום
create table if not exists tombstones (
  id text primary key,  -- "<table>:<row id>"
  tbl text not null,
  row_id text not null,
  at timestamptz not null default now(),
  by text
);
create index if not exists tombstones_at on tombstones(at);
alter table tombstones enable row level security;
revoke all on tombstones from anon, authenticated;

-- "התנתקות מכל המכשירים": גרסת התחברות לכל עובד (כל אסימון נושא אותה; העלאה = כולם מנותקים)
alter table members add column if not exists tok_ver integer not null default 0;

-- מונה בלי להעלות (טעויות קוד מאותה רשת)
create or replace function rever_peek(p_key text) returns integer
language sql security invoker set search_path = public as $$ select coalesce((select n from rate_hits where key = p_key), 0) $$;
revoke all on function rever_peek(text) from public, anon, authenticated;
