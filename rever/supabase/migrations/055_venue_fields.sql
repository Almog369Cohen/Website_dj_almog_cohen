-- 055: אולמות בקטלוג הספקים (סעיף 56; לשונית "אולמות" בקובץ "פורמט קבוע - טבלת אולמות וספקים - REVER", 77 אולמות).
-- עמודות בגיליון: שם הלוקיישן / איזור / מיקום / כמויות אנשים / איש קשר אולם / לינק לוואטסאפ\טלפון / לינק לתמונות / מחיר לראש /
--   הגברה תאורה / בר מזיגה / מה כלול בנוסף / מפיק בקליק / עמלה / הערות / תאריכים פנויים / לינק למנהל מכירות / סוג לוקיישן.
-- קיימים כבר: שם, אזור (region), איש קשר, טלפון, לינק (social_url), הערות. חדשים:
--   location (מיקום), location_type (סוג לוקיישן), capacity (כמויות אנשים, טקסט: "200–600"),
--   venue_info (JSON: הגברה ותאורה, בר מזיגה, מה כלול בנוסף, תאריכים פנויים, לינק למנהל מכירות),
--   price_per_head / commission / click_producer: פנימיים, רק עם הרשאת מחירים (CATALOG_PRIVATE).
-- תוספת בלבד, אפשר להריץ שוב. סדר: לפני העלאת השרת. חזרה: קודם להחזיר את הקוד, ואז להסיר את העמודות.
alter table suppliers add column if not exists location text;
alter table suppliers add column if not exists location_type text;
alter table suppliers add column if not exists capacity text;
alter table suppliers add column if not exists venue_info text;
alter table suppliers add column if not exists price_per_head numeric;
alter table suppliers add column if not exists commission text;
alter table suppliers add column if not exists click_producer text;
