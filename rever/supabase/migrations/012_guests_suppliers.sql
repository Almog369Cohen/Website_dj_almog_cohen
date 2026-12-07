-- 012: מוזמנים בפורמט של רבר (הגיעו בפועל, ילדים) ו"מה השירות כולל" בקטלוג הספקים. idempotent
alter table guests add column if not exists arrived integer;
alter table guests add column if not exists kids integer;
alter table suppliers add column if not exists includes text;
