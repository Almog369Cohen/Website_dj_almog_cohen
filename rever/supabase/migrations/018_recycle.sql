-- 018: סל מחזור ללידים. idempotent.
-- מחיקה של ליד (מהארכיון) ואיחוד של ליד כפול כבר לא מוחקים: הליד נשאר כמו שהוא 30 יום, מוסתר מכולם,
-- ומנהל יכול לשחזר (כולל ביטול איחוד: מה שעבר ממנו חוזר). אחרי 30 יום נמחק לצמיתות.
alter table leads add column if not exists deleted_at timestamptz;
alter table leads add column if not exists deleted_by text;
alter table leads add column if not exists merged_into text;   -- אוחד לתוך הליד הזה
alter table leads add column if not exists merge_moved text;   -- JSON {טבלה: [מזהים]} של מה שעבר באיחוד
create index if not exists leads_deleted_at on leads(deleted_at) where deleted_at is not null;
