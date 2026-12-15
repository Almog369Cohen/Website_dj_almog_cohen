-- 047: גאנט + משימות צוות ברשימה אחת (15.12). תוספת בלבד, אפשר להריץ שוב. לא מוחק ולא משנה נתונים קיימים.
-- tasks.archived_at: "🗄️ לארכיון" במקום מחיקה (עם "ביטול"). משימה בארכיון מוסתרת מכל הרשימות, אפשר לשחזר,
--   וסנכרון הגאנט מהשיטס לא מחזיר אותה (ganttTasks.ts).
-- tasks.sort_order: סדר ידני בתוך קבוצה ברשימת "גאנט ומשימות" (↑ / ↓). ריק = לפי תאריך ואז הסדר בשיטס.
-- הקישור בין שורת גאנט למשימה (מפתח השורה, מה שהשיטס אמר בפעם האחרונה) נשמר ב-event_plans.gantt (JSON, רק השרת כותב).
-- חזרה: אפשר להשאיר (הקוד הישן מתעלם). אם חייבים: alter table tasks drop column archived_at, drop column sort_order;
alter table tasks add column if not exists archived_at timestamptz;
alter table tasks add column if not exists sort_order integer;
create index if not exists tasks_lead on tasks(lead_id);

-- משימה שנוצרה מהגאנט בשרת (מזהה gantt:<אירוע>:…, נוצר על ידי "📊 גאנט"): שומרת את who (שורה "ע"י הזוג" = couple:
-- בכרטיס, לא ביומן ולא ב"שלי"). אותה פונקציה כמו ב-023, עם החריג הזה בלבד. בלי המיגרציה: המשימה נוצרת כמשימת הפקה רגילה.
create or replace function rever_task_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('rever.tpl', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    -- שחזור (גיבוי / ביטול) של שורה עקבית מותר; כל דבר אחר הוא משימה רגילה
    if new.template_id is not null and new.id is distinct from 'tpl:' || coalesce(new.lead_id, '') || ':' || new.template_id then
      new.template_id := null; new.due_manual := false;
    end if;
    if new.template_id is null and not (new.id like 'gantt:' || coalesce(new.lead_id, '') || ':%' and new.created_by = '📊 גאנט') then new.who := null; end if;
    return new;
  end if;
  new.template_id := old.template_id;
  new.who := old.who;
  if old.template_id is not null and new.due is distinct from old.due then new.due_manual := true;
  elsif old.template_id is null then new.due_manual := false;
  else new.due_manual := old.due_manual or coalesce(new.due_manual, false); end if;
  return new;
end $$;
