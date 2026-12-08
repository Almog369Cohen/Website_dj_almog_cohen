-- 027: ייבוא "תיק אירוע" בשרת (rever-gcal/eventImport.ts, Sheets API קריאה בלבד). תוספות בלבד (בלי drop), אפשר להריץ שוב.
--
-- התוכנית (מה נכנס לאן) נבנית בקוד המשותף supabase/functions/_shared/eventFiles.ts, אותו קוד כמו scripts/import-event-files.mjs.
-- כאן רק הכתיבה, בטרנזקציה אחת לכל חבילת קבצים, עם אותם כללים כמו בסקריפט:
--   ממלאים רק מה שריק (שום דבר שנערך במערכת לא נדרס), מזהים קבועים מהקובץ (הרצה חוזרת = אפס שינויים),
--   משימה שנמחקה (tombstone) לא חוזרת, "הזוג רואה" כבוי (show_client false ב-JSON שבא מהתוכנית).
-- ביטול: כל שורה חדשה מסומנת import_batch, וכל עדכון של שורה קיימת נרשם ב-import_undo (הערך הקודם + מה שנכתב).
--   הביטול מחזיר ערך רק אם הוא עדיין מה שהייבוא כתב (מה שנערך אחר כך נשאר), ומוחק את מה שנוצר.
-- import_files: מזהה הקובץ ב-Drive → הליד והחבילה (מפתח לפי קובץ: קובץ שיובא לא נקרא שוב).

alter table leads add column if not exists import_batch text;
alter table event_plans add column if not exists import_batch text;
alter table tasks add column if not exists import_batch text;
alter table guests add column if not exists import_batch text;
alter table activities add column if not exists import_batch text;
create index if not exists leads_import_batch on leads(import_batch) where import_batch is not null;
create index if not exists tasks_import_batch on tasks(import_batch) where import_batch is not null;

create table if not exists import_files (
  file_id text primary key,
  lead_id text,
  batch text not null,
  template text,
  at timestamptz not null default now()
);
create table if not exists import_undo (
  id bigserial primary key,
  batch text not null,
  tbl text not null check (tbl in ('leads', 'event_plans', 'tasks')),
  row_id text not null,
  prev jsonb not null,
  val jsonb not null,
  at timestamptz not null default now()
);
create index if not exists import_undo_batch on import_undo(batch);
alter table import_files enable row level security;
alter table import_undo enable row level security;
revoke all on import_files from anon, authenticated;
revoke all on import_undo from anon, authenticated;

create or replace function rever_empty_json(t text) returns boolean language sql immutable as $$
  select coalesce(btrim(t), '') in ('', '[]', '{}')
$$;

/** חבילה אחת (עד ~10 קבצים) מהתוכנית. מחזיר ספירות של מה שנכתב בפועל */
create or replace function rever_event_import(p_batch text, p_by text, p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x jsonb; cur text; nv text; prevrow jsonb; newrow jsonb; nd date; n int;
  c_leads int := 0; c_money int := 0; c_contacts int := 0; c_sup int := 0; c_tasks int := 0; c_guests int := 0; c_notes int := 0; c_flags int := 0; c_files int := 0;
begin
  if coalesce(p_batch, '') !~ '^imp_[A-Za-z0-9_-]{1,60}$' then raise exception 'rever_event_import: bad batch' using errcode = '22023'; end if;
  if jsonb_typeof(p_ops) is distinct from 'object' then raise exception 'rever_event_import: bad ops' using errcode = '22023'; end if;

  -- 1. לידים חדשים (קובץ בלי ליד): "נסגר", עם "⚠️ אולי כפול" מהתוכנית
  for x in select e from jsonb_array_elements(coalesce(p_ops->'newLeads', '[]')) e loop
    insert into leads (id, name, phone, status, handling_status, event_type, source, event_file_url, event_date, dup_suspect, row_rev, updated_by, created_at, import_batch)
    values (x->>'id', left(x->>'name', 200), coalesce(x->>'phone', ''), coalesce(x->>'status', 'won'), x->>'handling_status', coalesce(x->>'event_type', 'חתונה'),
            coalesce(x->>'source', 'תיק אירוע'), x->>'event_file_url', nullif(x->>'event_date', '')::date,
            case when jsonb_array_length(coalesce(x->'dup_suspect', '[]')) > 0 then (x->'dup_suspect')::text end, 1, p_by, now(), p_batch)
    on conflict (id) do nothing;
    get diagnostics n = row_count; c_leads := c_leads + n;
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_ops->'ensurePlans', '[]')) e loop
    insert into event_plans (id, import_batch) values (x #>> '{}', p_batch) on conflict (id) do nothing;
  end loop;

  -- 2. שורות הכסף / אנשי הקשר בליד, ספקי האירוע: רק אם ריק
  for x in select e from jsonb_array_elements(coalesce(p_ops->'money', '[]')) e loop
    select money_items into cur from leads where id = x->>'id' for update;
    continue when not found or not rever_empty_json(cur);
    update leads set money_items = (x->'items')::text, row_rev = coalesce(row_rev, 0) + 1, updated_by = p_by where id = x->>'id';
    insert into import_undo (batch, tbl, row_id, prev, val) values (p_batch, 'leads', x->>'id', jsonb_build_object('money_items', cur), jsonb_build_object('money_items', (x->'items')::text));
    c_money := c_money + jsonb_array_length(x->'items');
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_ops->'contacts', '[]')) e loop
    select contacts into cur from leads where id = x->>'id' for update;
    continue when not found or not rever_empty_json(cur);
    update leads set contacts = (x->'contacts')::text, row_rev = coalesce(row_rev, 0) + 1, updated_by = p_by where id = x->>'id';
    insert into import_undo (batch, tbl, row_id, prev, val) values (p_batch, 'leads', x->>'id', jsonb_build_object('contacts', cur), jsonb_build_object('contacts', (x->'contacts')::text));
    c_contacts := c_contacts + jsonb_array_length(x->'contacts');
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_ops->'suppliers', '[]')) e loop
    select suppliers into cur from event_plans where id = x->>'id' for update;
    continue when not found or not rever_empty_json(cur);
    update event_plans set suppliers = (x->'suppliers')::text, row_rev = coalesce(row_rev, 0) + 1, updated_by = p_by where id = x->>'id';
    insert into import_undo (batch, tbl, row_id, prev, val) values (p_batch, 'event_plans', x->>'id', jsonb_build_object('suppliers', cur), jsonb_build_object('suppliers', (x->'suppliers')::text));
    c_sup := c_sup + jsonb_array_length(x->'suppliers');
  end loop;

  -- 3. גאנט → משימות. משימת תבנית (tpl:<ליד>:<פריט>, אולי כבר נוצרה בטריגר של 023): הייבוא הראשון קובע סטטוס / יעד (ידני) / הערה / אחראי
  for x in select e from jsonb_array_elements(coalesce(p_ops->'tasks', '[]')) e loop
    continue when exists (select 1 from tombstones where id = 'tasks:' || (x->>'id'));
    nd := nullif(x->>'due', '')::date;
    select jsonb_build_object('status', status, 'due', due, 'due_manual', due_manual, 'notes', notes, 'assignee', assignee, 'created_by', created_by) into prevrow from tasks where id = x->>'id' for update;
    if prevrow is null then
      insert into tasks (id, title, assignee, due, status, lead_id, notes, created_by, template_id, due_manual, who, row_rev, import_batch)
      values (x->>'id', left(x->>'title', 200), x->>'assignee', nd, coalesce(x->>'status', 'open'), x->>'lead_id', x->>'notes', p_by,
              x->>'template_id', x->>'template_id' is not null and nd is not null, case when x->>'template_id' is not null then x->>'who' end, 1, p_batch)
      on conflict (id) do nothing;
      get diagnostics n = row_count; c_tasks := c_tasks + n;
    elsif x->>'template_id' is not null and prevrow->>'created_by' is distinct from p_by then
      update tasks set status = coalesce(x->>'status', 'open'), due = coalesce(nd, due), due_manual = due_manual or nd is not null,
             notes = coalesce(x->>'notes', case when nd is not null and notes like 'אין תאריך חתונה%' then null else notes end),
             assignee = coalesce(x->>'assignee', assignee), created_by = p_by, row_rev = coalesce(row_rev, 0) + 1
       where id = x->>'id'
       returning jsonb_build_object('status', status, 'due', due, 'due_manual', due_manual, 'notes', notes, 'assignee', assignee, 'created_by', created_by) into newrow;
      insert into import_undo (batch, tbl, row_id, prev, val) values (p_batch, 'tasks', x->>'id', prevrow, newrow);
      c_tasks := c_tasks + 1;
    end if;
  end loop;

  -- 4. מוזמנים: רק לאירוע שעוד אין לו
  for x in select e from jsonb_array_elements(coalesce(p_ops->'guests', '[]')) e loop
    continue when exists (select 1 from guests where lead_id = x->>'id') or not exists (select 1 from leads where id = x->>'id');
    insert into guests (id, lead_id, name, phone, side, group_name, count, rsvp, table_no, notes, arrived, kids, added_by, created_at, rev, import_batch)
    select r.id, x->>'id', r.name, r.phone, r.side, r.group_name, coalesce(r.count, 1), coalesce(r.rsvp, 'pending'), r.table_no, r.notes, r.arrived, r.kids, p_by, now(), 0, p_batch
      from jsonb_to_recordset(x->'guests') as r(id text, name text, phone text, side text, group_name text, count int, rsvp text, table_no text, notes text, arrived int, kids int)
    on conflict (id) do nothing;
    get diagnostics n = row_count; c_guests := c_guests + n;
  end loop;

  -- 5. היסטוריה ("📁 יובא מתיק האירוע" / "תבנית ישנה: לבדוק ידנית"), "אולי כפול" ללידים קיימים, והקבצים שיובאו
  for x in select e from jsonb_array_elements(coalesce(p_ops->'notes', '[]')) e loop
    insert into activities (id, lead_id, kind, text, at, by, import_batch) values (x->>'id', x->>'lead_id', 'note', x->>'text', now(), p_by, p_batch) on conflict (id) do nothing;
    get diagnostics n = row_count; c_notes := c_notes + n;
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_ops->'flags', '[]')) e loop
    select dup_suspect into cur from leads where id = x->>'id' for update;
    continue when not found;
    update leads set dup_suspect = (
        select coalesce(jsonb_agg(y), '[]'::jsonb)::text from (
          select y from jsonb_array_elements(case when coalesce(cur, '') ~ '^\s*\[' then cur::jsonb else '[]'::jsonb end) y
          union all
          select y from jsonb_array_elements(x->'add') y
           where not exists (select 1 from jsonb_array_elements(case when coalesce(cur, '') ~ '^\s*\[' then cur::jsonb else '[]'::jsonb end) z where z->>'id' = y->>'id')) q),
      row_rev = coalesce(row_rev, 0) + 1
     where id = x->>'id'
     returning dup_suspect into nv;
    insert into import_undo (batch, tbl, row_id, prev, val) values (p_batch, 'leads', x->>'id', jsonb_build_object('dup_suspect', cur), jsonb_build_object('dup_suspect', nv));
    c_flags := c_flags + 1;
  end loop;
  for x in select e from jsonb_array_elements(coalesce(p_ops->'files', '[]')) e loop
    insert into import_files (file_id, lead_id, batch, template) values (x->>'file', x->>'lead', p_batch, x->>'template') on conflict (file_id) do nothing;
    get diagnostics n = row_count; c_files := c_files + n;
  end loop;

  return jsonb_build_object('leads', c_leads, 'money', c_money, 'contacts', c_contacts, 'suppliers', c_sup, 'tasks', c_tasks, 'guests', c_guests, 'notes', c_notes, 'flags', c_flags, 'files', c_files);
end $$;

/** ביטול ייבוא שלם: מחזיר מה שעודכן (רק אם עדיין כמו שהייבוא כתב), ומוחק מה שנוצר */
create or replace function rever_event_import_undo(p_batch text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  u record; sets text; conds text; n int; ids text[];
  c_restored int := 0; c_kept int := 0; c_leads int := 0; c_tasks int := 0; c_guests int := 0; c_notes int := 0;
begin
  if coalesce(p_batch, '') !~ '^imp_[A-Za-z0-9_-]{1,60}$' then raise exception 'rever_event_import_undo: bad batch' using errcode = '22023'; end if;
  perform set_config('rever.tpl', '1', true); -- משימות תבנית: מחזירים גם את due_manual כמו שהיה (בלי השומר של 023)
  for u in select * from import_undo where batch = p_batch order by id desc loop
    select string_agg(format('%I = p.%I', k, k), ', '), string_agg(format('t.%I is not distinct from v.%I', k, k), ' and ')
      into sets, conds from jsonb_object_keys(u.prev) as q(k);
    execute format('update %I t set %s, row_rev = coalesce(t.row_rev, 0) + 1 from jsonb_populate_record(null::%I, $1) p, jsonb_populate_record(null::%I, $2) v where t.id = $3 and %s',
                   u.tbl, sets, u.tbl, u.tbl, conds) using u.prev, u.val, u.row_id;
    get diagnostics n = row_count;
    if n > 0 then c_restored := c_restored + 1; else c_kept := c_kept + 1; end if;
  end loop;
  perform set_config('rever.tpl', '', true);
  ids := array(select id from leads where import_batch = p_batch);
  -- משימות של ליד שנוצר בייבוא (כולל מה שהטריגר של 023 יצר לו): לא נשארות כ"כלליות"
  delete from tasks where import_batch = p_batch or lead_id = any(ids);
  get diagnostics c_tasks = row_count;
  delete from guests where import_batch = p_batch;
  get diagnostics c_guests = row_count;
  delete from activities where import_batch = p_batch;
  get diagnostics c_notes = row_count;
  delete from leads where id = any(ids); -- כרטיס האירוע, מוזמנים והיסטוריה שלו נמחקים איתו
  get diagnostics c_leads = row_count;
  delete from import_files where batch = p_batch;
  delete from import_undo where batch = p_batch;
  return jsonb_build_object('restored', c_restored, 'kept_edited', c_kept, 'leads', c_leads, 'tasks', c_tasks, 'guests', c_guests, 'notes', c_notes);
end $$;

revoke all on function rever_event_import(text, text, jsonb) from public, anon, authenticated;
revoke all on function rever_event_import_undo(text) from public, anon, authenticated;
revoke all on function rever_empty_json(text) from public, anon, authenticated;
