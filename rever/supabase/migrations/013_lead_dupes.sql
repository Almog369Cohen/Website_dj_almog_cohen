-- 013: "אולי כפול" בלידים (ייבוא הגיליון). חתונה יכולה להגיע מכמה אנשי קשר: הייבוא לא מאחד שמות שונים, אלא מסמן.
-- dup_suspect: JSON [{id, reason}] של לידים שאולי אותה חתונה. dup_ok: JSON [id] שסומנו "חתונות שונות" (ייבוא חוזר לא מסמן שוב). idempotent
alter table leads add column if not exists dup_suspect text;
alter table leads add column if not exists dup_ok text;
