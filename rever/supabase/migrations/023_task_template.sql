-- 023: משימות אוטומטיות לכל אירוע מתוך תבנית (settings.task_template)
--
-- כשליד נהיה "אירוע נסגר" (status = won): נוצרת משימה לכל פריט בתבנית, id = 'tpl:<ליד>:<פריט>',
-- due = event_date − days_before (שלילי = אחרי האירוע). אידמפוטנטי: סגירה / פתיחה / סגירה = אותן משימות.
-- בלי תאריך: בלי due, הערה "אין תאריך חתונה". תאריך נוסף / זז: משימות פתוחות זזות איתו,
-- חוץ ממשימה שתאריך היעד שלה נערך ביד (due_manual). משימה שנמחקה (tombstone) לא חוזרת.
-- אירוע שתאריכו עבר: לא נוצרות משימות (ייבוא היסטורי לא ממלא את היומן).
--
-- הצ'קליסט של ההכנה: פריטי התבנית 'chk:<id>' הם אותם 8 פריטים (src/lib/events.ts CHECKS).
-- סימון "בוצע" במשימה מסמן בצ'קליסט, ולהפך (event_plans.checklist). כך אין שני מקורות אמת.
-- הקוד שקורא לזה: אף אחד. הכול בטריגרים, כדי שכל מסלול כתיבה (שמירה, patch, ייבוא, קליטה) יתנהג אותו דבר.

alter table settings add column if not exists task_template text;
alter table tasks add column if not exists template_id text;
alter table tasks add column if not exists due_manual boolean not null default false;
create unique index if not exists tasks_lead_template on tasks(lead_id, template_id) where template_id is not null;

-- ברירת המחדל (חייב להתאים ל-DEFAULT_TASK_TEMPLATE ב-src/lib/taskTemplate.ts)
create or replace function rever_default_task_template() returns jsonb language sql immutable as $$
  select '[
    {"id":"chk:contract","label":"חוזה נחתם","days_before":180},
    {"id":"chk:deposit","label":"מקדמה התקבלה","days_before":175},
    {"id":"chk:suppliers","label":"ספקים סגורים ואישרו","days_before":90},
    {"id":"chk:meeting","label":"פגישת תיאום עם הלקוח","days_before":30},
    {"id":"chk:venue","label":"תיאום עם האולם / המקום","days_before":14},
    {"id":"chk:timeline","label":"לו\"ז סופי, אושר מול הלקוח ונשלח לספקים","days_before":7},
    {"id":"chk:final_payment","label":"תשלום אחרון התקבל","days_before":3},
    {"id":"chk:invoice","label":"חשבונית הופקה","days_before":-3}
  ]'::jsonb
$$;

update settings set task_template = rever_default_task_template()::text where id = 'main' and task_template is null;

create or replace function rever_try_jsonb(t text) returns jsonb language plpgsql immutable as $$
begin
  return t::jsonb;
exception when others then
  return null;
end $$;

-- התבנית הפעילה: רק פריטים תקינים (id + label), עד 200
create or replace function rever_task_template() returns jsonb language plpgsql stable set search_path = public as $$
declare raw jsonb;
begin
  select rever_try_jsonb(task_template) into raw from settings where id = 'main';
  if raw is null then raw := rever_default_task_template(); end if;
  if jsonb_typeof(raw) <> 'array' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(e order by n) from jsonb_array_elements(raw) with ordinality as x(e, n)
    where jsonb_typeof(e) = 'object' and coalesce(e->>'id', '') ~ '^[A-Za-z0-9_:-]{1,40}$' and coalesce(btrim(e->>'label'), '') <> '' and n <= 200
  ), '[]'::jsonb);
end $$;

-- ליד → משימות
create or replace function rever_event_tasks() returns trigger language plpgsql security definer set search_path = public as $$
declare it jsonb; tid text; d date; note text; days int; chk jsonb; nd constant text := 'אין תאריך חתונה';
begin
  if new.status is distinct from 'won' or new.deleted_at is not null then return null; end if;
  if tg_op = 'UPDATE' and old.status is not distinct from new.status and old.event_date is not distinct from new.event_date
     and old.deleted_at is not distinct from new.deleted_at then return null; end if;
  if new.event_date is not null and new.event_date < current_date then return null; end if;
  select rever_try_jsonb(checklist) into chk from event_plans where id = new.id;
  if chk is null or jsonb_typeof(chk) <> 'object' then chk := '{}'::jsonb; end if;
  perform set_config('rever.tpl', '1', true);
  for it in select e from jsonb_array_elements(rever_task_template()) e loop
    tid := 'tpl:' || new.id || ':' || (it->>'id');
    continue when exists (select 1 from tombstones where id = 'tasks:' || tid);
    days := case when coalesce(it->>'days_before', '') ~ '^-?\d{1,4}$' then (it->>'days_before')::int else 0 end;
    d := case when new.event_date is null then null else new.event_date - days end;
    note := nullif(btrim(coalesce(it->>'note', '')), '');
    insert into tasks (id, title, assignee, due, status, lead_id, notes, created_by, template_id, due_manual, row_rev)
    values (tid, left(btrim(it->>'label'), 200), nullif(it->>'owner', ''), d,
            case when it->>'id' like 'chk:%' and chk->>substr(it->>'id', 5) = 'true' then 'done' else 'open' end, new.id,
            case when d is null then concat_ws(' · ', nd, note) else note end, '🔁 תבנית', it->>'id', false, 1)
    on conflict (id) do update set
      due = excluded.due,
      notes = case when excluded.due is null then concat_ws(' · ', nd, nullif(tasks.notes, ''))
                   when coalesce(tasks.notes, '') like nd || '%' then nullif(btrim(substr(tasks.notes, length(nd) + 1), ' ·'), '')
                   else tasks.notes end,
      row_rev = coalesce(tasks.row_rev, 0) + 1
    where tasks.status <> 'done' and not tasks.due_manual and tasks.template_id is not null
      and tasks.due is distinct from excluded.due;
  end loop;
  perform set_config('rever.tpl', '', true);
  return null;
end $$;

drop trigger if exists rever_event_tasks on leads;
create trigger rever_event_tasks after insert or update of status, event_date, deleted_at on leads
  for each row execute function rever_event_tasks();

-- משימה: template_id נקבע רק בטריגר; עריכה ידנית של due במשימת תבנית = due_manual
create or replace function rever_task_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('rever.tpl', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    -- שחזור (גיבוי / ביטול) של שורה עקבית מותר; כל דבר אחר הוא משימה רגילה
    if new.template_id is not null and new.id is distinct from 'tpl:' || coalesce(new.lead_id, '') || ':' || new.template_id then
      new.template_id := null; new.due_manual := false;
    end if;
    return new;
  end if;
  new.template_id := old.template_id;
  if old.template_id is not null and new.due is distinct from old.due then new.due_manual := true;
  elsif old.template_id is null then new.due_manual := false;
  else new.due_manual := old.due_manual or coalesce(new.due_manual, false); end if;
  return new;
end $$;

drop trigger if exists rever_task_guard on tasks;
create trigger rever_task_guard before insert or update on tasks for each row execute function rever_task_guard();

-- משימת צ'קליסט ↔ event_plans.checklist
create or replace function rever_task_to_check() returns trigger language plpgsql security definer set search_path = public as $$
declare k text; cur jsonb;
begin
  if pg_trigger_depth() > 1 or new.template_id is null or new.template_id not like 'chk:%' or new.lead_id is null then return null; end if;
  if old.status is not distinct from new.status then return null; end if;
  k := substr(new.template_id, 5);
  select coalesce(rever_try_jsonb(checklist), '{}'::jsonb) into cur from event_plans where id = new.lead_id;
  if not found or jsonb_typeof(cur) <> 'object' then return null; end if;
  if coalesce(cur->>k, 'false') = 'true' is not distinct from (new.status = 'done') then return null; end if;
  update event_plans set checklist = (cur || jsonb_build_object(k, new.status = 'done'))::text, row_rev = coalesce(row_rev, 0) + 1
   where id = new.lead_id;
  return null;
end $$;

drop trigger if exists rever_task_to_check on tasks;
create trigger rever_task_to_check after update of status on tasks for each row execute function rever_task_to_check();

create or replace function rever_check_to_task() returns trigger language plpgsql security definer set search_path = public as $$
declare cur jsonb; prev jsonb; k text; v boolean;
begin
  if pg_trigger_depth() > 1 then return null; end if;
  cur := coalesce(rever_try_jsonb(new.checklist), '{}'::jsonb);
  prev := case when tg_op = 'UPDATE' then coalesce(rever_try_jsonb(old.checklist), '{}'::jsonb) else '{}'::jsonb end;
  if jsonb_typeof(cur) <> 'object' then return null; end if;
  if jsonb_typeof(prev) <> 'object' then prev := '{}'::jsonb; end if;
  for k in select jsonb_object_keys(cur) union select jsonb_object_keys(prev) loop
    v := coalesce(cur->>k, 'false') = 'true';
    continue when v = (coalesce(prev->>k, 'false') = 'true') and tg_op = 'UPDATE';
    update tasks set status = case when v then 'done' else 'open' end, row_rev = coalesce(row_rev, 0) + 1
     where id = 'tpl:' || new.id || ':chk:' || k and status <> case when v then 'done' else 'open' end;
  end loop;
  return null;
end $$;

drop trigger if exists rever_check_to_task on event_plans;
create trigger rever_check_to_task after insert or update of checklist on event_plans for each row execute function rever_check_to_task();
