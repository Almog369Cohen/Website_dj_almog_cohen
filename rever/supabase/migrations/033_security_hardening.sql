-- 033: הקשחה (ביקורת אבטחה 09.12). תוספות / הרשאות בלבד, אפשר להריץ שוב.
-- כל פונקציות rever_* רצות רק מהשרת (service_role) או כטריגרים: אין סיבה ש-anon / authenticated יקראו להן דרך /rest/v1/rpc.
-- טריגרים ממשיכים לרוץ (הרשאת EXECUTE נבדקת ביצירת הטריגר, לא בהפעלה).
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'rever\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
-- search_path קבוע (advisor 0011)
alter function public.rever_check_key(jsonb) set search_path = public;
alter function public.rever_default_task_template() set search_path = public;
alter function public.rever_empty_json(text) set search_path = public;
alter function public.rever_try_jsonb(text) set search_path = public;
-- ברירת מחדל לפונקציות עתידיות בסכמה public: בלי EXECUTE לציבור
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
