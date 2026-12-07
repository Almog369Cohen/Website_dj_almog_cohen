-- 020: שכר הפקה "% בנוסף לעסקה" בסכומים (החלטת אלמוג, P2). idempotent.
-- השורה מחושבת (לא נשמרת ב-money_items); כאן רק: האם להציג אותה לזוג. ברירת מחדל: לא
alter table leads add column if not exists fee_show_client boolean;
