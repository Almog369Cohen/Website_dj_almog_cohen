# שחזור מגיבוי (runbook)

הגיבוי הלילי (`.github/workflows/rever-backup.yml`) שומר כל לילה קובץ מוצפן אחד: `rever-<תאריך>.tar.gpg`.
הקובץ נשמר 30 יום ב-GitHub Actions → rever-backup → הריצה → Artifacts.
כל ריצה גם משחזרת את הגיבוי למסד זמני וסופרת שורות. ריצה ירוקה = גיבוי שעובד.

בתוך הקובץ:
- `db.dump`: כל הטבלאות של המערכת (schema `public`), בפורמט של pg_dump.
- `storage-manifest.json`: רשימת הקבצים ב-Storage (שם, גודל, תאריך). הקבצים עצמם לא בגיבוי, ראו "קבצים" למטה.
- `counts.txt`: כמה לידים, אירועים, מוזמנים ועובדים היו בגיבוי.

## הפעלה (פעם אחת)
1. ב-GitHub: Settings → Secrets and variables → Actions:
   - **secret** `REVER_DB_URL`: מחרוזת החיבור מ-Supabase → Connect → Session pooler, עם הסיסמה של המסד.
   - **secret** `REVER_BACKUP_PASSPHRASE`: סיסמה ארוכה (20+ תווים). **לשמור עותק גם מחוץ ל-GitHub** (מנהל סיסמאות). בלעדיה אי אפשר לפתוח אף גיבוי.
   - **variable** `REVER_BACKUP_ENABLED` = `true`.
2. Actions → rever-backup → Run workflow. לוודא שהריצה ירוקה ושב-"Verify" מופיעים המספרים.
3. הריצה הלילית פועלת רק מה-branch הראשי של הריפו (כך GitHub מריץ schedule).

## שחזור
עושים קודם תמיד בפרויקט Supabase חדש / זמני, ולא על המסד החי. בודקים שם, ורק אז מחליטים.

1. מורידים את ה-Artifact של הלילה הרצוי, ופותחים:
   ```bash
   unzip rever-backup-<תאריך>.zip
   sha256sum -c rever-<תאריך>.sha256
   gpg --decrypt -o rever.tar rever-<תאריך>.tar.gpg     # מבקש את REVER_BACKUP_PASSPHRASE
   tar -xf rever.tar                                    # db.dump, storage-manifest.json, counts.txt
   ```
2. פרויקט Supabase חדש: מחרוזת החיבור (Session pooler) ל-`NEW_DB_URL`.
3. משחזרים. המסד החדש מגיע עם schema `public` ריקה, והגיבוי יוצר אותה בעצמו, אז מוחקים את הריקה קודם:
   ```bash
   psql "$NEW_DB_URL" -c "drop schema if exists public cascade"
   pg_restore --no-owner --no-privileges --exit-on-error -d "$NEW_DB_URL" db.dump
   psql "$NEW_DB_URL" -c "grant usage on schema public to anon, authenticated, service_role; grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role; grant execute on all functions in schema public to service_role"
   ```
   pg_restore בגרסה של השרת או חדשה ממנה. בלי התקנה: `docker run --rm -it -v "$PWD:/w" postgres:17 pg_restore ... /w/db.dump`.
4. בודקים שהמספרים זהים ל-`counts.txt`:
   ```bash
   psql "$NEW_DB_URL" -At -c "select 'leads=' || (select count(*) from leads) || ' event_plans=' || (select count(*) from event_plans) || ' guests=' || (select count(*) from guests) || ' members=' || (select count(*) from members)"
   ```
5. מעבירים את המערכת למסד המשוחזר:
   - פורסים את הפונקציות (rever-api, rever-mcp, rever-gcal) לפרויקט החדש: `npm run deploy:build`, ואז פריסה מ-`dist/deploy/<fn>`.
   - יוצרים את ה-bucket של הקבצים (המיגרציה 001 יוצרת אותו; אם לא קיים: להריץ את החלק של storage מ-`supabase/migrations/001_init.sql`).
   - מעדכנים באתר את כתובת השרת (SHEETS_URL) ובונים מחדש.
   - ה-SECRET של השרת נמצא ב-`app_config` ושוחזר איתו, אז האסימונים הקיימים של העובדים והזוגות ממשיכים לעבוד.
6. Google: אסימוני החיבור (`app_secrets`) לא בגיבוי. מנהל מחבר מחדש את Google בהגדרות → חיבורים (יומן, גיליונות, דרייב). אחרי שחזור, להדליק בהגדרות "מצב ניסיון קבוע", ללחוץ "בדיקה בלי לשנות", לעבור על הרשימה, ורק אז לכבות. המיפוי (`gcal_map`) שוחזר עם המסד.

## שחזור חלקי (ליד / אירוע אחד)
לא דורסים את המסד החי. משחזרים לפרויקט זמני (שלבים 1-4), ומעתיקים משם רק את השורות הרצויות. דוגמה לליד אחד עם כל מה ששייך לו:
```bash
for t in leads event_plans activities guests payments files tasks calendar_items docs expenses; do
  col=$([ "$t" = leads ] || [ "$t" = event_plans ] && echo id || echo lead_id)
  psql "$TMP_DB_URL" -At -c "\copy (select * from $t where $col = '<LEAD_ID>') to '$t.csv' csv header"
done
```
ואז `\copy ... from` לאותן טבלאות במסד החי, ליד קודם. לפני כן: ליד שנמחק בטעות ב-30 הימים האחרונים נמצא בסל המחזור (ארכיון → 🗑️ סל מחזור), ולא צריך גיבוי בכלל.

## קבצים (Storage)
הקבצים עצמם (חוזים, הצעות מחיר, קבלות) לא בגיבוי הלילי, כי הוא נשמר ב-GitHub ולא רוצים שם מסמכים. `storage-manifest.json` אומר מה היה קיים.
גיבוי קבצים: Supabase → Storage → rever-files → הורדה, פעם בחודש, לכונן פרטי. או: `supabase storage cp -r ss:///rever-files ./rever-files --experimental`.

## אם משהו נכשל
- ריצה אדומה ב-"Check secrets": חסר secret, או שהסיסמה קצרה מ-20 תווים.
- ריצה אדומה ב-"Dump": מחרוזת החיבור שגויה או שהסיסמה של המסד הוחלפה.
- ריצה אדומה ב-"Verify": הגיבוי לא משתחזר, או שאין בו אף עובד. לא סומכים על הגיבוי של הלילה הזה. בודקים את ההודעה בלוג.
