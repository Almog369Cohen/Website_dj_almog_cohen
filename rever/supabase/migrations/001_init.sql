-- רבר הפקות · מערכת ניהול — סכמה ראשונית
-- גישה:
-- 1. המכשיר נכנס עם חשבון הגוגל של העסק (ALLOWED_GOOGLE_EMAILS).
-- 2. כל עובד בוחר את עצמו ומקיש קוד אישי. השרת של המערכת בודק את הקוד ומנפיק סשן.
-- 3. כל הקריאות והכתיבות עוברות דרך השרת (service role), שמסנן לפי הרשאות העובד.
--    לכן ב-RLS אין מדיניות לדפדפן בכלל: anon / authenticated לא ניגשים לטבלאות ישירות.

create table if not exists members (
  id text primary key,
  name text not null,
  title text,
  role text not null default 'team' check (role in ('admin','team')),  -- admin = קוד מאסטר
  can_prices boolean not null default false,
  can_finance boolean not null default false,
  can_delete boolean not null default false,
  can_templates boolean not null default false,
  active boolean not null default true,
  pin_hash text,                          -- scrypt(salt) — הקוד עצמו לא נשמר
  failed_attempts int not null default 0,
  locked_until timestamptz,
  last_login timestamptz,
  created_at timestamptz default now()
);

create table if not exists leads (
  id text primary key,
  name text not null,
  phone text not null,
  email text,
  event_type text not null default 'אחר',
  event_date date,
  guests int,
  venue text,
  source text not null default 'אחר',
  status text not null default 'new' check (status in ('new','talk','meeting','quote','won','lost')),
  price numeric,
  next_followup timestamptz,
  followup_note text,
  pending_message text,
  last_contact timestamptz,
  notes text,
  assigned_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz default now()
);
create index if not exists leads_status_idx on leads(status);
create index if not exists leads_followup_idx on leads(next_followup);

create table if not exists activities (
  id text primary key,
  lead_id text not null references leads(id) on delete cascade,
  kind text not null,
  text text not null,
  at timestamptz not null default now(),
  by text
);
alter table leads add column if not exists assigned_to text;
alter table activities add column if not exists by text;
create index if not exists activities_lead_idx on activities(lead_id);

create table if not exists calendar_items (
  id text primary key,
  kind text not null check (kind in ('event','meeting','followup')),
  title text not null,
  start timestamptz not null,
  location text,
  lead_id text references leads(id) on delete set null
);

create table if not exists templates (
  id text primary key,
  name text not null,
  description text not null default '',
  body text not null,
  sort int not null default 0
);

create table if not exists payments (
  id text primary key,
  lead_id text not null references leads(id) on delete cascade,
  kind text not null check (kind in ('deposit','payment','refund')),
  amount numeric not null,
  date date not null,
  method text not null,
  note text
);

create table if not exists expenses (
  id text primary key,
  date date not null,
  amount numeric not null,
  category text not null,
  supplier text not null,
  note text,
  lead_id text references leads(id) on delete set null
);

create table if not exists docs (
  id text primary key,
  lead_id text not null references leads(id) on delete cascade,
  type text not null check (type in ('quote','invoice','receipt')),
  number text not null,
  amount numeric not null,
  date date not null,
  status text not null check (status in ('draft','sent','paid','cancelled'))
);

create table if not exists settings (
  id text primary key,
  business_name text not null default 'רבר הפקות',
  owner_name text not null default '',
  whatsapp_mode text not null default 'link' check (whatsapp_mode in ('link','webhook')),
  make_webhook_url text,
  vat_rate numeric not null default 18,
  sheet_url text,
  sheet_map text,
  sheet_auto boolean default false,
  sheet_last_pull timestamptz
);
alter table settings add column if not exists sheet_url text;
alter table settings add column if not exists sheet_map text;
alter table settings add column if not exists sheet_auto boolean default false;
alter table settings add column if not exists sheet_last_pull timestamptz;

create table if not exists event_plans (
  id text primary key references leads(id) on delete cascade,
  timeline text,
  suppliers text,
  checklist text,
  extra_checks text,
  contact_name text,
  contact_phone text,
  requests text,
  notes text,
  after text,
  updated_at timestamptz
);
alter table leads add column if not exists lost_reason text;
alter table leads add column if not exists contacts text; -- JSON: אנשי קשר נוספים
alter table leads add column if not exists money_items text; -- JSON: הסכומים שרבר מציגים ללקוח
alter table leads add column if not exists money_plan text; -- JSON: תוכנית תשלומים + מה שולם (רישום בלבד)
alter table event_plans add column if not exists after text;
alter table event_plans add column if not exists portal_token text unique;
alter table event_plans add column if not exists portal_enabled boolean default false;
alter table event_plans add column if not exists portal_sections text;
alter table event_plans add column if not exists portal_seen_at timestamptz;
alter table event_plans add column if not exists client_steps text;
alter table event_plans add column if not exists payment_plan text;
alter table event_plans add column if not exists contract_status text;
alter table event_plans add column if not exists internal_notes text;
-- כניסת הזוג (טלפון + קוד) והמשימות שלהם
alter table event_plans add column if not exists portal_code text;
alter table event_plans add column if not exists portal_code_ver integer default 0;
alter table event_plans add column if not exists portal_fails integer default 0;
-- מונה ניסיונות כניסה: עולה בכל ניסיון (גם נכון) ונשמר ב"השווה והחלף", כך שבקשות במקביל לא עוקפות את הנעילה
alter table event_plans add column if not exists portal_seq integer not null default 0;
alter table members add column if not exists login_seq integer not null default 0;
-- גרסת הקוד האישי: עולה בכל החלפת קוד, ונבדקת באסימון (החלפה מנתקת אסימונים ישנים)
alter table members add column if not exists pin_ver integer not null default 0;
-- טקסטים שגל וליאל עורכים (JSON: מפתח → טקסט). המפתחות ב-src/lib/labels.ts
alter table settings add column if not exists labels text;
-- גרסת שורה ללידים ולכרטיסי אירוע: עולה בכל שמירה של הצוות ונשמרת ב"השווה והחלף" (שמירות במקביל לא דורסות)
alter table leads add column if not exists row_rev integer not null default 0;
alter table event_plans add column if not exists row_rev integer not null default 0;
-- מי עדכן אחרון (הודעה עדינה "גל עדכן את זה עכשיו" כששניים שינו אותו פרט), וארכיון של לידים (במקום מחיקה)
alter table leads add column if not exists updated_by text;
alter table event_plans add column if not exists updated_by text;
alter table leads add column if not exists archived_at timestamptz;
alter table event_plans add column if not exists portal_locked_until timestamptz;
alter table event_plans add column if not exists client_tasks text;
alter table event_plans add column if not exists client_tasks_rev integer default 0;
alter table event_plans add column if not exists partner_a text;
alter table event_plans add column if not exists partner_b text;
alter table event_plans add column if not exists dismissed_suggestions text;
-- צ'קליסט שאפשר לערוך: שם, תאריך יעד, הערה, לפני/אחרי, סדר (הלקוח לא רואה)
alter table event_plans add column if not exists check_meta text;
alter table docs add column if not exists show_client boolean default false;
alter table settings add column if not exists contact_phone text;
-- יומן: קטגוריות צבע, שעת סיום, ומקום לסנכרון עם Google Calendar
alter table settings add column if not exists calendar_cats text;
alter table calendar_items add column if not exists ends_at timestamptz;
alter table calendar_items add column if not exists cat text;
alter table calendar_items add column if not exists gcal_id text;
alter table members add column if not exists can_portal boolean not null default false;
alter table members add column if not exists phone text;
-- רבר היא חברת הפקות: שדות הדיג'יי הישנים יורדים
alter table event_plans drop column if exists must_songs;
alter table event_plans drop column if exists no_songs;
alter table event_plans drop column if exists moments;
alter table event_plans drop column if exists equipment;

-- קטלוג ספקים (טלפון והערות פנימיים) + הספקים שמוצעים לזוג בכל אירוע
create table if not exists suppliers (
  id text primary key,
  category text not null default 'other',
  name text not null,
  instagram text,
  phone text,
  notes text,
  active boolean not null default true
);
alter table event_plans add column if not exists suggested_suppliers text;
-- חוזה כללי עם ספק (קישור ל-Drive/PDF). מנהלים בלבד
alter table suppliers add column if not exists contract_url text;
alter table suppliers add column if not exists contract_note text;
alter table suppliers add column if not exists contract_until date;

-- משימות צוות (כולם רואים ויוצרים; מי יצר נקבע בשרת)
create table if not exists tasks (
  id text primary key,
  title text not null,
  assignee text,
  due date,
  status text not null default 'open' check (status in ('open','done')),
  lead_id text references leads(id) on delete set null,
  notes text,
  created_by text,
  created_at timestamptz default now()
);

-- מסמכים: קבצים (ב-Storage, bucket פרטי rever-files, דרך rever-api) או קישורים. של אירוע או של ספק
create table if not exists files (
  id text primary key,
  lead_id text references leads(id) on delete cascade,
  supplier_id text references suppliers(id) on delete cascade,
  kind text not null default 'other' check (kind in ('contract','quote','other')),
  name text not null,
  path text,
  url text,
  size bigint,
  uploaded_by text,
  created_at timestamptz default now()
);
-- bucket פרטי, עד 20MB לקובץ, ורק PDF / תמונות / Word / Excel (נאכף ב-Storage, לא לפי מה שהדפדפן מצהיר)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rever-files', 'rever-files', false, 20971520, array[
  'application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- נתיב קובץ שייך לשורה אחת בלבד
create unique index if not exists files_path_unique on files(path) where path is not null;

-- מוזמנים: הזוג מוסיף/מייבא מהדף שלו, הצוות בלשונית "מוזמנים". עד 1500 לאירוע (נאכף בשרת)
create table if not exists guests (
  id text primary key,
  lead_id text not null references leads(id) on delete cascade,
  name text not null,
  phone text,
  side text check (side in ('groom','bride','both')),
  group_name text,
  count integer not null default 1,
  rsvp text not null default 'pending' check (rsvp in ('pending','yes','no','maybe')),
  table_no text,
  notes text,
  added_by text,
  created_at timestamptz default now(),
  rev integer not null default 0 -- גרסה: עריכה בו-זמנית של הזוג והצוות לא דורסת
);
alter table guests add column if not exists rev integer not null default 0;
create index if not exists guests_lead on guests(lead_id);

-- שרת ה-Edge (rever-api) מריץ את Code.gs: הסוד לחתימת אסימונים נשמר כאן (כמו PropertiesService בגוגל)
create table if not exists app_config (
  key text primary key,
  value text not null
);

-- RLS: נעילה מלאה לדפדפן. רק השרת (service role) ניגש.
do $$
declare t text; p record;
begin
  foreach t in array array['leads','activities','calendar_items','templates','payments','expenses','docs','settings','members','event_plans','suppliers','app_config','tasks','files','guests'] loop
    execute format('alter table %I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on %I', p.policyname, t);
    end loop;
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

-- נתוני פתיחה
insert into settings (id) values ('main') on conflict do nothing;
insert into templates (id, sort, name, description, body) values
 ('t1',1,'👋 הודעת היכרות','לליד חדש, בפעם הראשונה','היי {שם}! 🎉 כאן {בעלים} מ{עסק}. ראינו שהשארתם פרטים ל{אירוע} ב-{תאריך}, מזל טוב! מתי נוח לכם לשיחה קצרה?'),
 ('t2',2,'🔁 פולואפ: לא ענו','אחרי 2 ימים בלי תשובה','היי {שם} 😊 רק מוודאת שההודעה הקודמת הגיעה. נשמח לשמוע על ה{אירוע} ולהתאים לכם הצעה. מתאים לכם לדבר מחר בערב?'),
 ('t3',3,'📅 אישור פגישה','יום לפני הפגישה, עם שעה ומקום','היי {שם}, רק מזכירה שנפגשים {פגישה}. מחכים לכם! אם משהו משתנה, תכתבו לי כאן 🙏'),
 ('t4',4,'📄 בדיקה אחרי הצעת מחיר','3 ימים אחרי שליחת ההצעה','היי {שם}, רציתי לבדוק אם יצא לכם לעבור על הצעת המחיר ששלחנו. יש שאלות? אשמח לעבור עליה יחד בטלפון.'),
 ('t5',5,'💳 תזכורת מקדמה','אחרי שסגרו','היי {שם}, איזה כיף שסגרנו! 🥂 כדי לשריין את התאריך ({תאריך}) נשמח לקבל את המקדמה. פרטי ההעברה מצורפים.'),
 ('t6',6,'🙏 תודה אחרי האירוע','בקשת המלצה וביקורת בגוגל','היי {שם}, תודה שבחרתם בנו! היה אירוע מדהים ❤️ נשמח מאוד אם תכתבו לנו כמה מילים בגוגל, זה עוזר לנו המון.')
on conflict do nothing;

-- העובדים נוצרים מתוך המערכת: הראשון שנכנס יוצר מאסטר עם קוד, ומשם מוסיפים את השאר בהגדרות.

-- מגבלת קצב לשרת ה-Edge (כניסות): מונה לכל מפתח+דקה, עדכון אטומי. רק service_role (RLS בלי מדיניות)
create table if not exists rate_hits (
  key text primary key,
  n integer not null default 0,
  at timestamptz not null default now()
);
-- כמו שאר הטבלאות (הלולאה למעלה): RLS בלי מדיניות, ובלי גישה ל-anon / authenticated
do $$
declare p record;
begin
  alter table rate_hits enable row level security;
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'rate_hits' loop
    execute format('drop policy %I on rate_hits', p.policyname);
  end loop;
  revoke all on rate_hits from anon, authenticated;
end $$;
create or replace function rever_hit(p_key text, p_limit integer) returns boolean
language plpgsql security invoker as $$
declare c integer;
begin
  insert into rate_hits(key, n, at) values (p_key, 1, now())
  on conflict (key) do update set n = rate_hits.n + 1
  returning n into c;
  if random() < 0.01 then delete from rate_hits where at < now() - interval '10 minutes'; end if;
  return c <= p_limit;
end $$;
revoke all on function rever_hit(text, integer) from public, anon, authenticated;
