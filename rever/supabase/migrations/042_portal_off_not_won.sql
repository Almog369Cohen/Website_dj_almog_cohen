-- 042: דף הזוג נכבה (בלי לגעת בקישור ובקוד) כשהליד יוצא מ-won או נכנס ל-won (רק מוסיף פונקציה + טריגר, ותיקון חד-פעמי אידמפוטנטי)
-- ליד שיוצא מ"אירוע סגור" (בכל דרך: שמירה רגילה, rever_apply, ייבוא, ביטול) לא משאיר קישור זוג חי מתקופה קודמת.
-- מעבר ל-won אף פעם לא מדליק את הדף; אם הוא עוד דלוק מתקופת won קודמת: כיבוי + גרסה (לא קוד חדש). פותחים מחדש רק במתג.
-- portal_token ו-portal_code לא משתנים לעולם (הקישור שנשלח לזוג קבוע עד האירוע; רק הכפתור "קוד חדש" מחליף):
-- הדלקה מחדש במתג "הדף פעיל" מחזירה את אותו קישור ואותו קוד. portal_code_ver + 1 = עותק ישן של הדף אצל הצוות לא מחזיר את הקישור (staleAccess_), וכניסות קיימות של הזוג נפסלות.
-- לא נוגעים ב-row_rev: השמירה הרגילה (CAS על row_rev) באותה טרנזקציה לא נכשלת בגלל הטריגר. חייב להתאים ל-portalOffOnStatus_ ב-Code.gs

create or replace function rever_portal_off_on_status() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status is not distinct from new.status then return null; end if;
  if old.status is distinct from 'won' and new.status is distinct from 'won' then return null; end if;
  update event_plans set portal_enabled = false, portal_code_ver = coalesce(portal_code_ver, 0) + 1
   where id = new.id and portal_enabled is true;
  return null;
end $$;

drop trigger if exists rever_portal_off_on_status on leads;
create trigger rever_portal_off_on_status after update of status on leads
  for each row execute function rever_portal_off_on_status();

-- תיקון חד-פעמי: דף זוג דלוק בלי ליד במצב won (גם בלי ליד בכלל). הרצה שנייה לא משנה כלום (portal_enabled כבר false)
update event_plans p
   set portal_enabled = false, portal_code_ver = coalesce(p.portal_code_ver, 0) + 1
 where p.portal_enabled is true
   and not exists (select 1 from leads l where l.id = p.id and l.status = 'won');
