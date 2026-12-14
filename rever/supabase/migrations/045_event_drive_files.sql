-- 045: קבצים נוספים מהדרייב לאירוע (14.12). תוספת בלבד, אפשר להריץ שוב. לא מוחק ולא משנה נתונים קיימים.
-- event_plans.drive_files: JSON array של [{kind, url, title?}], kind = gantt | expenses | guests | suppliers | venues | other.
--   אירועים ישנים: גיליון נפרד לכל סוג (גנט משימות / טבלת הוצאות / רשימת מוזמנים / טבלת ספקים / השוואת אולמות).
--   gantt: מקור לגאנט כשאין לשונית "גאנט" בתיק האירוע. expenses / guests / suppliers: מיובאים (ממלא רק ריק).
--   הצוות עורך (לא GUARDED). לעולם לא יוצא לדף הזוג (לא ב-VIEW_PLAN_COLS ולא ב-clientView).
-- חזרה: אפשר להשאיר (הקוד הישן מתעלם). אם חייבים: alter table event_plans drop column drive_files;
alter table event_plans add column if not exists drive_files text;
