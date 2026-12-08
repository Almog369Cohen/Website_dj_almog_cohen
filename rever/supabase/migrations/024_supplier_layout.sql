-- 024: תצוגת ספקים לזוג (דף הלקוח /e). 4 תצוגות: cards / list / timeline / domains (src/lib/supplierView.ts).
-- event_plans.supplier_layout = הבחירה לאירוע (ריק = ברירת המחדל). settings.supplier_layout = ברירת המחדל ("כרטיסים" אם ריק).
-- רק מנהל (role = admin) משנה: נבדק בשרת (Code.gs upsert_, וגם ב-rever_patch דרך ה-Edge שמריץ את upsert_ לפני כל פעולה).
-- שעת הגעה ומיקום של ספק נשמרים בתוך event_plans.suppliers (JSON: arrival_time, arrival_note): בלי עמודה חדשה.
-- תוספת בלבד: בלי drop ובלי שינוי בנתונים קיימים.

alter table event_plans add column if not exists supplier_layout text;
alter table settings add column if not exists supplier_layout text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'event_plans_supplier_layout_check') then
    alter table event_plans add constraint event_plans_supplier_layout_check
      check (supplier_layout is null or supplier_layout in ('', 'cards', 'list', 'timeline', 'domains'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'settings_supplier_layout_check') then
    alter table settings add constraint settings_supplier_layout_check
      check (supplier_layout is null or supplier_layout in ('', 'cards', 'list', 'timeline', 'domains'));
  end if;
end $$;
