-- 021: כפילות של אירוע Google בלתי אפשרית ברמת המסד. idempotent.
-- gcal_map כבר ייחודי על (יומן, מזהה אירוע) מאז 010: כל אירוע בגוגל ממופה לכל היותר פעם אחת.
-- כאן: כל אירוע בגוגל מקושר לכל היותר לפריט אחד ביומן המערכת (calendar_items.gcal_id).
-- (פריט שהגיע מגוגל מקבל מזהה שנגזר מיומן + אירוע, כך שגם המפתח הראשי שלו ייחודי לפי היומן.)
-- לפני הייחודיות: ריק → null, ובדיקת כפילויות קיימות. אם יש, המיגרציה עוצרת עם פירוט (לא מוחקת כלום לבד).

update calendar_items set gcal_id = null where gcal_id = '';

do $$
declare n integer; sample text;
begin
  select count(*) into n from (select gcal_id from calendar_items where gcal_id is not null group by gcal_id having count(*) > 1) d;
  if n > 0 then
    select string_agg(x, ' | ') into sample from (
      select gcal_id || ': ' || string_agg(id, ', ') as x from calendar_items where gcal_id is not null group by gcal_id having count(*) > 1 limit 20
    ) s;
    raise exception 'rever 021: % כפילויות ב-calendar_items.gcal_id. לטפל ידנית ואז להריץ שוב: %', n, sample;
  end if;
end $$;

-- לא חלקי (null מותר כמה פעמים): כך גם upsert עם on conflict (gcal_id) עובד מ-PostgREST
create unique index if not exists calendar_items_gcal_id_key on calendar_items(gcal_id);
-- חיפוש מיפוי לפי מזהה אירוע (ריצת שינויים: רק האירועים שהשתנו בגוגל)
create index if not exists gcal_map_gcal_id on gcal_map(gcal_id);
