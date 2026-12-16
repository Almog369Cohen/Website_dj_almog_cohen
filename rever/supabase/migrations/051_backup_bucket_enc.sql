-- 051 (17.12): הגיבוי המוצפן (BACKUP_KEY, הופעל 15.12) נשמר כ-application/octet-stream, וה-bucket קיבל רק gzip.
-- הקוד ניסה להרחיב את ה-bucket עם מגבלה של 200MB, מעל מגבלת הפרויקט (50MB), ונכשל: הגיבוי של 16.12 לא נשמר.
-- כאן: מוסיפים את הסוג המוצפן. בלי שינוי בנתונים. הורץ בייצור 17.12 00:2x (לפני העלאת הקוד).
-- חזרה: update storage.buckets set allowed_mime_types = array['application/gzip'] where id = 'rever-backups';
update storage.buckets set allowed_mime_types = array['application/gzip', 'application/octet-stream'] where id = 'rever-backups';
