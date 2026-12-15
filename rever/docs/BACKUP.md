# גיבוי לילי (rever-backup)

כל לילה ב-03:15 (שעון ישראל) הפונקציה `rever-backup` קוראת את כל טבלאות המערכת (בעמודים, מעבר ל-1,000 שורות) ושומרת קובץ אחד מכווץ:
`rever-backups/daily/YYYY-MM-DD.json.gz.enc` (מוצפן, bucket פרטי). פורמט ושחזור: `supabase/functions/_shared/backupFormat.ts`.

- **מה בגיבוי:** כל טבלאות `public` כולל `app_config` (קישורי הזוגות והקודים שלהם נשמרים ב-`event_plans` עצמה),
  **חוץ מ-`app_secrets`** (אסימוני Google): לא בגיבוי אף פעם. **אחרי שחזור מנהל מחבר מחדש את Google** (הגדרות → חיבורים: יומן, גיליונות, דרייב).
  **וחוץ מ-`app_config.SECRET`** (מפתח החתימה של כל האסימונים): הוא לא נכנס לגיבוי אף פעם. אחרי שחזור נוצר מפתח חדש בבקשה הראשונה
  (או שמגיע מ-`REVER_TOKEN_SECRET`), וכל העובדים נכנסים מחדש עם הקוד (וזוגות מקלידים שוב את הקוד שלהם; הקישור עצמו, portal_token, נשמר).
- **הצפנה (חובה):** Edge secret `BACKUP_KEY` (מומלץ: `openssl rand -base64 32`); הקובץ מוצפן AES-256-GCM:
  `daily/YYYY-MM-DD.json.gz.enc`, תוכן `v2.<iv base64>.<ciphertext base64>` (המפתח = SHA-256 של `rever-backup:` + BACKUP_KEY).
  **בלי `BACKUP_KEY` הגיבוי נכשל בקול**: לא נשמר שום קובץ (גם לא גלוי), `backup_error` נרשם, ו"מצב המערכת" + הגדרות → 💾 גיבוי מראים באדום שחסר מפתח.
  (קבצים ישנים לא מוצפנים `.json.gz` עדיין נקראים בסקריפט השחזור.)
  **את המפתח שומרים גם מחוץ ל-Supabase** (מנהל סיסמאות): בלעדיו אי אפשר לשחזר.
  לא בגיבוי: `app_secrets` (למעלה), `rate_hits`, `app_locks` (זמניים), `row_deletes` (יומן מחיקות לסנכרון). **קבצים שהועלו ל-Storage (rever-files) לא בגיבוי הזה.**
- **שמירה:** 30 הימים האחרונים + ה-1 בכל חודש ל-12 חודשים. החדש ביותר לא נמחק אף פעם.
- **סל המחזור:** אחרי גיבוי מוצלח, לידים שנמחקו לפני יותר מ-30 יום (וכל מה ששייך להם) נמחקים לצמיתות (`purgeExpired_` ב-Code.gs,
  `backup_last.purged`). לא תלוי בפתיחת "נמחקו לאחרונה". הגיבוי של אותו לילה עוד כולל אותם.
- **פרטיות:** ה-bucket `public = false` ובלי שום מדיניות על `storage.objects` (רק service_role). אם מישהו יהפוך אותו לציבורי, הגיבוי נעצר עם הודעה בהגדרות.
  הורדה: רק מנהל, בהגדרות → 💾 גיבוי, בקישור חתום ל-2 דקות.
- **סטטוס:** `app_config.backup_last` (זמן, גודל, ספירה לכל טבלה). שגיאה: `app_config.backup_error`. מוצג בהגדרות למנהל.

## הקמה (פעם אחת)
1. מיגרציה `030_backup.sql` (ה-bucket).
2. Secrets לפונקציות: `BACKUP_CRON_SECRET` = מחרוזת אקראית ארוכה (נבדק בהשוואה בזמן קבוע), ו-`BACKUP_KEY` (חובה, הצפנה, למעלה).
3. פריסה: `node scripts/build-deploy.mjs` → `dist/deploy/rever-backup`, entrypoint `index.ts`, **verify_jwt = false** (הזדהות: אסימון מנהל או סוד ה-cron).
4. ב-SQL Editor (ה-SQL המלא בהערה בסוף `030_backup.sql`): `vault.create_secret(...)` ו-`cron.schedule('rever-backup', '15 0,1 * * *', ...)`.
   פעמיים ב-UTC כי pg_cron ב-UTC; הפונקציה רצה רק כשבישראל 03:xx, ופעם אחת ביום.
5. בדיקה: הגדרות → 💾 גיבוי → "גיבוי עכשיו" → "✓ גיבוי אחרון: היום …".

## שחזור
```bash
# 1. הורדה: הגדרות → 💾 גיבוי → "הורדת הגיבוי האחרון" (או קובץ אחר מ-Storage → rever-backups)
node --import tsx scripts/restore-backup.mjs 2026-12-08.json.gz                          # ספירות בלבד
node --import tsx scripts/restore-backup.mjs 2026-12-08.json.gz --db "$DB_URL"           # מול היעד, בלי לכתוב
node --import tsx scripts/restore-backup.mjs 2026-12-08.json.gz --db "$DB_URL" --apply   # למסד ריק (עם כל המיגרציות)
node --import tsx scripts/restore-backup.mjs 2026-12-08.json.gz --db "$DB_URL" --apply --replace  # במקום הקיים
# גיבוי מוצפן: אותן פקודות + --key (או BACKUP_KEY בסביבה)
node --import tsx scripts/restore-backup.mjs 2026-12-08.json.gz.enc --key "$BACKUP_KEY"
```
- טרנזקציה אחת: הכל או כלום, והספירות נבדקות לפני commit. טריגרים כבויים בזמן ההכנסה (לא נוצרות משימות כפולות), מונים (bigserial) מתעדכנים.
- מומלץ קודם לפרויקט / מסד ריק, לבדוק, ורק אז `--replace` על המערכת האמיתית.
- אחרי שחזור: כל מכשיר טוען הכל מחדש (רענון). סנכרון גוגל ימשיך מהמיפוי ששוחזר.
