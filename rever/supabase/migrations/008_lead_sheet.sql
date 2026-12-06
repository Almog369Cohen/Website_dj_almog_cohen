-- 008: שדות הליד בדיוק כמו בגיליון של רבר ("טופס שאלון" + "טופס מיידי פייסבוק")
-- אין כאן שדות כסף. ההרשאות כמו שאר שדות הליד. idempotent: אפשר להריץ שוב.
-- שדות שכבר קיימים: שם הזוג = name, בטיפול של = assigned_to, טלפון = phone, מייל = email,
-- הערות = notes, שם האולם = venue, תאריך חתונה = event_date, מקור (שאלון / פייסבוק) = source.

alter table leads add column if not exists inquiry_at text;           -- תאריך פניה (כמו בגיליון: "YYYY-MM-DD HH:MM" או ISO)
alter table leads add column if not exists handling_status text;      -- סטאטוס טיפול (רשימה מההגדרות: settings.lead_statuses)
alter table leads add column if not exists call_notes text;           -- הערות שיחה
alter table leads add column if not exists event_file_url text;       -- לינק לתיק אירוע
alter table leads add column if not exists preferred_date text;       -- תאריך מועדף (טקסט חופשי: "קיץ 2027", "גמיש")
alter table leads add column if not exists guests_text text;          -- כמות מוזמנים (טווח: "בין 200-300")
alter table leads add column if not exists regions text;              -- איזורים מועדפים לאולם (JSON: מערך)
alter table leads add column if not exists location_types text;       -- סוג לוקיישן מועדף (JSON: מערך)
alter table leads add column if not exists guest_list_status text;    -- עשו רשימת מוזמנים?
alter table leads add column if not exists liked_locations text;      -- לוקיישנים ספציפיים שראיתי ואהבתי
alter table leads add column if not exists attractions text;          -- אטרקציות שאני רוצה
alter table leads add column if not exists venue_closed text;         -- סגרתם אולם (כן / לא)
alter table leads add column if not exists venue_min text;            -- מינימום אולם
alter table leads add column if not exists fb_status text;            -- פייסבוק: סטאטוס
alter table leads add column if not exists questionnaire_status text; -- פייסבוק: שאלון
alter table leads add column if not exists khalif_notes text;         -- פייסבוק: הערות כליף

-- רשימת "סטאטוס טיפול" שאפשר לערוך בהגדרות (JSON: מערך טקסטים). ריק = ברירת המחדל שבקוד
alter table settings add column if not exists lead_statuses text;
