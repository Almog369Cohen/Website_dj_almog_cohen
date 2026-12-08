-- 028: קטלוג הספקים "pro max" (/suppliers). תוספות בלבד (בלי drop ובלי שינוי בנתונים קיימים), אפשר להריץ שוב.
-- region / contact_name: לכל הצוות. price_min / price_max: רק מי שרואה מחירים (CATALOG_PRIVATE ב-Code.gs וב-access.ts: לא נשלח ולא נשמר לאחרים).
-- created_at: קובע השרת כשספק נוסף (ספקים קיימים נשארים בלי תאריך, ומופיעים בסוף "נוספו לאחרונה").
-- merged_into / merge_moved: "איחוד ספקים" (Code.gs supplier_merge / supplier_unmerge, מנהלים בלבד). merge_moved לא נשלח למסכים.
-- סוגי ספקים חדשים (video, flowers, makeup, transport) נשמרים בעמודת category הקיימת (text, בלי בדיקת ערך).

alter table suppliers add column if not exists contact_name text;
alter table suppliers add column if not exists region text;
alter table suppliers add column if not exists price_min numeric;
alter table suppliers add column if not exists price_max numeric;
alter table suppliers add column if not exists created_at timestamptz;
alter table suppliers add column if not exists merged_into text;
alter table suppliers add column if not exists merge_moved text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'suppliers_price_check') then
    alter table suppliers add constraint suppliers_price_check
      check ((price_min is null or price_min >= 0) and (price_max is null or price_max >= 0));
  end if;
end $$;
