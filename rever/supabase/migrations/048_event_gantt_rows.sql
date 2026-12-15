-- 048: "📊 גאנט האירוע" נערך ברבר (אלמוג, 15.12). תוספת בלבד, אפשר להריץ שוב. לא מוחק ולא משנה נתונים קיימים.
-- event_plans.gantt_rows: שורות הגאנט של האירוע (JSON: [{id, title, status, due|offset, dueText, who, couple, note, kind, key, seen, deleted_at}]).
--   נערך מהמסך בשמירה הרגילה של כרטיס האירוע (פעולות לפי שורה, rever_patch), עם עדכון חי והיסטוריה. Code.gs מנקה כל שמירה.
--   סנכרון השיטס (rever-gcal, קריאה בלבד) רק מוסיף שורות חדשות וממלא שדות שאף אחד לא ערך ברבר (supabase/functions/_shared/ganttRows.ts).
--   הזוג רואה רק שורות "לזוג" (שם, סטטוס, תאריך). event_plans.gantt נשאר העותק של השיטס (מה נקרא, מתי, שגיאה).
-- בלי המיגרציה: הקוד החדש של rever-api ו-rever-gcal לא נטען (העמודה חסרה). להריץ לפני הפריסה.
-- חזרה: אפשר להשאיר (הקוד הישן מתעלם). אם חייבים: alter table event_plans drop column gantt_rows;
alter table event_plans add column if not exists gantt_rows text;
