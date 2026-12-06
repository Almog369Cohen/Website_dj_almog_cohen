# רבר: עבודה משותפת על כרטיס אירוע · אפיון

> סטטוס: **טיוטה לביקורת מועצה**. אין מימוש לפני שהמועצה מאשרת.
> בסיס: `claude/rever-v2` @ e3c1e3c (כולל שלב 0: תור שינויים ששורד רענון, ניסיונות חוזרים בלקוח ובשרת, base={id}).

## 0. הדרישות (אלמוג)

1. **4 אנשים ומעלה** כותבים באותו כרטיס באותו זמן, ו**אף פעולה לא אובדת**.
2. **שינויים של אחרים נראים מיד** (שנייה, לא 15).
3. **רואים מי מחובר לכרטיס, ומי מקליד ואיפה** ("גל מקליד בלו״ז…").
4. ההרשאות נשמרות כמו היום: כספים ומחירים, מה מוסתר מהזוג, ארכיון.
5. הזוג (דף `/e`) עובד באותו מודל למשימות ולמוזמנים, ולא נחשף לשום נתון פנימי.

## 1. למה המודל הנוכחי לא מספיק

היום כל רשימה בכרטיס היא **עמודת JSON אחת**: `timeline`, `suppliers`, `checklist`/`extra_checks`/`check_meta`/`client_steps`, `client_tasks`, `payment_plan`, ובליד: `contacts`, `money_items`, `money_plan`. הלקוח שולח את **כל הרשימה** יחד עם `base`. השרת:
- מנחש מה השתנה בעזרת `merge3` (מיזוג שלושה-כיווני),
- וכותב עם CAS על `row_rev`, על כל השורה.

כל שינוי אצל מישהו מתנגש בכל שינוי אצל כל השאר, גם כשהם בפריטים אחרים. שלב 0 מכסה את זה בניסיונות חוזרים (6 בלקוח ו-5 בשרת). בבדיקה מקומית עם עיכוב רשת היו 31 התנגשויות CAS ו-9 insert כפולים בכל ריצה, וכולן מוזגו. אבל:
- ככל שיש יותר משתמשים, יש יותר סבבים. אין חסם קשיח.
- המיזוג הוא **ניחוש מתוך הבדלים**. הוא נכון היום (נבדק ב-2,520 סדרים), אבל כל שדה חדש או מבנה חדש דורשים מחשבה מחדש.
- אין דרך זולה לשלוח "מה השתנה" ב-realtime, כי היחידה הקטנה ביותר היא כל הרשימה.

## 2. ההחלטה: פריט = רשומה, לקוח שולח פעולות, השרת מבצע בטרנזקציה

### 2.1 טבלאות-בת (נבחר) מול JSON עם פעולות אטומיות

| | טבלאות-בת | JSON + `jsonb_set` בטרנזקציה |
|---|---|---|
| נעילה | שורה לכל פריט. שני אנשים בשני פריטים לא נוגעים זה בזה | כל הרשימה ננעלת לכל פעולה (`FOR UPDATE` על שורת הכרטיס) |
| הרשאה לשדה | עמודה רגילה. אפשר `CHECK`, וקל לסנן בקריאה | נתיב בתוך JSON, ובדיקה ידנית |
| realtime / delta | `rev` לכל שורה, `WHERE rev > :since` | אין delta בלי לשמור היסטוריה בצד |
| דוחות (מאזן, כספים, ספקים) | SQL רגיל | פענוח JSON בכל דוח |
| עלות מעבר | מיגרציה + projection זמני (§7) | קטנה |

**נבחר: טבלאות-בת**, כפי שאלמוג העדיף. מה שהכריע: נעילה לפי פריט, delta ל-realtime, ודוחות הכספים.

### 2.2 הטבלאות

כל טבלה כוללת את העמודות הבאות, והן לא חוזרות בפירוט:
- `lead_id` (FK ל-`leads`, עם `on delete cascade`)
- `id text` (נוצר בלקוח, uuid)
- `pos text` (מיקום, fractional index. ראו §3.4)
- `rev bigint` (גרסת הכרטיס בשינוי האחרון)
- `updated_by text`, `updated_at timestamptz`
- `deleted_at timestamptz` (tombstone ל-delta. ניקוי אחרי 30 יום)

המפתח הוא `primary key (lead_id, id)`.

| טבלה | מחליפה את | עמודות | שדות מוגבלים |
|---|---|---|---|
| `card_timeline` | `event_plans.timeline` | `time, title, who, show_client` | אין |
| `card_suppliers` | `event_plans.suppliers` | `role, name, phone, category, confirmed, show_client, supplier_id` | מנהל: `cost`. לכל הצוות (החלטה קודמת): `contract_url, contract_note` |
| `card_checks` | `checklist` + `extra_checks` + `check_meta` + `client_steps` | `key` (מזהה קבוע או מותאם), `title` (למותאם), `done, due, note, phase (before/after), client_visible` | אין |
| `lead_contacts` | `leads.contacts` | `name, role, phone` | אין |
| `money_lines` | `leads.money_items` | `service, supplier, supplier_id, price, show_client` | מחירים: `price`. כספים: `cost, cost_paid_date, cost_paid_amount, cost_paid_method, cost_paid_note` |
| `money_steps` | `leads.money_plan` (+ `payment_plan` ישן, §7) | `name, to_whom, amount, due` | כספים: `paid_date, paid_amount, paid_method, paid_note` |
| `couple_tasks` | `event_plans.client_tasks` | `title, owner, category, status, done, section, notes` | אין. הזוג עורך |
| `card_tags` | `dismissed_suggestions`, `suggested_suppliers` | `set_name, value`. PK `(lead_id, set_name, value)` | אין |
| `guests` | (כבר טבלה) | ללא שינוי | ללא שינוי |

שדות בודדים נשארים עמודות בשורות `leads` ו-`event_plans`: `requests`, `notes`, `internal_notes`, `contact_*`, `partner_*`, `after_*` (מ-`after`, שמתפרק לעמודות), `event_date`, `assigned_to` וכו'. הם משתנים באותו מודל פעולות (`set` על ישות `lead` או `event`).

לשורת `event_plans` נוספת העמודה `card_rev bigint not null default 0`. **כל פעולה שמצליחה מעלה אותה ב-1**, וה-`rev` של הפריט שנגעו בו נקבע לערך החדש. זה מה שמאפשר delta: "תן לי כל מה שהשתנה בכרטיס מאז rev X".

## 3. פעולות (ops)

### 3.1 הצורה

```jsonc
{
  "op_id": "uuid",                 // נוצר בלקוח. שליחה חוזרת = אותה פעולה, לא מבוצעת פעמיים
  "lead_id": "L1",
  "entity": "timeline",            // timeline | suppliers | checks | contacts | money_lines | money_steps | couple_tasks | tags | guests | event | lead
  "kind": "set",                   // add | set | del | move | tag_add | tag_del
  "id": "row-uuid",                // event/lead: = lead_id
  "fields": { "title": "חופה" },   // add / set: רק השדות שהמשתמש שינה
  "pos": "a0V",                    // add / move
  "seen_rev": 41                   // ה-rev של הפריט כשהמשתמש התחיל לערוך (להודעה, לא לחסימה)
}
```

הלקוח שולח **אצווה** (`ops: Op[]`). כל פעולה מבוצעת בנפרד: אחת שנדחתה לא מבטלת את האחרות. עונים עם תוצאה לכל `op_id`:

```jsonc
{ "results": [ { "op_id": "…", "status": "ok" | "dup" | "gone" | "denied" | "invalid", "notice": "גל עדכן את זה עכשיו" } ], "card_rev": 42 }
```

### 3.2 חוקי ההכרעה (השרת, על המצב העדכני, בלי base)

| מצב | תוצאה |
|---|---|
| `op_id` כבר בוצע (`applied_ops`) | `dup`, ומחזירים את התוצאה השמורה. לא מבוצע שוב |
| `add` עם id שכבר קיים | מטופל כ-`set` על השדות שנשלחו. ככה add כפול מרשת לא יוצר כפילות |
| `set` על שדה | **האחרון שמגיע לשרת קובע** (לפי סדר ביצוע בטרנזקציה). אם הפריט השתנה מאז `seen_rev` על ידי מישהו אחר **באותו שדה**, מוחזר `notice: "<שם> עדכן את זה עכשיו. השינוי שלך נשמר"` |
| `set` / `move` על פריט שנמחק (`deleted_at`) | **המחיקה גוברת**. `status: "gone"`, `notice: "<שם> מחק את הפריט"`. הלקוח מוריד את הפעולה מהתור ומציג את ההודעה. מה שהוקלד מוצג בהודעה, עם כפתור "שחזר כפריט חדש" |
| `del` על פריט שכבר נמחק | `ok` (idempotent) |
| `tag_add` / `tag_del` | קבוצה: `insert … on conflict do nothing` / `delete`. אין התנגשות |
| שדה בלי הרשאה (§4) | `denied`, והשדה לא נכתב. שדות אחרים באותה פעולה כן נכתבים, וזה כתוב ב-`notice` |
| ערך לא תקין (אורך, סוג, `CHECK`) | `invalid`, עם הודעה בעברית (כמו `PG_MESSAGES` היום) |

**אין ניחוש מיזוג.** שני אנשים בשני פריטים לא מתנגשים בכלל. שני אנשים באותו פריט ובשדות שונים כותבים שני `set` נפרדים, ושניהם נשמרים. באותו שדה: האחרון, עם הודעה.

### 3.3 הביצוע: RPC אחד בטרנזקציה

`rever_apply(p_member_id text, p_ops jsonb) returns jsonb`. זה `SECURITY DEFINER`, ונקרא רק עם service role מתוך ה-Edge Function. לכל פעולה:
1. `insert into applied_ops(op_id, member_id, at) on conflict do nothing`. אם השורה כבר הייתה, מחזירים את התוצאה השמורה.
2. `select … for update` על שורת `event_plans` של הכרטיס (נעילה קצרה, רק כדי להעלות את `card_rev`) ועל הפריט.
3. בדיקת הרשאה לכל שדה מול `field_policy` (§4), ארכיון (ליד בארכיון: רק `archived_at` למי שיש לו הרשאת מחיקה), ו-`TEXT_LIMITS`.
4. כתיבה. `card_rev := card_rev + 1`, `item.rev := card_rev`.
5. שמירת התוצאה ב-`applied_ops.result`.
6. `realtime.send(...)` (§5). ה-ping יוצא רק אחרי commit.

הנעילה על `event_plans` מסדרת את הפעולות של אותו כרטיס בתור. היא קצרה, מילישניות בתוך Postgres, אז ל-10 אנשים בכרטיס זה זניח. לכרטיסים שונים אין נעילה משותפת.

### 3.4 סדר ברשימה

`pos` הוא fractional index, מחרוזת בין שכנים (למשל ספריית `fractional-indexing`, או מימוש של 40 שורות). הוספה בסוף או גרירה כותבת רק את `pos` של הפריט שזז. שתי הוספות במקביל לאותו מקום מקבלות `pos` שונה, כי הלקוח מוסיף סיומת אקראית קצרה. אין "מערך" שצריך למזג.

לו"ז ממוין לפי `time` ואז `pos`, כמו היום.

## 4. הרשאות

טבלת `field_policy(entity, field, perm)`, כאשר `perm` הוא אחד מ: `any`, `prices`, `finance`, `admin`, `delete`, `portal`. היא נגזרת מהחוקים של היום (`PRIVATE_SUPPLIER`, `keepItemCosts`, money admin-only וכו'):
- **כתיבה:** `rever_apply` בודק כל שדה מול `memberCan`, שמועתק ל-SQL ומקבל את שורת `members`.
- **קריאה:** `rever_card(member_id, lead_id, since_rev)` מחזיר רק שדות מותרים. שדות כספים לא יוצאים בכלל, ולא רק "מוסתרים במסך".
- **ארכיון:** כמו היום. `archived_at` רק עם הרשאת מחיקה, ומחיקה סופית רק למנהל ורק מהארכיון.
- **הזוג:** לא נוגע בטבלאות האלה ישירות. ראו §8.

## 5. Realtime ו-Presence

### 5.1 ערוצים
- `card:<lead_id>`: צוות. **Broadcast** של שינויים, ו-**Presence** של מחוברים.
- `couple:<lead_id>`: הזוג. Broadcast בלבד, רק "משהו השתנה", והזוג טוען מחדש את `clientView`.

### 5.2 מה עובר בערוץ
**רק מזהים ושמות עובדים, אף פעם לא נתונים עסקיים:**
- broadcast `changed`: `{ rev, entity, ids: [...], by: "גל" }`. הלקוח מושך `rever_card(lead, since_rev)` דרך ה-Edge (עם ההרשאות שלו) ומקבל רק delta.
- presence: `{ member_id, name, at: "timeline:<item_id>:title" | null }`. "מקליד" נשלח לכל היותר פעם ב-1.5 שניות, ונמחק אחרי 4 שניות בלי הקלדה.

### 5.3 אבטחה: איך זר לא מצטרף לערוץ
המפתח `anon` ציבורי, ולכן **ערוצים פרטיים בלבד** (`private: true`) עם RLS על `realtime.messages`:
1. עובד מחובר (טוקן Code.gs תקף) מבקש מה-Edge `rt_token`. ה-Edge מנפיק **JWT קצר, ל-15 דקות**, חתום בסוד ה-JWT של הפרויקט, עם `role: authenticated`, `sub: member_id`, `rever: { staff: true }`. מתחדש אוטומטית.
2. מדיניות RLS על `realtime.messages`: `select` ו-`insert` מותרים רק כאשר `(auth.jwt()->'rever'->>'staff')::bool` ו-`realtime.topic() like 'card:%'`. לזוג: `auth.jwt()->'rever'->>'lead' = split_part(realtime.topic(), ':', 2)` ו-`topic like 'couple:%'`.
3. גם מי שהשיג JWT רואה רק מזהים ושמות עובדים. הנתונים עצמם עוברים דרך `rever_card`, שבודק טוקן והרשאות.
4. עובד שנחסם או שהוחלף לו קוד: ה-JWT פג תוך 15 דקות, ולא מונפק חדש (`pin_ver` נבדק בהנפקה).

**פתוח למועצה:** הנפקת JWT דורשת את סוד ה-JWT של הפרויקט כסוד של ה-Edge. אם הפרויקט עבר למפתחות אסימטריים, החלופה היא Realtime Authorization עם `auth.uid()` ממשתמש Supabase "צל" לכל עובד. זה יותר כבד.

### 5.4 גיבוי
polling נשאר, ומבצע delta כל 15 שניות בזמן שהכרטיס פתוח וכשחוזרים לחלון. Realtime הוא האצה, לא תנאי לנכונות.

## 6. הלקוח

- **מצב מקומי:** `card = server_state ⊕ pending_ops`. ה-reducer `applyOp(state, op)` הוא פונקציה טהורה ב-TS, באותה סמנטיקה כמו ה-SQL, ונבדק מולו (§9).
- **optimistic:** כל פעולה מוחלת מיד על המסך ונכנסת לתור.
- **תור ב-localStorage** (`rever-ops:<member_id>`): שורד רענון, סגירת טאב וניתוק. נשלח באצוות של עד 50, לפי הסדר. פעולה יוצאת מהתור רק עם תוצאה מהשרת (`ok`/`dup`/`gone`/`denied`/`invalid`). בתקלת רשת נשלח שוב עם backoff, ו-`op_id` מבטיח שאין כפילות.
- **rebase:** כל delta מהשרת מעדכן את `server_state`, והמסך = `server_state` + הפעולות שבתור מוחלות מחדש. מה שהוקלד ועוד לא נשלח נשאר על המסך.
- **מחוון שמירה** בראש הכרטיס: "נשמר ✓" / "שומר…" / "ממתין לחיבור (3)" / "לא נשמר: <סיבה>", עם כפתור "נסה שוב".
- **הקלדה בשדה טקסט:** שולחים `set` ביציאה מהשדה (כמו היום, `CommitInput`) ואחרי 800ms בלי הקלדה. presence "מקליד" כל עוד יש פוקוס והקלדה.
- **שדה שמישהו אחר שינה בזמן שאני בפוקוס:** הערך שלי נשאר בשדה. מעליו מוצג "גל שינה ל-…", ואם אשמור, ההחלטה שלי היא האחרונה. זה הצעה ב' של אלמוג, ובמודל הזה היא זולה.
- **מסך ישן מהמטמון (PWA):** `load` מחזיר `min_client`. לקוח ישן מקבל "יש גרסה חדשה" ומתרענן. השרת דוחה `upsert` של עמודות רשימה מלקוח ישן עם `code: "upgrade"`.

## 7. מעבר נתונים

`rever_migrate_cards()` היא פונקציית SQL, **idempotent**:
- לכל `event_plans` ו-`leads`: `insert … select from jsonb_array_elements(...) on conflict (lead_id, id) do nothing`. ל-`check_meta`/`checklist`/`extra_checks`/`client_steps`: איחוד לפי מפתח ל-`card_checks`.
- `pos` נוצר לפי הסדר הקיים.
- `payment_plan` הישן: נכנס ל-`money_steps` רק אם `money_plan` ריק, כדי לא ליצור כפילות. הלוגיקה מועתקת מ-"money source" שאוחד בסבבים קודמים, ותיבדק מול הקוד לפני מימוש.
- מסמנת `event_plans.cards_migrated_at`. הרצה שנייה לא משנה כלום. נבדק.

**projection זמני (מעבר בלי שבירה):** טריגר על כל טבלת-בת מחשב מחדש את עמודת ה-JSON הישנה, לפי `pos` ובלי tombstones. ככה `clientView`, הייצוא, ומסכים שעוד לא עברו ממשיכים לעבוד בלי שינוי. בלקוח החדש, עמודות ה-JSON לקריאה בלבד. הטריגר יורד בשלב 7.

בייצור אין עדיין נתונים אמיתיים, אבל המעבר נכתב ונבדק כאילו יש.

## 8. הזוג

- **משימות:** `couple_tasks` באותו מודל פעולות. ה-Edge מקבל את טוקן הזוג (`planBySession`), ומפעיל `rever_apply` עם `actor = couple:<lead_id>` ו-`field_policy` מצומצם: רק `couple_tasks`, ורק השדות שהזוג עורך היום. `client_tasks_rev` מתבטל, כי אין מה למזג.
- **מוזמנים:** כבר שורה לכל מוזמן. עוברים לאותן פעולות (add/set/del עם `op_id`). `rev` לכל מוזמן כבר קיים, ו-`MAX_GUESTS` נשאר.
- **`clientView`:** נבנה מטבלאות-הבת דרך `rever_client_view(lead_id)`, עם רשימת שדות סגורה, בדיוק כמו `clientView_` היום. הבדיקות הקיימות של "אין דליפה" (20 בדיקות portal) עוברות לרוץ מול ה-SQL.
- **realtime לזוג:** רק "השתנה". הזוג לא רואה presence של הצוות. בהמשך, אם אלמוג ירצה, אפשר להראות לצוות "הזוג מחובר".

## 9. בדיקות

| בדיקה | איך | תנאי הצלחה |
|---|---|---|
| reducer מול SQL | אותן פעולות על `applyOp` (TS) ועל `rever_apply` (Postgres) | מצב זהה, 500 רצפים אקראיים |
| כל הסדרים, 2 לקוחות | כל שילובי הסדר של שליחה, רענון ושליחה חוזרת (כמו 904 הסדרים של חוקר השורש) | כל פעולה שאושרה נמצאת במצב הסופי. שום טקסט שהוקלד לא אובד |
| 4 לקוחות | ≥1,000 סדרים אקראיים עם seed קבוע, כולל ניתוק, שליחה כפולה ומחיקה מול עריכה | כמו למעלה. `dup` לא משנה מצב. "מחיקה גוברת" עם הודעה |
| Postgres אמיתי | 4×50 פעולות במקביל על אותו כרטיס (pglite בבדיקות + Supabase branch לפני פריסה) | 200/200 מיושמות, `card_rev` = 200, בלי deadlock |
| הרשאות | כל שדה ב-`field_policy` מול כל תפקיד (מנהל / מחירים / כספים / צוות / זוג) | נכתב רק מה שמותר. קריאה לא מחזירה שדות אסורים |
| דליפה לזוג | ה-20 הקיימות מול `rever_client_view` | ללא שינוי |
| מעבר | הרצה כפולה של `rever_migrate_cards`, והשוואה ל-JSON | זהה, idempotent |
| E2E | 4 טלפונים וזוג, כרטיס חדש וקיים: הוספה, עריכה, גרירה, מחיקה מול עריכה, ניתוק רשת וחזרה (`context.setOffline`) | 100% מהפעולות, בשלוש ריצות |
| presence | 4 הקשרים: נכנסים ויוצאים, ו-"מקליד" מופיע אצל השאר תוך שנייה ונעלם תוך 4 שניות | |
| אבטחת ערוץ | הצטרפות עם `anon` בלבד, עם JWT של זוג לכרטיס אחר, ועם JWT שפג | נדחה |

pglite (Postgres ב-WASM) מריץ plpgsql ב-`npm test` בלי שרת. הבדיקה הסופית היא על Supabase branch.

## 10. מה קורה לשרתים הקיימים

| | היום | אחרי |
|---|---|---|
| **מסלול Google Sheets** (Code.gs ב-Apps Script) | שרת מלא | **יורד** (החלטת אלמוג). Code.gs מוקפא. אין מימוש של המודל החדש ב-Sheets |
| **Edge `rever-api`** | Code.gs runtime על snapshot | פעולות חדשות ב-TS ישיר, וה-SQL נעשה בתוך ה-RPC: `ops`, `card`, `rt_token`, `client_ops`. Code.gs runtime נשאר **רק** לכניסה, `setup_first`, `set_pin`, `portal_login`, `load` של שאר הטבלאות, לידים ויומן, הגדרות וצוות, קבצים. בשלב 7 גם אלה עוברים ל-TS, ו-runtime יורד |
| **Next (`access.ts`, `/api/*`)** | שרת שני שמשווה מול Code.gs | **יורד**. הייצור הוא בנייה סטטית + Edge. הבדיקות "זהה בשני השרתים" מוחלפות בבדיקות מול ה-SQL, שהוא מקור האמת היחיד |
| **`merge3` / `base` / `row_rev` / תור שלב 0** | ההגנה | נשארים ללידים ולשדות הבודדים עד שלב 7. בכרטיס עצמו: לא בשימוש |

אימות הטוקן עובר ל-TS (`verifyStaffToken`: HMAC עם אותו `SECRET`, בדיקת `pin_ver` ועובד פעיל), כדי שהמסלול החדש לא יצטרך את runtime. נבדק מול Code.gs: אותו טוקן תקף או לא תקף בשניהם.

## 11. סדר בנייה והערכת זמן

| שלב | מה | זמן |
|---|---|---|
| 1 | סכימה (מיגרציה 007): טבלאות-בת, `card_rev`, `applied_ops`, `field_policy`; `rever_migrate_cards` + projection triggers; pglite בבדיקות | 1–1.5 ימים |
| 2 | `rever_apply` + `rever_card` (delta) + הרשאות + בדיקות SQL (reducer מול SQL, הרשאות, 4×50) | 2 ימים |
| 3 | Edge: `verifyStaffToken` ב-TS, `ops`, `card`, `min_client` | 1 יום |
| 4 | לקוח: reducer, תור ב-localStorage, מחוון שמירה. כרטיס האירוע עובר לפעולות, לשונית אחר לשונית (לו"ז → ספקים → צ'קליסט → כספים → אנשי קשר). כל לשונית נפרסת לבד | 2.5–3 ימים |
| 5 | Realtime + presence: `rt_token`, RLS על `realtime.messages`, "מקליד ב-X", בדיקות אבטחת ערוץ | 1.5 ימים |
| 6 | הזוג: `couple_tasks` ומוזמנים בפעולות, `rever_client_view`, realtime לזוג | 1.5 ימים |
| 7 | ניקוי: הורדת projection ועמודות JSON, Code.gs runtime ו-`access.ts`. ספירת Sheets | 1 יום |
| | **סה"כ** | **כ-11–12 ימי עבודה** |

## 12. rollout בלי לשבור את מה שבאוויר

1. מיגרציה 007 היא **הוספה בלבד**. ה-projection שומר את עמודות ה-JSON מעודכנות, כך שהגרסה החיה ממשיכה לעבוד כמו שהיא.
2. דגל `settings.collab_v2` (ברירת מחדל: כבוי). ה-Edge החדש תומך בשני המסלולים במקביל.
3. מדליקים לכרטיס אחד או לפרויקט ניסיון (ליאל), ובודקים E2E על Supabase branch לפני הייצור.
4. מדליקים לכולם. לקוחות ישנים מקבלים "יש גרסה חדשה" (`min_client`).
5. אחרי שבוע יציב: שלב 7.

**חזרה אחורה:** כיבוי הדגל. עמודות ה-JSON מעודכנות (projection), אז המסלול הישן ממשיך מהמצב האחרון.

## 13. שאלות פתוחות למועצה

1. סוד JWT של הפרויקט ב-Edge (§5.3), או משתמשי Supabase "צל" לעובדים?
2. נעילה קצרה על `event_plans` לכל פעולה (לטובת `card_rev`) מול `sequence` לכל כרטיס. לדעתי הנעילה פשוטה ומספיקה עד עשרות משתמשים בכרטיס.
3. האם להוריד את Next/`access.ts` כבר בשלב 3? הוא לא בשימוש בייצור, וזה חוסך כפילות בשלבים 1–6.
4. האם הודעת "גל שינה ל-…" עם הערך שלי נשאר בשדה (§6) מספיקה כמימוש של הצעה ב', או שרוצים מיזוג טקסט ברמת תווים? ההמלצה שלי: לא, זה מורכב לאירועים.
