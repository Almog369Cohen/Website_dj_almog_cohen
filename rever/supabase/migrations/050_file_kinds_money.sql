-- 16.12 (אלמוג): סוגי מסמך חדשים + שיוך מסמך לכמה מקומות באירוע (שורות בכספים / תשלומים), links = "m:id,p:id".
-- גם מתקן פער ישן: הקוד מאפשר "receipt" (קבלה) אבל המסד דחה אותו.
-- גיבוי לפני: אין שינוי בשורות קיימות (רק אילוץ ועמודה חדשה).
-- חזרה:
--   alter table files drop constraint files_kind_check;
--   alter table files add constraint files_kind_check check (kind in ('contract','quote','other'));
--   alter table files drop column links;
alter table files drop constraint if exists files_kind_check;
alter table files add constraint files_kind_check check (kind in ('contract','transfer','service','quote','receipt','other'));
alter table files add column if not exists links text;
