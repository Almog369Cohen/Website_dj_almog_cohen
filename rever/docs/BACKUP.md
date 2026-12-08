# גיבוי לילי (rever-backup)

כל לילה ב-03:15 (שעון ישראל) הפונקציה `rever-backup` קוראת את כל טבלאות המערכת (בעמודים, מעבר ל-1,000 שורות) ושומרת קובץ אחד מכווץ:
`rever-backups/daily/YYYY-MM-DD.json.gz` (bucket פרטי). פורמט ושחזור: `supabase/functions/_shared/backupFormat.ts`.

- **מה בגיבוי:** כל טבלאות `public` כולל `app_config` / `app_secrets` (בלעדיהם קישורי הלקוחות והחיבור לגוגל לא חוזרים).
  לא בגיבוי: `rate_hits`, `app_locks` (זמניים), `row_deletes` (יומן מחיקות לסנכרון). **קבצים שהועלו ל-Storage (rever-files) לא בגיבוי הזה.**
- **שמירה:** 30 הימים האחרונים + ה-1 בכל חודש ל-12 חודשים. החדש ביותר לא נמחק אף פעם.
- **פרטיות:** ה-bucket `public = false` ובלי שום מדיניות על `storage.objects` (רק service_role). אם מישהו יהפוך אותו לציבורי, הגיבוי נעצר עם הודעה בהגדרות.
  הורדה: רק מנהל, בהגדרות → 💾 גיבוי, בקישור חתום ל-2 דקות.
- **סטטוס:** `app_config.backup_last` (זמן, גודל, ספירה לכל טבלה). שגיאה: `app_config.backup_error`. מוצג בהגדרות למנהל.

## הקמה (פעם אחת)
1. מיגרציה `030_backup.sql` (ה-bucket).
2. Secret לפונקציות: `BACKUP_CRON_SECRET` = מחרוזת אקראית ארוכה.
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
```
- טרנזקציה אחת: הכל או כלום, והספירות נבדקות לפני commit. טריגרים כבויים בזמן ההכנסה (לא נוצרות משימות כפולות), מונים (bigserial) מתעדכנים.
- מומלץ קודם לפרויקט / מסד ריק, לבדוק, ורק אז `--replace` על המערכת האמיתית.
- אחרי שחזור: כל מכשיר טוען הכל מחדש (רענון). סנכרון גוגל ימשיך מהמיפוי ששוחזר.
