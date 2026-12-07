-- 019: סנכרון יומן Google - הארכת המנעול בזמן ריצה ארוכה. idempotent.
-- מחזיר false אם המנעול כבר לא שלנו (פג ומישהו אחר לקח) - הסנכרון עוצר במקום לרוץ במקביל.
create or replace function rever_renew_lock(p_key text, p_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare got text;
begin
  update app_locks set until = now() + make_interval(secs => p_seconds) where key = p_key and until > now() returning key into got;
  return got is not null;
end $$;
revoke all on function rever_renew_lock(text, integer) from public, anon, authenticated;
