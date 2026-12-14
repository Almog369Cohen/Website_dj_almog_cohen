-- 044: גאנט האירוע מתיק האירוע בשיטס (אפיון ג, 14.12). תוספת בלבד, אפשר להריץ שוב. לא מוחק ולא משנה נתונים קיימים.
-- event_plans.gantt: עותק לתצוגה של לשונית "גאנט" (JSON: {at, items:[{title,status,due,note,couple}], tab, error}).
--   נכתב רק בשרת (rever-gcal, קריאה בלבד מהשיטס). שמירה מהמסך לא משנה אותו (GUARDED ב-Code.gs).
-- event_plans.gantt_at: מתי נקרא לאחרונה מהשיטס.
-- חזרה: אפשר להשאיר (הקוד הישן מתעלם מהעמודות). אם חייבים: alter table event_plans drop column gantt, drop column gantt_at;
alter table event_plans add column if not exists gantt text;
alter table event_plans add column if not exists gantt_at timestamptz;
