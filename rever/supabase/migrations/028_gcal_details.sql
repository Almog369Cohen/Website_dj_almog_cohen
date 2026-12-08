-- 028: תוכן של אירוע מיומן Google (קריאה בלבד, מגוגל למערכת): תיאור / הערות, מי יצר, מארגן, קישור לגוגל, אירוע חוזר.
-- נקבעים רק בסנכרון (rever-gcal, fromEvent). Code.gs שומר את הערך הקודם בכל עדכון מהמערכת, ולא נכתבים לגוגל (itemBody).
-- members.google_email: "מייל Google" של עובד, כדי להציג "נוצר ע״י <שם>" במקום מייל. תוספת בלבד.
alter table calendar_items add column if not exists description text;
alter table calendar_items add column if not exists creator_email text;
alter table calendar_items add column if not exists organizer_email text;
alter table calendar_items add column if not exists html_link text;
alter table calendar_items add column if not exists recurring_event_id text;
alter table members add column if not exists google_email text;
