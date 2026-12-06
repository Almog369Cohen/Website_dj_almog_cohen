-- 011: מצב מנהל, כספת ושכר הפקה. idempotent: אפשר להריץ שוב.
-- הרשאות חדשות לעובד: מצב מנהל (עלות, שולם לספק, רווח, שכר הפקה; רק אחרי הקלדת הקוד שוב) וכספת (מאזן, הוצאות, תובנות).
-- "כספים" הישן (can_finance) = מצב מנהל: מי שהיה לו כספים מקבל מצב מנהל. הכספת כבויה לכולם חוץ ממנהלים.
alter table members add column if not exists can_admin_mode boolean not null default false;
alter table members add column if not exists can_vault boolean not null default false;
update members set can_admin_mode = true where can_finance = true and can_admin_mode = false;

-- שכר הפקה (מצב מנהל בלבד): אחוז רבר (ברירת מחדל 10), וכמה נסגר: סכום קבוע / % מהעסקה / % בנוסף לעסקה, כולל / לפני מע"מ
alter table leads add column if not exists rever_pct numeric;
alter table leads add column if not exists fee_type text;
alter table leads add column if not exists fee_value numeric;
alter table leads add column if not exists fee_vat text;
