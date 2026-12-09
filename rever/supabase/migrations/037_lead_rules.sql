-- 037: 🤖 חוקים אוטומטיים ללידים (rever-gcal/rules.ts). idempotent.
-- lead_rules: חוק = שם, מצב (preview / live), התנאים והפעולות (rule, JSON), הלידים שהחוק כבר חל עליהם (done), תור השיוך (rr).
-- rule_runs: כל ריצה שכתבה משהו: אילו לידים, ומה היה בהם קודם (entries, JSON [{id, prev, rev}]) — כדי לבטל ריצה שלמה.
-- members.can_rules: מי מותר לו לערוך חוקים (מלבד מנהלים).
create table if not exists lead_rules (
  id text primary key,
  name text not null,
  enabled boolean not null default false,
  mode text not null default 'preview' check (mode in ('preview', 'live')),
  rule text not null,
  done text,
  rr integer not null default 0,
  last_run timestamptz,
  created_by text,
  updated_by text,
  updated_at timestamptz not null default now(),
  row_rev integer not null default 1
);
create table if not exists rule_runs (
  id text primary key,
  rule_id text not null,
  rule_name text,
  at timestamptz not null default now(),
  trigger text,
  count integer not null default 0,
  matched integer,
  capped boolean,
  entries text,
  by text,
  undone_at timestamptz,
  undone_by text,
  undo_skipped integer
);
create index if not exists rule_runs_rule on rule_runs(rule_id, at desc);
alter table lead_rules enable row level security;
alter table rule_runs enable row level security;
revoke all on lead_rules, rule_runs from anon, authenticated;
alter table members add column if not exists can_rules boolean not null default false;
