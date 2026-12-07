-- 017: כל בקשה נשמרת בטרנזקציה אחת. idempotent.
-- עד עכשיו השרת שמר שינוי אחרי שינוי (איחוד לידים = עשרות בקשות). נפילה באמצע השאירה חצי:
-- היסטוריה שעברה וליד שלא נמחק, חצי מהמוזמנים. כאן: הכל או כלום, ובקריאה אחת למסד.
-- הסדר זהה ל-persist.ts: 1. עדכונים עם "השווה והחלף" 2. שורות חדשות לפי סדר הטבלאות 3. שאר העדכונים 4. מחיקות בסדר הפוך.
-- "מישהו שינה בינתיים" = שגיאה RV409 עם "cas:<טבלה>:<שדות>" (השרת טוען מחדש ומנסה שוב). כל שגיאה אחרת מבטלת את הכל.

create or replace function rever_apply(p_changes jsonb, p_order text[]) returns integer
language plpgsql security invoker set search_path = public as $$
declare
  c jsonb;
  t text;
  sets text;
  conds text;
  grp record;
  n integer;
  total integer := 0;
  i integer;
begin
  if jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception 'rever_apply: changes must be an array' using errcode = '22023';
  end if;
  -- רק טבלאות שהשרת מכיר (שמות מוכנסים לשאילתה עם %I, אבל גם ככה: רשימה סגורה)
  for c in select e from jsonb_array_elements(p_changes) e loop
    if not ((c->>'table') = any(p_order)) or (c->>'op') not in ('insert', 'update', 'delete') then
      raise exception 'rever_apply: bad change %', left(c::text, 80) using errcode = '22023';
    end if;
  end loop;

  -- 1. עדכונים עם תנאי: אם השורה כבר לא במצב שציפינו לו, עוצרים לפני כל כתיבה (והכל מתבטל)
  for c in select e from jsonb_array_elements(p_changes) e where e->>'op' = 'update' and e ? 'expect' loop
    t := c->>'table';
    select string_agg(format('%I = r.%I', k, k), ', ') into sets from jsonb_object_keys(c->'values') as x(k);
    select string_agg(format('t.%I is not distinct from w.%I', k, k), ' and ') into conds from jsonb_object_keys(c->'expect') as x(k);
    execute format('update %I t set %s from jsonb_populate_record(null::%I, $1) r, jsonb_populate_record(null::%I, $2) w where t.id::text = $3 and %s', t, sets, t, t, coalesce(conds, 'true'))
      using c->'values', c->'expect', c->>'id';
    get diagnostics n = row_count;
    if n = 0 then
      raise exception 'cas:%:%', t, (select string_agg(k, ',') from jsonb_object_keys(c->'expect') as x(k)) using errcode = 'RV409';
    end if;
    total := total + n;
  end loop;

  -- 2. שורות חדשות: לפי סדר הטבלאות (ליד לפני ההיסטוריה שלו), שאילתה אחת לכל קבוצת עמודות
  foreach t in array p_order loop
    for grp in
      select (select string_agg(format('%I', k), ', ' order by k) from jsonb_object_keys(e->'values') as x(k)) as cols, jsonb_agg(e->'values') as rows
      from jsonb_array_elements(p_changes) e
      where e->>'op' = 'insert' and e->>'table' = t
      group by 1
    loop
      begin
        execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', t, grp.cols, grp.cols, t) using grp.rows;
      exception when unique_violation then
        -- שורה שמישהו אחר יצר בדיוק עכשיו: התנגשות (המסך שולח שוב וזה הופך לעדכון)
        raise exception 'cas:%:id', t using errcode = 'RV409';
      end;
      get diagnostics n = row_count;
      total := total + n;
    end loop;
  end loop;

  -- 3. שאר העדכונים: רק העמודות שהשתנו
  for c in select e from jsonb_array_elements(p_changes) e where e->>'op' = 'update' and not (e ? 'expect') loop
    t := c->>'table';
    select string_agg(format('%I = r.%I', k, k), ', ') into sets from jsonb_object_keys(c->'values') as x(k);
    if sets is null then continue; end if;
    execute format('update %I t set %s from jsonb_populate_record(null::%I, $1) r where t.id::text = $2', t, sets, t) using c->'values', c->>'id';
    get diagnostics n = row_count;
    total := total + n;
  end loop;

  -- 4. מחיקות: בסדר הפוך (היסטוריה לפני הליד)
  -- רק טבלאות שיש בהן מחיקות (טבלה בלי עמודת id, למשל intake_seen, לא נגעת)
  for i in reverse coalesce(array_length(p_order, 1), 0) .. 1 loop
    t := p_order[i];
    if not exists (select 1 from jsonb_array_elements(p_changes) e where e->>'op' = 'delete' and e->>'table' = t) then continue; end if;
    execute format('delete from %I where id::text = any($1)', t)
      using array(select e->>'id' from jsonb_array_elements(p_changes) e where e->>'op' = 'delete' and e->>'table' = t);
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total;
end $$;

revoke all on function rever_apply(jsonb, text[]) from public, anon, authenticated;
