-- 040: "📋 תבניות לכל אירוע" (src/lib/eventTemplates.ts): תבנית צ'קליסט, תבנית משימות הזוג ומקבצים.
-- הוספה בלבד, בלי ערכי ברירת מחדל (ריק = בדיוק כמו היום), idempotent.
-- ⚠️ להפעיל לפני פריסת rever-api: Code.gs קורא את העמודות האלה מ-settings.
alter table settings add column if not exists check_template text;
alter table settings add column if not exists client_task_template text;
alter table settings add column if not exists task_bundles text;
