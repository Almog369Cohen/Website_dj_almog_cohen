-- 035: "להפוך למשימת צוות" מפריט-משימה ביומן Google (/tasks, "מהיומן של ליאל"). תוספות בלבד, אפשר להריץ שוב.
-- tasks.cal_item_id: הפריט ביומן שממנו נוצרה המשימה. פריט שיש לו משימה מקושרת לא מוצג שוב ברשימות המשימות
-- (הוא נשאר ביומן). בלי foreign key: פריט מגוגל יכול להימחק בסנכרון, והמשימה נשארת.
alter table tasks add column if not exists cal_item_id text;
create index if not exists tasks_cal_item_id on tasks(cal_item_id) where cal_item_id is not null;
