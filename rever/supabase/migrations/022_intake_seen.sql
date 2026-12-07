-- 022: קליטת לידים מהגיליון של רבר (rever-gcal/intake.ts). idempotent.
-- כל שורה שנקלטה (או סומנה "נקראה") נשמרת לפי טביעת אצבע: לשונית + זמן פניה + טלפון + שם, מנורמלים.
-- לא לפי מספר שורה: שורות בגיליון זזות וממוינות. אותה שורה = אותה טביעה = לא נקלטת שוב.
-- lead_id: הליד שהשורה נכנסה אליו (null = סומנה כנקראה בלי ליד, למשל "סמן הכל כנקרא" אחרי הייבוא הגדול).
create table if not exists intake_seen (
  fp text primary key,
  tab text,
  lead_id text,
  at timestamptz not null default now()
);
create index if not exists intake_seen_lead on intake_seen(lead_id);
alter table intake_seen enable row level security;
revoke all on intake_seen from anon, authenticated;
