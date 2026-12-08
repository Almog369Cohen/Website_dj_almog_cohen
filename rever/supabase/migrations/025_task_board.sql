-- 024: "✅ משימות שוטפות": לוח משימות לכל הצוות. תוספות בלבד (בלי drop), אפשר להריץ שוב.
--
-- tasks.stage: השלב בקנבן כשהמשימה פתוחה: todo (לעשות) / doing (בטיפול) / waiting (מחכה למישהו).
--   "הושלם" הוא status = 'done' כמו היום (מקור אחד: הצ'קליסט, היומן והתבנית ממשיכים לעבוד על status).
--   ריק = "לעשות". משימה שחוזרת מ"הושלם" מקבלת את השלב שאליו גררו אותה.
-- tasks.done_at: מתי סומנה "בוצע" (ל"הושלמו השבוע" ב"היום שלי"). נקבע בטריגר בכל מסלול כתיבה
--   (שמירה, patch, צ'קליסט ↔ משימה, ייבוא), ונמחק כשהמשימה נפתחת שוב.
-- members.task_view: התצוגה שכל עובד בחר (עוברת איתו בין מכשירים). ריק = ברירת המחדל של הצוות.
-- settings.task_view: ברירת המחדל של הצוות (מנהל). ריק = "היום שלי" בטלפון, "רשימה לפי זמן" במחשב.

alter table tasks add column if not exists stage text check (stage in ('todo', 'doing', 'waiting'));
alter table tasks add column if not exists done_at timestamptz;
alter table members add column if not exists task_view text check (task_view in ('list', 'kanban', 'event', 'person', 'day'));
alter table settings add column if not exists task_view text check (task_view in ('list', 'kanban', 'event', 'person', 'day'));
create index if not exists tasks_status_due on tasks(status, due);

-- משימות שכבר בוצעו לפני המיגרציה: בלי תאריך ביצוע (לא נספרות כ"הושלמו השבוע")
create or replace function rever_task_done_at() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'done' then
    if tg_op = 'INSERT' then new.done_at := coalesce(new.done_at, now()); -- שחזור מגיבוי שומר את התאריך
    elsif old.status is distinct from 'done' then new.done_at := now();
    else new.done_at := old.done_at; end if;                               -- עריכה אחרת של משימה שבוצעה: התאריך לא זז
  else
    new.done_at := null;
  end if;
  return new;
end $$;

create or replace trigger rever_task_done_at before insert or update on tasks for each row execute function rever_task_done_at();
revoke all on function rever_task_done_at() from public, anon, authenticated;
