-- 014: שכר הפקה צפוי בכרטיס הליד, באותן שלוש אפשרויות כמו שכר ההפקה שנסגר (סכום קבוע / % מהעסקה / % בנוסף; כולל / לפני מע"מ).
-- מצב מנהל בלבד (כמו fee_*). בלי ערך = % מהעסקה לפי rever_pct. idempotent
alter table leads add column if not exists exp_fee_type text;
alter table leads add column if not exists exp_fee_value numeric;
alter table leads add column if not exists exp_fee_vat text;
