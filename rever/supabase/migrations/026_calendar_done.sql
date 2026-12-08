-- 025: "✓ הושלם" לפריט ביומן (משימות / תזכורות), גם לפריט שהגיע מיומן Google בקריאה בלבד.
-- נשמר רק במערכת: לא שדה של גוגל, הסנכרון לא קורא ולא כותב אותו (itemBody / fromEvent), ולכן לא נדרס.
-- נקבע רק דרך הפעולה cal_done ב-Code.gs (כל עובד). תוספת בלבד.
alter table calendar_items add column if not exists done_at timestamptz;
