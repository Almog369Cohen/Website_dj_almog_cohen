-- 040b: תבנית "משימות הזוג" לפי סוג אירוע (settings.client_task_template).
-- JSON: { wedding, mitzva, generic } → { base: [...], suggest: [...] } (src/lib/tasks.ts: sanitizeClientTaskTemplate).
-- ריק = הרשימות שבקוד. רק מנהל שומר (הגדרות = מנהלים בלבד; Code.gs upsert_ מנקה את הערך).
-- תוספת בלבד ואידמפוטנטית: אם מיגרציה 040 (תבניות לכל אירוע) כבר הוסיפה את העמודה, זה לא עושה כלום.
alter table settings add column if not exists client_task_template text;
