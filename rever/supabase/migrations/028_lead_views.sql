-- 028: תצוגות לידים משותפות לצוות (רשימת הלידים: "⭐ תצוגות"). JSON: [{id, name, filters, sort, columns, by}] (src/lib/leadFilters.ts).
-- תצוגה אישית נשמרת במכשיר (localStorage); "לשתף עם הצוות" כותב לכאן, ורק מנהל (הגדרות = מנהלים בלבד, Code.gs upsert_ מנקה את הערך).
-- תוספת בלבד.
alter table settings add column if not exists lead_views text;
