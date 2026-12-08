-- 030: גיבוי לילי (rever-backup). bucket פרטי לגמרי: public = false ובלי שום מדיניות על storage.objects ל-anon / authenticated,
-- כך שרק service_role (הפונקציה) קורא וכותב. הורדה: רק מנהל, דרך הפונקציה, בקישור חתום ל-2 דקות. תוספת בלבד.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rever-backups', 'rever-backups', false, 209715200, array['application/gzip'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- תזמון (פעם אחת, ידנית ב-SQL Editor, אחרי פריסת הפונקציה וקביעת הסוד BACKUP_CRON_SECRET; לא כאן כי צריך את כתובת הפרויקט והסוד):
--   select vault.create_secret('<אותו ערך כמו BACKUP_CRON_SECRET>', 'rever_backup_cron');
--   select cron.schedule('rever-backup', '15 0,1 * * *', $$
--     select net.http_post(url := 'https://<project-ref>.supabase.co/functions/v1/rever-backup/cron',
--       headers := jsonb_build_object('x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'rever_backup_cron')),
--       timeout_milliseconds := 120000)
--   $$);
-- פעמיים (00:15 ו-01:15 UTC) כי pg_cron ב-UTC: הפונקציה רצה רק כשבישראל 03:xx, כלומר 03:15 גם בחורף וגם בקיץ, ופעם אחת ביום.
