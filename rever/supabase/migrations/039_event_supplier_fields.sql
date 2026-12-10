-- 039: קטלוג ספקים: עמוד לרשתות (social_url, קישור https). additive + idempotent, בלי drop.
-- הפירוט (details) והלינק (link) של ספק אירוע נשמרים בתוך event_plans.suppliers (JSON): בלי עמודה חדשה.
-- ⚠️ להפעיל לפני פריסת rever-api: Code.gs קורא את העמודה הזו מטבלת suppliers.
alter table suppliers add column if not exists social_url text;
