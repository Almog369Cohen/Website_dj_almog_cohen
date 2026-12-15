-- 046: שמירה בטוחה במקביל (rever_patch). additive: create or replace, אותה חתימה. idempotent. לא מוחק כלום.
-- 1. replace עם base_ids (מה שהמשתמש ראה): פריטים שמישהו הוסיף בינתיים נשארים (לא נעלמים בשקט), והתוצאה
--    overwrote + הרשימה הקודמת + הערה בהיסטוריה. בלי base_ids (לקוח ישן): בדיוק כמו קודם.
-- 2. דריסה של שדה כספים (price / money_items / money_plan / payment_plan, או פריט עם סכום) נרשמת בהיסטוריה כ-payment:
--    גלויה רק למי שיש לו הרשאת מחירים (אותו כלל כמו היסטוריית תשלומים), ובלי עלויות (cost / cost_paid).
--    עד עכשיו דריסה כזו לא נרשמה בכלל. שכר הפקה (מצב מנהל בלבד) עדיין לא נרשם.

-- עלויות (מצב מנהל בלבד) יוצאות מכל ערך, גם מתוך טקסט JSON בתוך jsonb
create or replace function rever_strip_costs(j jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare t jsonb;
begin
  if j is null then return null; end if;
  if jsonb_typeof(j) = 'object' then
    return (select coalesce(jsonb_object_agg(k, rever_strip_costs(v)), '{}') from jsonb_each(j) as e(k, v) where k not in ('cost', 'cost_paid'));
  elsif jsonb_typeof(j) = 'array' then
    return (select coalesce(jsonb_agg(rever_strip_costs(v) order by n), '[]') from jsonb_array_elements(j) with ordinality as e(v, n));
  elsif jsonb_typeof(j) = 'string' and left(btrim(j #>> '{}'), 1) in ('[', '{') then
    begin
      t := (j #>> '{}')::jsonb;
    exception when others then
      return j;
    end;
    return to_jsonb(rever_strip_costs(t)::text);
  end if;
  return j;
end $$;
revoke all on function rever_strip_costs(jsonb) from public, anon, authenticated;

create or replace function rever_patch(p_table text, p_id text, p_ops jsonb, p_member_id text, p_member_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb;                 -- השורה, כ-jsonb (עמודות JSON הן טקסט בתוכה)
  dirty text[] := '{}';    -- עמודות שהשתנו
  results jsonb := '[]';
  op jsonb; col text; kind text; cur jsonb; item jsonb; found jsonb; idx int; i int;
  rev int; prev_by text; res jsonb; prevs jsonb; f text; lead text; protected text[];
  sensitive text[] := array['price','cost','cost_paid','paid','contract_url','contract_note','amount'];
  money_cols text[] := array['money_items', 'money_plan', 'payment_plan', 'price'];
  admin_cols text[] := array['rever_pct','fee_type','fee_value','fee_vat','exp_fee_type','exp_fee_value','exp_fee_vat','fee_show_client'];
  base_ids text[]; val_ids text[]; extras jsonb; moved boolean; money boolean;
begin
  if p_table not in ('leads', 'event_plans') then raise exception 'rever_patch: bad table %', p_table; end if;
  protected := case p_table
    when 'event_plans' then array['id','row_rev','updated_by','portal_token','portal_enabled','portal_code','portal_code_ver','portal_fails','portal_locked_until','portal_seq','portal_seen_at','client_tasks','client_tasks_rev']
    else array['id','row_rev','updated_by','created_at'] end;
  if p_table = 'event_plans' then
    insert into event_plans(id) values (p_id) on conflict (id) do nothing; -- כרטיס חדש: השורה נוצרת כאן, בלי מרוץ insert
  end if;
  execute format('select to_jsonb(t) from %I t where id = $1 for update', p_table) into r using p_id;
  if r is null then raise exception 'rever_patch: % % not found', p_table, p_id; end if;
  rev := coalesce((r->>'row_rev')::int, 0) + 1;
  prev_by := r->>'updated_by';
  lead := p_id;

  for op in select * from jsonb_array_elements(coalesce(p_ops, '[]')) loop
    kind := op->>'op'; col := op->>'col';
    if col is null or not (r ? col) or col = any(protected) then raise exception 'rever_patch: bad column %', col; end if;
    res := jsonb_build_object('status', 'ok');

    if kind = 'field' then
      if op ? 'was' and coalesce(r->>col, '') is distinct from coalesce(op->>'was', '')
         and coalesce(r->>col, '') is distinct from coalesce(op->>'value', '') then
        res := jsonb_build_object('status', 'overwrote', 'prev', jsonb_build_object(col, r->col), 'by', prev_by);
      end if;
      r := jsonb_set(r, array[col], coalesce(op->'value', 'null'::jsonb));
      dirty := dirty || col;

    else
      -- עמודת JSON (טקסט): פענוח
      begin
        cur := nullif(r->>col, '')::jsonb;
      exception when others then cur := null;
      end;

      if kind in ('add', 'restore', 'set', 'del', 'replace', 'order') then
        if cur is null or jsonb_typeof(cur) <> 'array' then cur := '[]'; end if;
        if kind = 'replace' then
          if op ? 'base_ids' and jsonb_typeof(op->'base_ids') = 'array' then
            -- החלפה מלאה מול מה שהמשתמש ראה (base_ids): פריט שמישהו הוסיף בינתיים (לא בבסיס, לא בחדש) נשאר, בסוף.
            -- ואם הרשימה בשרת כבר לא מה שהוא ראה (נוסף / נמחק בינתיים): overwrote + הרשימה הקודמת (להיסטוריה ולשחזור)
            base_ids := array(select jsonb_array_elements_text(op->'base_ids'));
            val_ids := array(select e->>'id' from jsonb_array_elements(coalesce(op->'value', '[]')) e);
            select coalesce(jsonb_agg(e order by n), '[]') into extras from jsonb_array_elements(cur) with ordinality as x(e, n)
              where not ((e->>'id') = any(base_ids)) and not ((e->>'id') = any(val_ids));
            moved := jsonb_array_length(extras) > 0
              or exists (select 1 from unnest(base_ids) b where not exists (select 1 from jsonb_array_elements(cur) e where e->>'id' = b));
            if moved then
              res := jsonb_build_object('status', 'overwrote', 'prev', jsonb_build_object(col, cur), 'by', prev_by, 'kept', jsonb_array_length(extras));
            end if;
            cur := coalesce(op->'value', '[]') || extras;
          else
            cur := coalesce(op->'value', '[]'); -- לקוח ישן בלי base_ids: כמו קודם
          end if;
        elsif kind = 'order' then
          select coalesce(jsonb_agg(x.v order by x.k1, x.k2), '[]') into cur from (
            select e.v, coalesce(array_position(array(select jsonb_array_elements_text(op->'ids')), e.v->>'id'), 1000000) as k1, e.n as k2
            from jsonb_array_elements(cur) with ordinality as e(v, n)) x;
        else
          idx := null; found := null;
          for i in 0 .. jsonb_array_length(cur) - 1 loop
            if cur->i->>'id' = coalesce(op->>'id', op->'item'->>'id') then idx := i; found := cur->i; exit; end if;
          end loop;
          if kind in ('add', 'restore') then
            item := (op->'item') || jsonb_build_object('_rev', rev);
            if idx is null then cur := cur || jsonb_build_array(item);
            else cur := jsonb_set(cur, array[idx::text], found || item); end if; -- id קיים: כמו set
          elsif kind = 'set' then
            if idx is null then
              res := jsonb_build_object('status', 'gone', 'by', prev_by); -- נמחק בינתיים: המחיקה גוברת
            else
              prevs := '{}';
              for f in select jsonb_object_keys(coalesce(op->'was', '{}')) loop
                if (found->f) is distinct from (op->'was'->f) and (found->f) is distinct from (op->'fields'->f) then
                  prevs := prevs || jsonb_build_object(f, found->f);
                end if;
              end loop;
              if prevs <> '{}' then res := jsonb_build_object('status', 'overwrote', 'prev', prevs, 'by', prev_by, 'id', op->>'id'); end if;
              item := found || coalesce(op->'fields', '{}') || jsonb_build_object('_rev', rev);
              -- שדה שנשלח כ-null = לרוקן
              select coalesce(jsonb_object_agg(k, v), '{}') into item from jsonb_each(item) as e(k, v) where v <> 'null'::jsonb;
              cur := jsonb_set(cur, array[idx::text], item);
            end if;
          elsif kind = 'del' then
            if idx is not null then
              if coalesce((found->>'_rev')::int, 0) > coalesce((op->>'was_rev')::int, 0) then
                res := jsonb_build_object('status', 'deleted_edited', 'item', found, 'by', prev_by);
              end if;
              cur := cur - idx;
            end if;
          end if;
        end if;

      elsif kind in ('padd', 'pdel') then
        if cur is null or jsonb_typeof(cur) <> 'array' then cur := '[]'; end if;
        if kind = 'padd' and not cur @> jsonb_build_array(op->'value') then cur := cur || jsonb_build_array(op->'value');
        elsif kind = 'pdel' then
          select coalesce(jsonb_agg(v order by n), '[]') into cur from jsonb_array_elements(cur) with ordinality as e(v, n) where v <> op->'value';
        end if;

      elsif kind = 'pset' then
        if cur is null or jsonb_typeof(cur) <> 'object' then cur := '{}'; end if;
        if op ? 'was' and (cur #> array(select jsonb_array_elements_text(op->'path'))) is distinct from nullif(op->'was', 'null'::jsonb)
           and (cur #> array(select jsonb_array_elements_text(op->'path'))) is distinct from nullif(op->'value', 'null'::jsonb) then
          res := jsonb_build_object('status', 'overwrote', 'prev', jsonb_build_object('path', op->'path', 'value', cur #> array(select jsonb_array_elements_text(op->'path'))), 'by', prev_by);
        end if;
        -- נתיב בעומק 2: האובייקט שבאמצע נוצר אם חסר
        if jsonb_array_length(op->'path') > 1 and jsonb_typeof(cur #> array[op->'path'->>0]) is distinct from 'object' then
          cur := jsonb_set(cur, array[op->'path'->>0], '{}');
        end if;
        if op->'value' is null or op->'value' = 'null'::jsonb then cur := cur #- array(select jsonb_array_elements_text(op->'path'));
        else cur := jsonb_set(cur, array(select jsonb_array_elements_text(op->'path')), op->'value', true); end if;

      else
        raise exception 'rever_patch: bad op %', kind;
      end if;

      r := jsonb_set(r, array[col], to_jsonb(cur::text));
      dirty := dirty || col;
    end if;

    -- התנגשות באותו שדה: הערך הקודם נשמר בהיסטוריה (אפשר לשחזר).
    -- כספים (מחיר, סכומים, תוכנית תשלומים, או פריט עם סכום): kind = payment, שגלוי רק למי שיש לו הרשאת מחירים
    -- (כמו כל היסטוריית תשלומים: loadAll_ ב-Code.gs / access.ts), ובלי עלויות (cost / cost_paid: רק במצב מנהל).
    -- שכר הפקה (מצב מנהל בלבד): לא נרשם בהיסטוריה
    if res->>'status' = 'overwrote' and coalesce(prev_by, '') <> p_member_name and not (col = any(admin_cols)) then
      money := col = any(money_cols)
        or exists (select 1 from jsonb_object_keys(case when jsonb_typeof(res->'prev') = 'object' then res->'prev' else '{}' end) k where k = any(sensitive));
      insert into activities(id, lead_id, kind, text, at, by)
      values (gen_random_uuid()::text, lead, case when money then 'payment' else 'note' end,
        left('שינוי במקביל' || case when money then ' (כספים)' else '' end || ': ' || p_member_name || ' שמר על שינוי של ' || coalesce(prev_by, '?')
          || case when coalesce((res->>'kept')::int, 0) > 0 then '. נשמרו ' || (res->>'kept') || ' פריטים שנוספו בינתיים' else '' end
          || '. הערך הקודם: ' || rever_strip_costs(res->'prev')::text, 2000), now(), p_member_id);
    end if;
    results := results || jsonb_build_array(res);
  end loop;

  r := r || jsonb_build_object('row_rev', rev, 'updated_by', p_member_name);
  dirty := dirty || array['row_rev', 'updated_by'];
  if p_table = 'event_plans' then r := r || jsonb_build_object('updated_at', now()); dirty := dirty || 'updated_at'::text; end if;
  execute format('update %I t set %s from jsonb_populate_record(null::%I, $1) s where t.id = $2', p_table,
    (select string_agg(format('%I = s.%I', c, c), ', ') from (select distinct unnest(dirty) c) d), p_table) using r, p_id;
  return jsonb_build_object('ok', true, 'row_rev', rev, 'results', results);
end $$;
revoke all on function rever_patch(text, text, jsonb, text, text) from public, anon, authenticated;
