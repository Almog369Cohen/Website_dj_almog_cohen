-- 041: "📥 ייבוא אירועים סגורים": עמודות מהגיליון שלא זוהו נשמרות כהערות פנימיות של האירוע.
-- הוספה בלבד, idempotent. לא יוצא לזוג לעולם (clientView / clientView_ בוחרים שדות במפורש; נבדק ב-canary-leak).
-- ⚠️ להפעיל לפני פריסת rever-api: Code.gs קורא את העמודה הזו מ-leads.
alter table leads add column if not exists sheet_notes text;
