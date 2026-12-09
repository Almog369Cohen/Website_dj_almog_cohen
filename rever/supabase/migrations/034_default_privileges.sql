-- 034: טבלאות / רצפים / פונקציות עתידיים בסכמה public: בלי הרשאות ל-anon / authenticated כברירת מחדל (ביקורת אבטחה 09.12).
-- כך מיגרציה עתידית ששוכחת enable row level security לא חושפת טבלה דרך /rest/v1. הכל עובר רק דרך השרת (service_role).
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, public;
alter default privileges for role postgres in schema public grant all on tables to service_role;
alter default privileges for role postgres in schema public grant all on sequences to service_role;
alter default privileges for role postgres in schema public grant execute on functions to service_role;
