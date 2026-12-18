-- 054: "מחירון REVER" בקטלוג הספקים (לשונית "ספקים" בתבנית: מחירון לקוח / מחירון REVER / רווח; סעיף 50).
-- suppliers.rever_price: כמה הספק עולה לרבר (₪). "רווח" = מחיר ללקוח פחות זה, מחושב במסך ולא נשמר.
-- פרטי: רק מי שיש לו הרשאת מחירים מקבל ומשנה (CATALOG_PRIVATE ב-Code.gs וב-access.ts). תוספת בלבד, אפשר להריץ שוב.
-- סדר: להריץ לפני העלאת השרת. חזרה (רק אם חייבים): קודם להחזיר את הקוד הקודם, ואז להסיר את העמודה rever_price מ-suppliers.
alter table suppliers add column if not exists rever_price numeric;
