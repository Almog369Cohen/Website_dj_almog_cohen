-- 009: מפתחות לחיבור ה-AI (ChatGPT דרך rever-mcp). idempotent: אפשר להריץ שוב.
-- נשמר רק hash (sha256) של המפתח: המפתח עצמו מוצג פעם אחת למנהל שיצר אותו, ולא נשמר בשום מקום.
-- pin_ver: גרסת הקוד האישי של העובד כשהמפתח נוצר. החלפת קוד = המפתח מפסיק לעבוד.
-- נגיש רק לשרת (service role): בלי גישה ל-anon / authenticated.
create table if not exists ai_keys (
  id text primary key,
  member_id text not null references members(id) on delete cascade,
  hash text not null unique,
  pin_ver integer not null default 0,
  label text,
  created timestamptz not null default now(),
  created_by text,
  last_used timestamptz,
  revoked timestamptz
);
create index if not exists ai_keys_member_idx on ai_keys(member_id);
alter table ai_keys enable row level security;
revoke all on ai_keys from anon, authenticated;
