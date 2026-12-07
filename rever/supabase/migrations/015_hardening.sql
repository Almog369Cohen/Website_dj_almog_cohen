-- 015: הקשחה (סבב יועצים). idempotent. כל פונקציה עם search_path קבוע (לא תלוי במי שקורא)
alter function rever_hit(text, integer) set search_path = public;
