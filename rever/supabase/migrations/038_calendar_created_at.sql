-- 038: מתי נוצר פריט ביומן אצלנו (calendar_items.created_at). additive, idempotent.
-- בשביל ההמרה האוטומטית של משימות / פולואפ מהיומן למשימות צוות (rever-gcal, autoTasks): רק פריטים שנוצרו אחרי app_config.cal_autotask_since.
-- שורות קיימות נשארות בלי ערך (לא ממירים רטרואקטיבית); שורות חדשות מקבלות now().
alter table calendar_items add column if not exists created_at timestamptz;
alter table calendar_items alter column created_at set default now();
