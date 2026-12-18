/**
 * רבר הפקות · השרת של המערכת, בתוך גוגל שיטס (Apps Script)
 * ─────────────────────────────────────────────────────────
 * הגיליון הזה הוא מסד הנתונים: כל סוג מידע בלשונית משלו.
 * הקוד בודק את הקוד האישי של כל עובד ומחזיר לו רק את מה שמותר לו
 * (מחירים / כספים / מחיקה / תבניות), כך שהמספרים לא נשלחים למי שאין לו הרשאה.
 *
 * התקנה (פעם אחת):
 *   1. תוספים ← Apps Script ← להדביק את כל הקובץ הזה במקום מה שיש ← שמירה
 *   2. לבחור למעלה את הפונקציה setup ← הפעלה ← לאשר הרשאות
 *   3. פריסה ← פריסה חדשה ← סוג: אפליקציית אינטרנט
 *        הפעלה בתור: אני · למי יש גישה: כל אחד ← פריסה
 *   4. להעתיק את כתובת אפליקציית האינטרנט (…/exec) ולשלוח אותה
 *
 * אל תשנו את שמות הלשוניות או את שורת הכותרות.
 */

var VERSION = 1;
var SESSION_HOURS = 12;
var REMEMBER_DAYS = 14; // "זכור את המכשיר הזה": אסימון ל-14 יום (רק כשביקשו). החלפת קוד / השבתת עובד מבטלים אותו
var MAX_TRIES = 5; // טעויות לפני השהיה
var DELAY_SEC = 30, DELAY_MAX_MIN = 15; // השהיה הדרגתית אחרי 5 טעויות: 30 שנ׳, דקה, 2… עד רבע שעה (לא נעילה ליממה)
var DEVICE_DAYS = 180; // מכשיר מוכר ("זכור"): עוקף את ההשהיה (עדיין צריך את הקוד)
var TRUSTED_MAX_FAILS = 10; // גם מכשיר מוכר: מ-10 טעויות ברצף ההשהיה חלה עליו
var LONG_LOCK_FAILS = 20, LONG_LOCK_MIN = 60; // 20 טעויות ברצף: נעילה של שעה
var GENERIC_ERROR = "משהו השתבש. רעננו את הדף ונסו שוב";
var PIN_ITER = 120000; // PBKDF2-SHA256

/** טבלה → [שם הלשונית, [[מפתח, כותרת בעברית], ...]] */
var TABLES = {
  leads: ["לידים", [["id", "מזהה"], ["name", "שם"], ["phone", "טלפון"], ["email", "אימייל"], ["event_type", "סוג אירוע"], ["event_date", "תאריך אירוע"], ["guests", "מוזמנים"], ["venue", "מקום"], ["source", "מקור"], ["status", "סטטוס"], ["price", "מחיר"], ["next_followup", "פולואפ הבא"], ["followup_note", "מה לעשות בפולואפ"], ["pending_message", "הודעה מתוזמנת"], ["last_contact", "קשר אחרון"], ["notes", "הערות"], ["assigned_to", "מטפל"], ["lost_reason", "סיבה שלא נסגר"], ["contacts", "אנשי קשר נוספים"], ["money_items", "סכומים ללקוח"], ["money_plan", "תוכנית תשלומים"], ["created_at", "נוצר"], ["row_rev", "גרסת שורה"], ["updated_by", "עודכן על ידי"], ["archived_at", "בארכיון"], ["inquiry_at", "תאריך פניה"], ["handling_status", "סטאטוס טיפול"], ["call_notes", "הערות שיחה"], ["event_file_url", "לינק לתיק אירוע"], ["preferred_date", "תאריך מועדף"], ["guests_text", "כמות מוזמנים"], ["regions", "איזורים מועדפים לאולם"], ["location_types", "סוג לוקיישן מועדף"], ["guest_list_status", "עשו רשימת מוזמנים?"], ["liked_locations", "לוקיישנים ספציפיים שראיתי ואהבתי"], ["attractions", "אטרקציות שאני רוצה"], ["venue_closed", "סגרתם אולם"], ["venue_min", "מינימום אולם"], ["fb_status", "סטאטוס פייסבוק"], ["questionnaire_status", "שאלון"], ["khalif_notes", "הערות כליף"], ["rever_pct", "אחוז רבר"], ["fee_type", "שכר הפקה: סוג"], ["fee_value", "שכר הפקה: ערך"], ["fee_vat", "שכר הפקה: מעמ"], ["exp_fee_type", "שכר הפקה צפוי: סוג"], ["exp_fee_value", "שכר הפקה צפוי: ערך"], ["exp_fee_vat", "שכר הפקה צפוי: מעמ"], ["dup_suspect", "אולי כפול"], ["dup_ok", "סומנו כחתונות שונות"], ["deleted_at", "נמחק (סל מחזור)"], ["deleted_by", "נמחק על ידי"], ["merged_into", "אוחד לתוך"], ["merge_moved", "הועבר באיחוד"], ["fee_show_client", "שכר הפקה: להציג ללקוח"], ["sheet_notes", "הערות מגיליון האירועים (פנימי)"], ["guests_commit", "התחייבות לכמות אנשים"]]],
  activities: ["היסטוריה", [["id", "מזהה"], ["lead_id", "ליד"], ["kind", "סוג"], ["text", "תיאור"], ["at", "מתי"], ["by", "מי"]]],
  calendar_items: ["יומן", [["id", "מזהה"], ["kind", "סוג"], ["title", "כותרת"], ["start", "מתי"], ["location", "מקום"], ["lead_id", "ליד"], ["ends_at", "עד"], ["cat", "קטגוריה"], ["gcal_id", "מזהה ביומן גוגל"], ["row_rev", "גרסת שורה"], ["source", "מקור"], ["all_day", "כל היום"], ["updated_at", "עודכן"], ["done_at", "הושלם"], ["description", "תיאור (מגוגל)"], ["creator_email", "נוצר ע״י (מגוגל)"], ["organizer_email", "מארגן (מגוגל)"], ["html_link", "קישור לגוגל"], ["recurring_event_id", "אירוע חוזר (מגוגל)"]]],
  templates: ["תבניות", [["id", "מזהה"], ["name", "שם"], ["description", "מתי משתמשים"], ["body", "הודעה"], ["sort", "סדר"]]],
  payments: ["תשלומים", [["id", "מזהה"], ["lead_id", "ליד"], ["kind", "סוג"], ["amount", "סכום"], ["date", "תאריך"], ["method", "אמצעי"], ["note", "הערה"], ["row_rev", "גרסת שורה"]]],
  expenses: ["הוצאות", [["id", "מזהה"], ["date", "תאריך"], ["amount", "סכום"], ["category", "קטגוריה"], ["supplier", "ספק"], ["note", "הערה"], ["lead_id", "אירוע"]]],
  docs: ["מסמכים", [["id", "מזהה"], ["lead_id", "ליד"], ["type", "סוג"], ["number", "מספר"], ["amount", "סכום"], ["date", "תאריך"], ["status", "סטטוס"], ["show_client", "מוצג ללקוח"]]],
  settings: ["הגדרות", [["id", "מזהה"], ["business_name", "שם העסק"], ["owner_name", "שם בהודעות"], ["whatsapp_mode", "שליחת וואטסאפ"], ["make_webhook_url", "Make webhook"], ["vat_rate", "מעמ"], ["sheet_url", "גיליון לידים"], ["sheet_map", "מיפוי עמודות"], ["sheet_auto", "משיכה אוטומטית"], ["sheet_last_pull", "משיכה אחרונה"], ["contact_phone", "טלפון לפניות לקוחות"], ["calendar_cats", "קטגוריות יומן"], ["labels", "טקסטים"], ["lead_statuses", "סטאטוסי טיפול"], ["task_template", "תבנית משימות לאירוע"], ["client_task_template", "תבנית משימות הזוג"], ["supplier_layout", "תצוגת ספקים לזוג – ברירת מחדל"], ["task_view", "תצוגת משימות לצוות"], ["lead_views", "תצוגות לידים משותפות"], ["check_template", "תבנית צ'קליסט"], ["task_bundles", "מקבצים"]]],
  members: ["צוות", [["id", "מזהה"], ["name", "שם"], ["title", "תפקיד"], ["phone", "טלפון"], ["role", "הרשאה"], ["can_prices", "מחירים"], ["can_finance", "כספים"], ["can_delete", "מחיקה"], ["can_templates", "תבניות"], ["can_portal", "קישור ללקוח"], ["can_admin_mode", "מצב מנהל"], ["can_vault", "כספת"], ["can_rules", "חוקים אוטומטיים"], ["active", "פעיל"], ["created_at", "נוצר"], ["pin_hash", "קוד מוצפן"], ["failed_attempts", "ניסיונות שגויים"], ["locked_until", "נעול עד"], ["last_login", "כניסה אחרונה"], ["login_seq", "מספר ניסיון"], ["pin_ver", "גרסת קוד אישי"], ["tok_ver", "גרסת התחברות"], ["task_view", "תצוגת משימות"], ["google_email", "מייל Google"]]],
  guests: ["מוזמנים", [["id", "מזהה"], ["lead_id", "אירוע"], ["name", "שם"], ["phone", "טלפון"], ["side", "צד"], ["group_name", "קבוצה"], ["count", "כמות"], ["rsvp", "אישור הגעה"], ["table_no", "שולחן"], ["arrived", "הגיעו בפועל"], ["kids", "ילדים"], ["notes", "הערות"], ["added_by", "נוסף על ידי"], ["created_at", "נוצר"], ["rev", "גרסה"]]],
  files: ["קבצים", [["id", "מזהה"], ["lead_id", "אירוע"], ["supplier_id", "ספק"], ["kind", "סוג"], ["name", "שם"], ["path", "נתיב בקבצים"], ["url", "קישור"], ["size", "גודל"], ["uploaded_by", "הועלה על ידי"], ["created_at", "נוצר"], ["links", "שייך ל (כספים / תשלומים)"], ["kind_text", "סוג (אחר)"]]],
  tasks: ["משימות צוות", [["id", "מזהה"], ["title", "משימה"], ["assignee", "אחראי"], ["due", "עד מתי"], ["status", "סטטוס"], ["lead_id", "ליד / אירוע"], ["notes", "הערות"], ["created_by", "נוצר על ידי"], ["created_at", "נוצר"], ["row_rev", "גרסת שורה"], ["template_id", "מתבנית"], ["due_manual", "יעד נערך ביד"], ["who", "מי עושה (זוג / הפקה)"], ["stage", "שלב"], ["done_at", "בוצע ב"], ["cal_item_id", "מפריט ביומן"], ["archived_at", "בארכיון"], ["sort_order", "סדר"], ["due_time", "שעה"]]],
  suppliers: ["קטלוג ספקים", [["id", "מזהה"], ["category", "קטגוריה"], ["name", "שם"], ["instagram", "אינסטגרם"], ["phone", "טלפון (פנימי)"], ["notes", "הערות (פנימי)"], ["active", "פעיל"], ["contract_url", "חוזה (קישור)"], ["contract_note", "הערת חוזה"], ["contract_until", "חוזה בתוקף עד"], ["row_rev", "גרסת שורה"], ["includes", "מה השירות כולל"], ["contact_name", "איש קשר"], ["region", "אזור"], ["price_min", "מחיר מ (פנימי)"], ["price_max", "מחיר עד (פנימי)"], ["created_at", "נוסף"], ["merged_into", "אוחד לתוך"], ["merge_moved", "הועבר באיחוד"], ["social_url", "עמוד לרשתות"], ["rever_price", "מחירון REVER (פנימי)"], ["location", "מיקום"], ["location_type", "סוג לוקיישן"], ["capacity", "כמויות אנשים"], ["venue_info", "פרטי אולם"], ["price_per_head", "מחיר לראש (פנימי)"], ["commission", "עמלה (פנימי)"], ["click_producer", "מפיק בקליק (פנימי)"]]],
  event_plans: ["אירועים", [["id", "ליד"], ["timeline", "לוז"], ["suppliers", "ספקים"], ["checklist", "צקליסט"], ["extra_checks", "פריטים נוספים"], ["check_meta", "פרטי צקליסט"], ["contact_name", "איש קשר"], ["contact_phone", "טלפון איש קשר"], ["requests", "בקשות מיוחדות"], ["notes", "הערות"], ["after", "אחרי האירוע"], ["portal_token", "קוד קישור ללקוח"], ["portal_enabled", "קישור פעיל"], ["portal_sections", "מה הלקוח רואה"], ["portal_seen_at", "הלקוח צפה"], ["client_steps", "שלבים ללקוח"], ["payment_plan", "תוכנית תשלומים"], ["contract_status", "חוזה"], ["internal_notes", "הערות פנימיות"], ["portal_code", "קוד כניסה ללקוח"], ["portal_code_ver", "גרסת קוד"], ["portal_fails", "ניסיונות שגויים"], ["portal_locked_until", "נעול עד"], ["client_tasks", "משימות הזוג"], ["client_tasks_rev", "גרסת משימות"], ["partner_a", "בן/בת זוג א"], ["partner_b", "בן/בת זוג ב"], ["dismissed_suggestions", "הצעות שנסגרו"], ["suggested_suppliers", "ספקים מוצעים"], ["updated_at", "עודכן"], ["portal_seq", "מספר ניסיון כניסה"], ["row_rev", "גרסת שורה"], ["updated_by", "עודכן על ידי"], ["supplier_layout", "תצוגת ספקים לזוג"], ["gantt", "גאנט (מהשיטס)"], ["gantt_at", "גאנט נקרא"], ["drive_files", "קבצים נוספים מהדרייב"], ["gantt_rows", "גאנט האירוע (ברבר)"]]],
  tombstones: ["נמחקו", [["id", "מזהה"], ["tbl", "טבלה"], ["row_id", "שורה"], ["at", "מתי"], ["by", "מי"]]]
};
var NUMBERS = { arrived: 1, kids: 1, count: 1, size: 1, guests: 1, price: 1, rever_pct: 1, fee_value: 1, exp_fee_value: 1, amount: 1, vat_rate: 1, sort: 1, failed_attempts: 1, portal_code_ver: 1, portal_fails: 1, client_tasks_rev: 1, rev: 1, login_seq: 1, portal_seq: 1, pin_ver: 1, tok_ver: 1, row_rev: 1, price_min: 1, price_max: 1, rever_price: 1, price_per_head: 1, sort_order: 1 };
var BOOLS = { can_prices: 1, can_finance: 1, can_delete: 1, can_templates: 1, can_portal: 1, can_admin_mode: 1, can_vault: 1, can_rules: 1, active: 1, sheet_auto: 1, portal_enabled: 1, show_client: 1, all_day: 1, fee_show_client: 1, due_manual: 1 };
// טבלאות עם גרסת שורה: שמירה במקביל = התנגשות שנשלחת שוב וממוזגת, לא דריסה (חייב להתאים ל-CAS_FIELDS ב-runtime.ts ול-access.ts)
var VERSIONED = { leads: 1, event_plans: 1, tasks: 1, calendar_items: 1, suppliers: 1, payments: 1 };
var PORTAL_FIELDS = ["portal_token", "portal_enabled", "portal_sections", "client_steps", "portal_code", "portal_code_ver"];
// נכתבים רק דרך מסלולים ייעודיים (צפייה, כניסה, שמירת משימות), לא בשמירה רגילה
/** שדות שבהם "האחרון קובע" (חותמות זמן שכל שמירה מעדכנת): לא נחשבים התנגשות. חייב להתאים ל-LWW_FIELDS ב-access.ts */
var LWW_FIELDS = { updated_at: 1, last_contact: 1 };
var TEXT_LIMITS = { notes: 5000, requests: 5000, internal_notes: 5000, followup_note: 1000, pending_message: 5000, name: 200, venue: 200, contact_name: 120, body: 5000, title: 300, description: 1000, sheet_notes: 2000 };
var GUARDED = ["portal_seen_at", "portal_fails", "portal_locked_until", "portal_seq", "client_tasks", "client_tasks_rev", "dismissed_suggestions", "gantt", "gantt_at"]; // gantt: רק השרת כותב (מהשיטס)
var SERVER_ONLY = ["portal_fails", "portal_locked_until", "portal_seq"];
// שדות הגישה של הלקוח: כל שינוי בהם חייב להעלות את portal_code_ver באחד (עותק ישן לא מחזיר קוד שהוחלף)
var ACCESS = ["portal_code", "portal_token", "portal_enabled"];
function normAcc_(v) { return v === undefined || v === null || v === "" ? null : v === true || v === "TRUE" ? true : v === false || v === "FALSE" ? false : String(v); }
function accessChanged_(row, prev) { return ACCESS.some(function (k) { return normAcc_(row[k]) !== normAcc_(prev[k]); }); }
function staleAccess_(row, prev) {
  var inV = Number(row.portal_code_ver) || 0, cur = Number(prev.portal_code_ver) || 0;
  return inV < cur || (accessChanged_(row, prev) && inV !== cur + 1);
}
var FINANCE = { payments: 1, docs: 1 }; // תשלומי לקוחות: עם "מחירים"
var VAULT = { expenses: 1 }; // הוצאות העסק (הכספת): "כספת" + מצב מנהל פתוח
/** שכר הפקה ואחוז רבר: רק במצב מנהל (אסימון קצר אחרי הקלדת הקוד שוב). בלי האסימון לא נשלחים בכלל, גם לא למנהל */
var FEE_FIELDS = ["rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat", "fee_show_client"];
/** שכר הפקה "% בנוסף לעסקה" הוא חלק ממה שהזוג משלם: מי שרואה מחירים רואה אותו (כדי שהסה"כ יהיה זהה לכולם) */
var FEE_CLIENT_FIELDS = ["fee_type", "fee_value", "fee_vat", "fee_show_client"];
var FEE_ITEM_ID = "fee", FEE_ITEM_LABEL = "שכר הפקה";
/**
 * שורת "שכר הפקה" בסכומים (חייב להתאים ל-feeItem ב-src/lib/money.ts): רק שכר שנסגר מסוג "% בנוסף לעסקה".
 * המחירים בשורות כוללים מע"מ, אז שכר שהוזן "לפני מע"מ" מומר לכולל. ללקוח: רק אם סומן fee_show_client
 */
function feeItem_(lead, vatRate) {
  if (!lead || lead.fee_type !== "pct_plus") return null;
  var v = Number(lead.fee_value) || 0, rate = Number(vatRate) || 18;
  if (!v) return null;
  var amount = Math.round(((Number(lead.price) || 0) * v) / 100);
  if (!amount) return null;
  var gross = lead.fee_vat === "excl" ? Math.round(amount * (1 + rate / 100)) : amount;
  return { id: FEE_ITEM_ID, service: FEE_ITEM_LABEL, price: gross, show_client: lead.fee_show_client === true };
}
var PRIVATE_MEMBER = { pin_hash: 1, failed_attempts: 1, locked_until: 1, last_login: 1, login_seq: 1, pin_ver: 1, tok_ver: 1 };

var DEFAULT_TEMPLATES = [
  ["t1", "👋 הודעת היכרות", "לליד חדש, בפעם הראשונה", "היי {שם}! 🎉 כאן {השם שלי} מ{עסק}. ראינו שהשארתם פרטים ל{אירוע} ב-{תאריך}, מזל טוב! מתי נוח לכם לשיחה קצרה?", 1],
  ["t2", "🔁 פולואפ: לא ענו", "אחרי 2 ימים בלי תשובה", "היי {שם} 😊 רק מוודאת שההודעה הקודמת הגיעה. נשמח לשמוע על ה{אירוע} ולהתאים לכם הצעה. מתאים לכם לדבר מחר בערב?", 2],
  ["t3", "📅 אישור פגישה", "יום לפני הפגישה, עם שעה ומקום", "היי {שם}, רק מזכירה שנפגשים {פגישה}. מחכים לכם! אם משהו משתנה, תכתבו לי כאן 🙏", 3],
  ["t4", "📄 בדיקה אחרי הצעת מחיר", "3 ימים אחרי שליחת ההצעה", "היי {שם}, רציתי לבדוק אם יצא לכם לעבור על הצעת המחיר ששלחנו. יש שאלות? אשמח לעבור עליה יחד בטלפון.", 4],
  ["t5", "💳 תזכורת מקדמה", "אחרי שסגרו", "היי {שם}, איזה כיף שסגרנו! 🥂 כדי לשריין את התאריך ({תאריך}) נשמח לקבל את המקדמה. פרטי ההעברה מצורפים.", 5],
  ["t6", "🙏 תודה אחרי האירוע", "בקשת המלצה וביקורת בגוגל", "היי {שם}, תודה שבחרתם בנו! היה אירוע מדהים ❤️ נשמח מאוד אם תכתבו לנו כמה מילים בגוגל, זה עוזר לנו המון.", 6]
];

/* ───────────── התקנה ───────────── */

/** יוצר את כל הלשוניות והכותרות. אפשר להריץ שוב בלי לאבד מידע. */
/** עמודות ישנות שכבר לא בשימוש (רבר היא חברת הפקות, לא דיג'יי): נמחקות מגיליון קיים */
var OBSOLETE = { event_plans: ["שירי חובה", "אסור לנגן", "רגעים", "ציוד", "must_songs", "no_songs", "moments", "equipment"] };
function removeColumns_(sh, names) {
  if (!names.length || !sh.getLastColumn()) return;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  for (var i = head.length - 1; i >= 0; i--) if (names.indexOf(String(head[i])) >= 0) sh.deleteColumn(i + 1);
}

function setup() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(TABLES).forEach(function (t) {
    var name = TABLES[t][0], cols = TABLES[t][1];
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    removeColumns_(sh, OBSOLETE[t] || []);
    var have = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
    var missing = cols.filter(function (c) { return have.indexOf(c[1]) < 0 && have.indexOf(c[0]) < 0; });
    if (missing.length) {
      var start = have.filter(String).length + 1;
      sh.getRange(1, start, 1, missing.length).setValues([missing.map(function (c) { return c[1]; })]);
    }
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight("bold").setBackground("#14171f").setFontColor("#ffffff");
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setNumberFormat("@"); // הכל טקסט: טלפונים ותאריכים לא משתנים
    sh.setRightToLeft(true);
  });
  if (!readTable_("settings").length) writeRow_("settings", { id: "main", business_name: "רבר הפקות", owner_name: "", whatsapp_mode: "link", vat_rate: 18 });
  if (!readTable_("templates").length) DEFAULT_TEMPLATES.forEach(function (r) { writeRow_("templates", { id: r[0], name: r[1], description: r[2], body: r[3], sort: r[4] }); });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty("SECRET")) props.setProperty("SECRET", Utilities.getUuid() + Utilities.getUuid());
  var blank = ss.getSheetByName("Sheet1") || ss.getSheetByName("גיליון1");
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
  return "✓ הגיליון מוכן. עכשיו: פריסה ← פריסה חדשה ← אפליקציית אינטרנט";
}

/* ───────────── בקשות מהמערכת ───────────── */

function doGet() {
  return json_({ ok: true, app: "rever", version: VERSION });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return json_({ error: "בקשה לא תקינה" }); }
  try {
    return json_(handle_(req));
  } catch (x) {
    // רק הודעות שלנו (err_) מגיעות למסך. כל שגיאה אחרת (תקלה בקוד / בגוגל) = הודעה כללית, בלי פרטים פנימיים
    if (x && x.mine) return json_({ error: String(x.message), code: x.code, remaining: typeof x.remaining === "number" ? x.remaining : undefined }); // remaining: רק בכניסת הזוג
    try { console.error(x); } catch (y) {}
    return json_({ error: GENERIC_ERROR });
  }
}

function handle_(req) {
  var a = req.action;
  if (a === "staff") return { staff: publicStaff_(), setup: readTable_("members").length === 0 };
  if (a === "setup_first") return setupFirst_(req.name, req.pin, !!req.remember);
  if (a === "login") { throttle_("staff_login", 60); return login_(req.staff_id, req.pin, !!req.remember, req); }
  if (a === "owner_setup") { throttle_("staff_login", 60); return ownerSetup_(req.staff_id, req.setup, req.pin, !!req.remember, req); }
  // ---- הזוג (בלי קוד עובד): כניסה, צפייה, שמירת המשימות שלהם בלבד ----
  // מסך הכניסה של הזוג (לפני הקוד): רק שם העסק וטלפון העסק (clientPublic_), בלי שום פרט על אירוע
  if (a === "portal_public") return portalGuard_(function () { throttle_("public", 300); return clientPublic_(readTable_("settings")[0]); });
  if (a === "portal_login") return portalGuard_(function () { throttle_("login", 60); return portalLogin_(req.portal_token, req.code); });
  if (a === "portal_view") return portalGuard_(function () { throttle_("view", 600); return portalView_(req.session); });
  if (a === "portal_tasks") return portalGuard_(function () { throttle_("tasks", 300); return portalTasks_(req.session, req); });
  if (a === "portal_guests") return portalGuard_(function () { throttle_("guests", 300); return portalGuests_(req.session); });
  if (a === "portal_guests_save") return portalGuard_(function () { throttle_("guests", 300); return portalGuestsSave_(req.session, req); });
  var me = authAm_(req.token, req.am);
  if (me.ai && (AI_ACTIONS.indexOf(a) < 0 || (a === "upsert" && AI_TABLES.indexOf(req.table) < 0))) throw err_("לא זמין בחיבור ה-AI");
  if (a === "me") return { me: publicMember_(me) };
  if (a === "logout_all") return withLock_(function () { return logoutAll_(me, req.staff_id); });
  if (a === "logout") return logout_(req.token);
  if (a === "admin_mode_unlock") { throttle_("staff_login", 60); return adminModeUnlock_(me, req.pin); }
  if (a === "load") {
    // סשן מתארך בזמן שימוש: אחרי חצי מהזמן, הטעינה (כל דקה כשהמסך פתוח) מחזירה אסימון חדש
    // סשן מתארך בזמן שימוש: אחרי חצי מהזמן מקבלים אסימון חדש, באותו אורך (12 שעות, או 30 יום עם "זכור")
    var tk = verifyToken_(req.token), renew = tk && !tk.a && tk.exp - Date.now() < tokenMs_(tk.r) / 2 ? makeToken_(me.id, me.pin_ver, tk.r, false, tk.j) : undefined;
    var db = loadAll_(me), gone = db.__gone;
    delete db.__gone;
    return { db: db, gone: gone, sheet_url: me.role === "admin" ? SpreadsheetApp.getActive().getUrl() : null, renew: renew, pk: permKey_(me) };
  }
  if (a === "upsert") return withLock_(function () { var r = upsert_(me, req.table, req.row, req.base); return { ok: true, notice: r && r.notice }; });
  if (a === "remove") return withLock_(function () { remove_(me, req.table, req.id); return { ok: true }; });
  if (a === "set_pin") return withLock_(function () { var tk = verifyToken_(req.token); return setPin_(me, req.staff_id, req.pin, req.old_pin, !!(tk && tk.r)); });
  if (a === "portal_preview") { var pv = portalPreview_(req.portal_token); if (!can_(me, "prices")) { delete pv.view.payments; pv.view.sections.payments = false; } return pv; } // תצוגה מקדימה: רק עובד מחובר
  if (a === "guests_save") return staffGuestsSave_(me, req);
  if (a === "portal_logout_all") return withLock_(function () { return portalLogoutAll_(me, String(req.id || "")); });
  if (a === "tasks_save") return withLock_(function () { if (leadGone_(req.id)) throw err_("הליד נמחק", "gone"); return saveTasks_(findRow_("event_plans", req.id) || { id: req.id }, req, false); });
  if (a === "my_prefs") return withLock_(function () { return myPrefs_(me, req); });
  if (a === "leads_bulk") return withLock_(function () { return leadsBulk_(me, req.items, req.note); });
  if (a === "cal_done") return withLock_(function () { return calDone_(me, String(req.id || ""), req.done === true); });
  if (a === "cal_link") return withLock_(function () { return calLink_(me, String(req.id || ""), req.lead_id ? String(req.lead_id) : ""); });
  if (a === "cal_recat") return withLock_(function () { return calRecat_(me, String(req.from || ""), String(req.to || "")); });
  if (a === "lead_dup_dismiss") return withLock_(function () { return dupDismiss_(me, String(req.a || ""), String(req.b || "")); });
  if (a === "lead_merge") return withLock_(function () { return mergeLeads_(me, String(req.keep || ""), String(req.other || ""), req.role); });
  if (a === "supplier_merge") return withLock_(function () { return supplierMerge_(me, String(req.keep || ""), String(req.other || "")); });
  if (a === "supplier_unmerge") return withLock_(function () { return supplierUnmerge_(me, String(req.id || "")); });
  if (a === "recycle_list") return withLock_(function () { return recycleList_(me); });
  if (a === "lead_restore") return withLock_(function () { return leadRestore_(me, String(req.id || "")); });
  if (a === "lead_purge") return withLock_(function () { return leadPurge_(me, String(req.id || "")); });
  throw err_("הפעולה לא מוכרת. רעננו את הדף (אולי יש גרסה חדשה) ונסו שוב");
}

/* ───────────── כניסה ───────────── */

function setupFirst_(name, pin, remember) {
  return withLock_(function () {
    if (readTable_("members").length) throw err_("המערכת כבר הוגדרה");
    if (!name || !validNewPin_(pin)) throw err_("שם וקוד של 6-8 ספרות");
    var id = Utilities.getUuid();
    writeRow_("members", { id: id, name: String(name).trim(), title: "בעלים", role: "admin", can_prices: true, can_finance: true, can_delete: true, can_templates: true, can_admin_mode: true, can_vault: true, active: true, created_at: new Date().toISOString(), pin_hash: hashPin_(pin), failed_attempts: 0 });
    return { ok: true, id: id, token: makeToken_(id, 0, remember) };
  });
}

function login_(staffId, pin, remember, req) {
  if (!validPin_(pin)) throw err_("הקוד צריך להיות 6-8 ספרות");
  req = req || {};
  return withLock_(function () {
    var m = memberByHandle_(staffId);
    if (!m || !m.active) throw err_("העובד לא נמצא");
    var trusted = verifyDevice_(req.device, m);
    // הרבה טעויות מאותה רשת (השרת מסמן): רק ממכשיר מוכר
    if (req.ip_blocked === true && !trusted) throw err_("יותר מדי ניסיונות מהרשת הזו. נסו שוב בעוד כמה דקות");
    pinAttempt_(m, pin, "קוד שגוי", trusted);
    m.failed_attempts = 0; m.locked_until = ""; m.last_login = new Date().toISOString();
    if (needsRehash_(m.pin_hash)) m.pin_hash = hashPin_(pin); // גיבוב ישן → PBKDF2 (בלי לנתק: pin_ver לא משתנה)
    writeRow_("members", m);
    // קוד ישן בן 4-5 ספרות: נכנסים, אבל המסך מחייב להחליף לקוד של 6-8 ספרות לפני שהמערכת נפתחת
    return { ok: true, id: m.id, token: makeToken_(m.id, m.pin_ver, remember), device: remember ? makeDevice_(m) : undefined, pin_change: String(pin).length < 6 || undefined };
  });
}
/**
 * קוד הקמה חד-פעמי (owner_setup): מנהל פעיל שאין לו קוד אישי (pin_hash ריק) קובע קוד בעצמו, בלי מנהל אחר.
 * הבעלים כותב את קוד ההקמה ישירות במסד (app_config.owner_setup_code, לפחות 8 תווים). הקוד לא נרשם, לא מוחזר
 * ולא נכנס לגיבוי (NEVER_BACKED_UP ב-backupFormat.ts). השוואה בזמן קבוע (HMAC של שני הצדדים). טעות: הודעה כללית אחת
 * (לא מגלה אם יש קוד, אם העובד קיים או אם יש לו כבר קוד). 3 טעויות ברצף = נעילה לשעה. הצלחה = נכנסים ישר, והקוד נמחק.
 * חייב להתאים ל-src/lib/server/ownerSetup.ts (OWNER_SETUP_*)
 */
var OWNER_SETUP_KEY = "owner_setup_code", OWNER_SETUP_MIN = 8, OWNER_SETUP_MAX_FAILS = 3, OWNER_SETUP_LOCK_MIN = 60;
var OWNER_SETUP_ERROR = "קוד ההקמה לא נכון או שפג";
var OWNER_SETUP_LOG = "קוד הוגדר בקוד הקמה";
function ownerSetup_(staffId, setup, pin, remember, req) {
  if (!validNewPin_(pin)) throw err_("קוד חדש: 6-8 ספרות");
  req = req || {};
  return withLock_(function () {
    var m = memberByHandle_(staffId);
    if (!m || !m.active || m.role !== "admin" || m.pin_hash) throw err_(OWNER_SETUP_ERROR);
    if (req.ip_blocked === true) throw err_("יותר מדי ניסיונות מהרשת הזו. נסו שוב בעוד כמה דקות");
    if (m.locked_until && new Date(m.locked_until) > new Date()) throw err_("יותר מדי ניסיונות. נסו שוב בעוד " + waitText_((new Date(m.locked_until) - new Date()) / 1000));
    m.login_seq = (Number(m.login_seq) || 0) + 1; // "השווה והחלף": בקשות במקביל מאותו מצב, רק אחת נשמרת
    var props = PropertiesService.getScriptProperties();
    var stored = String(props.getProperty(OWNER_SETUP_KEY) || "");
    var given = typeof setup === "string" ? setup : "";
    // תמיד מחשבים את שתי החתימות (גם כשאין קוד): אותו זמן ואותה תשובה בכל המקרים
    var same = safeEq_(sign_("owner_setup:" + given), sign_("owner_setup:" + stored));
    if (!(same && stored.length >= OWNER_SETUP_MIN && given.length >= OWNER_SETUP_MIN && given.length <= 200)) {
      var tries = (Number(m.failed_attempts) || 0) + 1;
      m.failed_attempts = tries;
      if (tries >= OWNER_SETUP_MAX_FAILS) m.locked_until = new Date(Date.now() + OWNER_SETUP_LOCK_MIN * 60000).toISOString();
      writeRow_("members", m);
      throw err_(OWNER_SETUP_ERROR);
    }
    var now = new Date().toISOString();
    m.pin_hash = hashPin_(pin); m.failed_attempts = 0; m.locked_until = ""; m.last_login = now;
    m.pin_ver = (Number(m.pin_ver) || 0) + 1; // כמו set_pin
    m.tok_ver = (Number(m.tok_ver) || 0) + 1; // וגם מנתק כל אסימון / מכשיר מוכר קודם
    writeRow_("members", m);
    props.deleteProperty(OWNER_SETUP_KEY); // חד-פעמי
    props.setProperty("owner_setup_log", JSON.stringify({ at: now, id: m.id, text: OWNER_SETUP_LOG })); // יומן: מי ומתי (בלי הקוד)
    return { ok: true, id: m.id, token: makeToken_(m.id, m.pin_ver, remember), device: remember ? makeDevice_(m) : undefined };
  });
}
/** מזהה עובד במסך הכניסה: לא המזהה האמיתי (שלא יהיה אפשר לכוון לחשבון מסוים בלי לדעת מי זה) */
function staffHandle_(id) { return "h" + sign_("handle:" + id).slice(0, 20); }
function memberByHandle_(h) {
  h = String(h || "");
  var all = readTable_("members");
  for (var i = 0; i < all.length; i++) if (all[i].id === h || staffHandle_(all[i].id) === h) return all[i];
  return null;
}
/** מכשיר מוכר: אסימון חתום לעובד (180 יום), מתבטל ב"התנתקות מכל המכשירים" */
function makeDevice_(m) {
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ typ: "device", sid: m.id, tv: Number(m.tok_ver) || 0, d: Utilities.getUuid(), exp: Date.now() + DEVICE_DAYS * 864e5 }));
  return payload + "." + sign_("device:" + payload);
}
function verifyDevice_(t, m) {
  if (!t || typeof t !== "string" || !m) return false;
  var p = t.split(".");
  if (p.length !== 2 || !safeEq_(sign_("device:" + p[0]), p[1])) return false;
  try {
    var o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString());
    return o.typ === "device" && o.sid === m.id && o.exp > Date.now() && (Number(o.tv) || 0) === (Number(m.tok_ver) || 0);
  } catch (x) { return false; }
}

/** כללי שורת מסמך (חייב להתאים ל-checkFileRow ב-src/lib/files.ts) */
var FILE_PATH = /^(events|suppliers)\/(?:[A-Za-z0-9_-]{1,64}|x\.[0-9a-f]{2,256})\/[A-Za-z0-9._-]{1,200}$/;
/**
 * שם התיקייה של אירוע / ספק בדלי הקבצים. מזהה "נקי" נשאר כמו שהוא.
 * מזהה עם תווים אחרים (למשל "sheet:12", "file:…" מהייבוא) נכתב כ-"x." + הקסה של UTF-8,
 * כי בלי זה כל אירוע מיובא נחסם בהעלאה (15.12). חייב להתאים ל-fileOwnerKey ב-src/lib/files.ts
 */
function fileOwnerKey_(id) {
  id = String(id || "");
  if (/^[A-Za-z0-9_-]{1,64}$/.test(id)) return id;
  var b = unescape(encodeURIComponent(id)), h = "";
  for (var i = 0; i < b.length; i++) h += ("0" + b.charCodeAt(i).toString(16)).slice(-2);
  return "x." + h;
}
/** חוזה / הצעת מחיר / קבלה: רק עם הרשאת מחירים (או מנהל). חיבור ה-AI: אף פעם לא קבצים (חייב להתאים ל-access.ts) */
var SENSITIVE_FILE = { contract: 1, transfer: 1, service: 1, quote: 1, receipt: 1 };
function fileAllowed_(me, kind) {
  if (!me || me.ai) return false;
  return !SENSITIVE_FILE[String(kind || "other")] || me.role === "admin" || can_(me, "prices");
}
/** קישור שנשמר במערכת: רק https:// (בלי http:// ובלי javascript: וכד׳). חייב להתאים ל-HTTPS_URL ב-src/lib/files.ts */
var HTTPS_URL = /^https:\/\/\S+$/i;
var BAD_URL_MSG = "קישור לא תקין (צריך להתחיל ב-https://)";
function checkFileRow_(r, prev) {
  if (!String(r.name || "").trim() || String(r.name).length > 120) return "חסר שם למסמך";
  if (["contract", "transfer", "service", "quote", "receipt", "other"].indexOf(String(r.kind)) < 0) return "סוג מסמך לא תקין";
  if (!!r.lead_id === !!r.supplier_id) return "מסמך שייך לאירוע או לספק";
  // שיוך לכמה מקומות: "m:<id>" (שורה בכספים) / "p:<id>" (תשלום), עד 30, רק למסמך של אירוע, לא לחוזה מול רבר
  if (r.links) {
    var ls = String(r.links).split(",");
    if (!r.lead_id || String(r.kind) === "contract" || ls.length > 30 || ls.some(function (x) { return !/^[mp]:[A-Za-z0-9_-]{1,64}$/.test(x); })) return "שיוך המסמך לא תקין";
  }
  var path = r.path ? String(r.path) : "", url = r.url ? String(r.url) : "";
  if (!path && !url) return "חסר קובץ או קישור";
  if (path && !FILE_PATH.test(path)) return "נתיב קובץ לא תקין";
  // הקובץ חייב להיות תחת התיקייה של אותו אירוע / ספק (לא קובץ של מישהו אחר)
  if (path && path.indexOf(r.lead_id ? "events/" + fileOwnerKey_(r.lead_id) + "/" : "suppliers/" + fileOwnerKey_(r.supplier_id) + "/") !== 0) return "נתיב קובץ לא תקין";
  if (url && !HTTPS_URL.test(url) && !(prev && String(prev.url || "") === url)) return BAD_URL_MSG; // קישור ישן שלא השתנה: נשאר
  return null;
}

/** אחרי 5 טעויות: השהיה שמתארכת פי 2 בכל טעות, עד רבע שעה; מ-20 טעויות ברצף: שעה. מכשיר מוכר עוקף עד 10 טעויות ברצף */
/**
 * בדיקת קוד אישי, משותפת לכניסה ולהחלפת קוד לעצמי (אותה נעילה): נעול = נדחה. כל ניסיון (גם נכון) מעלה login_seq,
 * שנשמר ב"השווה והחלף" (ב-Supabase): מבקשות במקביל מאותו מצב רק אחת נבדקת. קוד שגוי = נספר (ונועל), נשמר וזורק.
 */
function pinAttempt_(m, pin, wrongMsg, trusted) {
  var fails = Number(m.failed_attempts) || 0;
  if ((!trusted || fails >= TRUSTED_MAX_FAILS) && m.locked_until && new Date(m.locked_until) > new Date()) throw err_("יותר מדי ניסיונות. נסו שוב בעוד " + waitText_((new Date(m.locked_until) - new Date()) / 1000));
  m.login_seq = (Number(m.login_seq) || 0) + 1;
  if (!checkPin_(String(pin == null ? "" : pin), m.pin_hash)) {
    // המונה מתאפס רק בכניסה נכונה. אחרי 5 טעויות כל טעות מוסיפה השהיה (30 שנ׳, דקה, 2… עד רבע שעה)
    var tries = fails + 1, secs = delaySeconds_(tries);
    m.failed_attempts = tries;
    if (secs) m.locked_until = new Date(Date.now() + secs * 1000).toISOString();
    writeRow_("members", m);
    throw err_(secs ? wrongMsg + ". אפשר לנסות שוב בעוד " + waitText_(secs) : wrongMsg);
  }
}
function delaySeconds_(tries) {
  if (tries < MAX_TRIES) return 0;
  if (tries >= LONG_LOCK_FAILS) return LONG_LOCK_MIN * 60;
  return Math.min(DELAY_SEC * Math.pow(2, tries - MAX_TRIES), DELAY_MAX_MIN * 60);
}
function waitText_(secs) { secs = Math.ceil(secs); return secs < 60 ? secs + " שניות" : Math.ceil(secs / 60) + " דקות"; }

function auth_(token) {
  var t = verifyToken_(token);
  if (!t) throw err_("נדרשת כניסה מחדש", "auth");
  var m = findRow_("members", t.sid);
  if (!m || !m.active) throw err_("העובד לא פעיל", "auth");
  if ((Number(m.pin_ver) || 0) !== t.v) throw err_("הקוד הוחלף. נדרשת כניסה מחדש", "auth"); // החלפת קוד מנתקת אסימונים ישנים
  if ((Number(m.tok_ver) || 0) !== (Number(t.tv) || 0)) throw err_("נותקת מכל המכשירים. נדרשת כניסה מחדש", "auth");
  if (t.j && PropertiesService.getScriptProperties().getProperty(DENY_PREFIX + t.j)) throw err_("נותקת במכשיר הזה. נדרשת כניסה מחדש", "auth");
  return t.a ? aiMember_(m) : m;
}

/**
 * מצב מנהל: אסימון קצר (15 דקות) אחרי הקלדת הקוד האישי שוב (admin_mode_unlock). רק איתו נשלחים / נשמרים
 * עלות, שולם לספק, רווח ושכר הפקה, והכספת. קשור לעובד ולגרסת הקוד שלו. חיבור ה-AI: אף פעם
 */
var AM_MS = 15 * 60000;
function makeAmToken_(sid, ver) {
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ typ: "am", sid: sid, v: Number(ver) || 0, exp: Date.now() + AM_MS }));
  return payload + "." + sign_("am:" + payload);
}
function verifyAm_(t) {
  if (!t || typeof t !== "string") return null;
  var p = t.split(".");
  if (p.length !== 2 || !safeEq_(sign_("am:" + p[0]), p[1])) return null;
  try {
    var o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString());
    return o.typ === "am" && typeof o.sid === "string" && o.exp > Date.now() ? o : null;
  } catch (x) { return null; }
}
/** עובד מחובר + מצב מנהל אם נשלח אסימון תקף שלו (עותק: השורה של העובד לא נכתבת מכאן) */
function authAm_(token, am) {
  var me = auth_(token);
  if (!am || me.ai) return me;
  var t = verifyAm_(am);
  if (!t || t.sid !== me.id || t.v !== (Number(me.pin_ver) || 0) || !(can_(me, "admin_mode") || can_(me, "vault"))) return me;
  var c = {};
  Object.keys(me).forEach(function (k) { c[k] = me[k]; });
  c.am = true;
  return c;
}
function adminModeUnlock_(me, pin) {
  if (me.ai || !(can_(me, "admin_mode") || can_(me, "vault"))) throw err_("אין הרשאה למצב מנהל");
  if (validPin_(pin) && !validNewPin_(pin)) throw err_("הקוד שלך קצר מדי. החליפו אותו לקוד של 6-8 ספרות ונסו שוב");
  if (!validNewPin_(pin)) throw err_("הקוד צריך להיות 6-8 ספרות");
  return withLock_(function () {
    var m = findRow_("members", me.id);
    pinAttempt_(m, pin, "קוד שגוי"); // קוד שגוי נספר באותה נעילה של הכניסה
    m.failed_attempts = 0; m.locked_until = "";
    writeRow_("members", m);
    return { ok: true, am: makeAmToken_(m.id, m.pin_ver), exp: Date.now() + AM_MS, admin_mode: can_(m, "admin_mode"), vault: can_(m, "vault") };
  });
}

/**
 * חיבור ה-AI (ChatGPT דרך rever-mcp) פועל בשם העובד, אבל כעובד צוות בלי שום הרשאה נוספת:
 * בלי מחירים / כספים (הכל מוסתר ונשמר כמו שהיה), בלי מחיקה / ארכיון, בלי תבניות, בלי קישור הזוג, בלי הגדרות וצוות.
 * כל שינוי נרשם בשם "X (AI)". עותק: השורה של העובד לא נכתבת מכאן
 */
var AI_TOKEN_MS = 5 * 60000;
var AI_ACTIONS = ["me", "load", "upsert"];
var AI_TABLES = ["leads", "tasks", "activities"];
function aiMember_(m) {
  var c = {};
  Object.keys(m).forEach(function (k) { c[k] = m[k]; });
  c.name = String(m.name) + " (AI)"; c.ai = true; c.role = "team";
  c.can_prices = false; c.can_finance = false; c.can_delete = false; c.can_templates = false; c.can_portal = false;
  c.can_admin_mode = false; c.can_vault = false; c.am = false; // חיבור ה-AI: אף פעם לא מצב מנהל ולא כספת
  return c;
}

function tokenMs_(remember) { return remember ? REMEMBER_DAYS * 24 * 3600000 : SESSION_HOURS * 3600000; }
/** אסימון עובד: 12 שעות, או 30 יום כשביקשו "זכור את המכשיר" (r). auth_ בודק בכל בקשה תפוגה, קוד (pin_ver) ועובד פעיל */
function makeToken_(sid, ver, remember, ai, jti) {
  // ai: אסימון קצר (5 דקות) שרק השרת מנפיק, לחיבור ה-AI (rever-mcp). auth_ הופך אותו לעובד בלי כסף, בלי מחיקה ובלי הגדרות
  var tv = Number((findRow_("members", sid) || {}).tok_ver) || 0; // "התנתקות מכל המכשירים" מעלה אותו
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ typ: "staff", sid: sid, v: Number(ver) || 0, tv: tv, r: remember && !ai ? 1 : 0, a: ai ? 1 : 0, j: jti || Utilities.getUuid().replace(/-/g, "").slice(0, 16), exp: Date.now() + (ai ? AI_TOKEN_MS : tokenMs_(remember)) }));
  return payload + "." + sign_("staff:" + payload);
}
function verifyToken_(t) {
  if (!t || typeof t !== "string") return null;
  var p = t.split(".");
  if (p.length !== 2 || !safeEq_(sign_("staff:" + p[0]), p[1])) return null;
  try {
    var o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString());
    return o.typ === "staff" && typeof o.sid === "string" && o.exp > Date.now() ? { sid: o.sid, v: Number(o.v) || 0, tv: Number(o.tv) || 0, exp: o.exp, r: o.r ? 1 : 0, a: o.a ? 1 : 0, j: typeof o.j === "string" ? o.j : "" } : null;
  } catch (x) { return null; }
}
/** השוואה בזמן קבוע (לא מגלה כמה תווים נכונים) */
function safeEq_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function sign_(s) {
  var secret = PropertiesService.getScriptProperties().getProperty("SECRET");
  if (!secret) throw err_("המערכת עוד לא הותקנה עד הסוף. פנו למי שהקים אותה");
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret));
}
/** כניסה בלבד: 4-8 ספרות (קוד ישן בן 4 נכנס, ואז חייבים להחליף: pin_change). כל השאר (קוד חדש, מצב מנהל): 6-8 */
function validPin_(p) { return typeof p === "string" && /^\d{4,8}$/.test(p); }
function validNewPin_(p) { return typeof p === "string" && /^\d{6,8}$/.test(p); }
var hasPbkdf2_ = function () { return typeof Utilities.pbkdf2Sha256 === "function"; };
/** גיבוב קוד: PBKDF2-SHA256 (120 אלף סבבים) בשרת Supabase; בגוגל שיטס (אין PBKDF2) הגיבוב הישן */
function hashPin_(pin) {
  var salt = Utilities.getUuid();
  if (hasPbkdf2_()) return "p2$" + PIN_ITER + "$" + salt + "$" + Utilities.pbkdf2Sha256(String(pin), salt, PIN_ITER);
  return legacyHash_(pin, salt);
}
function legacyHash_(pin, salt) {
  var h = pin + ":" + salt;
  for (var i = 0; i < 1000; i++) h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt));
  return salt + ":" + h;
}
function checkPin_(pin, stored) {
  if (!stored) return false;
  stored = String(stored);
  if (stored.indexOf("p2$") === 0) {
    var p = stored.split("$");
    if (p.length !== 4 || !hasPbkdf2_()) return false;
    return safeEq_(Utilities.pbkdf2Sha256(String(pin), p[2], Number(p[1]) || PIN_ITER), p[3]);
  }
  return safeEq_(legacyHash_(pin, stored.split(":")[0]), stored);
}
function needsRehash_(stored) { return hasPbkdf2_() && !!stored && String(stored).indexOf("p2$" + PIN_ITER + "$") !== 0; }

/* ───────────── הרשאות ───────────── */

/** "מה העובד רואה": משתנה כשההרשאות משתנות. רענון מצטבר עם מפתח אחר = טעינה מלאה (מה שהוסתר / נחשף נטען מחדש) */
function permKey_(m) {
  return [m.id, m.role, can_(m, "prices") ? 1 : 0, can_(m, "vault") ? 1 : 0, can_(m, "portal") ? 1 : 0, m.am ? 1 : 0, m.ai ? 1 : 0].join(":");
}

function can_(m, perm) {
  if (!m || !m.active) return false;
  if (m.role === "admin") return true;
  // חייב להתאים ל-memberCan ב-src/lib/types.ts.
  // מחירים: המחיר ללקוח, מקדמה, נותר, מועד ושיטת תשלום. "finance" (ישן) = אותו דבר.
  // מצב מנהל: עלות לרבר, שולם לספק, רווח ושכר הפקה (רק עם אסימון מצב מנהל פתוח). כספת: מאזן, הוצאות ותובנות
  if (perm === "prices" || perm === "finance") return !!(m.can_prices || m.can_finance || m.can_admin_mode);
  if (perm === "admin_mode") return !!(m.can_admin_mode || m.can_finance);
  if (perm === "vault") return !!m.can_vault;
  if (perm === "delete") return !!m.can_delete;
  if (perm === "templates") return !!m.can_templates;
  if (perm === "portal") return !!m.can_portal;
  if (perm === "rules") return !!m.can_rules;
  return false;
}

function publicMember_(m) {
  var o = {};
  Object.keys(m).forEach(function (k) { if (!PRIVATE_MEMBER[k]) o[k] = m[k]; });
  o.has_pin = !!m.pin_hash;
  o.handle = staffHandle_(m.id); // ללינק האישי (?u=)
  return o;
}
/**
 * מסך "מי נכנס?" (בלי כניסה): רק מה שהמסך צריך. שם לתצוגה + ידית חתומה (במקום המזהה). בלי תפקיד, בלי "יש קוד",
 * ובסדר לפי השם (לא לפי הרשאה), כך שהרשימה לא מגלה מי מנהל. עובד בלי קוד פשוט לא יצליח להיכנס ("קוד שגוי").
 */
function publicStaff_() {
  return readTable_("members").filter(function (m) { return m.active; }).map(function (m) {
    return { id: staffHandle_(m.id), name: String(m.name || "") };
  }).sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
}

/**
 * ליד שיוצא מ-won או נכנס ל-won: דף הזוג נכבה ו-portal_code_ver + 1 (מנתק התחברויות קיימות). הקישור והקוד לא משתנים:
 * הדלקה מחדש במתג מחזירה אותו קישור ואותו קוד. מעבר ל-won אף פעם לא מדליק אותו;
 * פותחים מחדש רק בכפתור. חייב להתאים לטריגר rever_portal_off_on_status (מיגרציה 042), שמכסה גם כתיבה ישירה למסד
 */
function portalOffOnStatus_(id, before, after) {
  before = before == null ? "" : String(before); after = after == null ? "" : String(after);
  if (before === after || (before !== "won" && after !== "won")) return false;
  var p = findRow_("event_plans", id);
  if (!p || !(p.portal_enabled === true || String(p.portal_enabled).toUpperCase() === "TRUE")) return false;
  writeRow_("event_plans", { id: id, portal_enabled: false, portal_code_ver: (Number(p.portal_code_ver) || 0) + 1 });
  return true;
}

function loadAll_(me) {
  var prices = can_(me, "prices"), finance = prices, costs = !!me.am, out = {};
  // סל המחזור: הליד וכל מה ששייך לו לא נטענים לאף אחד (מנהלים רואים אותם רק ב-recycle_list)
  var gone = {};
  readTable_("leads").forEach(function (l) { if (l.deleted_at) gone[l.id] = 1; });
  var alive = function (t) { return function (r) { return !gone[t === "leads" || t === "event_plans" ? r.id : r.lead_id]; }; };
  Object.keys(TABLES).forEach(function (t) {
    if (t === "tombstones") return; // פנימי לשרת
    if (t === "files") return (out[t] = readTable_(t).filter(function (f) { return fileAllowed_(me, f.kind); }));
    if (FINANCE[t] && !finance) return (out[t] = []);
    if (VAULT[t] && !(can_(me, "vault") && costs)) return (out[t] = []);
    var rows = readTable_(t);
    if (t === "members") rows = rows.map(publicMember_);
    if (t === "leads" && !prices) rows.forEach(function (r) { delete r.price; delete r.money_items; delete r.money_plan; delete r.sheet_notes; }); // הערות מגיליון האירועים: עלולות להכיל סכומים
    if (t === "leads" && !costs) rows.forEach(function (r) { var keep = prices && r.fee_type === "pct_plus"; FEE_FIELDS.forEach(function (k) { if (!(keep && FEE_CLIENT_FIELDS.indexOf(k) >= 0)) delete r[k]; }); });
    // מחירים בלי כספים: המחיר והשורות, בלי עלויות ובלי תוכנית התשלומים
    if (t === "leads" && prices && !costs) rows.forEach(function (r) { r.money_items = stripItemCosts_(r.money_items); }); // בלי מצב מנהל: בלי עלות / שולם לספק
    if (t === "activities" && !finance) rows = rows.filter(function (r) { return r.kind !== "payment"; });
    if (t === "activities" && !prices) rows = rows.map(function (r) { r.text = String(r.text).replace(/₪\s?[\d,.]+/g, "₪•••"); return r; });
    if (t === "settings" && me.role !== "admin") rows.forEach(function (r) { delete r.make_webhook_url; });
    if (t === "settings") rows.forEach(function (r) { r.gcal_read_only = gcalReadOnly_(); }); // לא עמודה: מצב הסנכרון עם גוגל, למסכים
    if (t === "settings") rows.forEach(function (r) { r.gcal_write = gcalWrite_(me); }); // לא עמודה: כתיבה ליומן (כבוי כברירת מחדל)
    if (t === "event_plans" && !costs) rows.forEach(function (r) { r.suppliers = stripCosts_(r.suppliers); });
    if (t === "suppliers" && !prices) rows.forEach(function (r) { CATALOG_PRIVATE.forEach(function (k) { delete r[k]; }); });
    if (t === "suppliers") rows.forEach(function (r) { delete r.merge_moved; });
    if (t === "event_plans" && !(prices && finance)) rows.forEach(function (r) { delete r.payment_plan; }); // תוכנית בלי תשלומים = "באיחור" מזויף
    if (t === "event_plans") rows.forEach(function (r) {
      SERVER_ONLY.forEach(function (k) { delete r[k]; });
      if (!can_(me, "portal")) { delete r.portal_token; delete r.portal_code; }
    });
    out[t] = rows;
  });
  Object.keys(out).forEach(function (t) { out[t] = out[t].filter(alive(t)); });
  if (out.leads) out.leads.forEach(function (r) { LEAD_SERVER_ONLY.forEach(function (k) { delete r[k]; }); });
  out.__gone = Object.keys(gone);
  return out;
}

/** שמירה בלי דריסה (חייב להתאים ל-src/lib/merge.ts): השדות שלא השתנו מול מה שהמסך טען נשארים כמו בגיליון */
function normVal_(v) { return v === undefined || v === null || v === "" ? null : typeof v === "object" ? JSON.stringify(v) : String(v); }
/** מיזוג שלושה-כיווני של שדה, לא נכשל (חייב להתאים ל-merge3 ב-src/lib/merge.ts). clash = שנינו שינינו אותו דבר, השינוי שלי נשמר */
function merge3_(base, mine, theirs) {
  var n = normVal_;
  if (n(mine) === n(theirs) || n(theirs) === n(base)) return { value: mine, clash: false };
  if (n(mine) === n(base)) return { value: theirs, clash: false };
  function parse(v) {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string") return v;
    try { return JSON.parse(v); } catch (x) { return null; }
  }
  var B = parse(base), M = parse(mine), T = parse(theirs), clash = false;
  function isObj(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
  function idList(x) { return Array.isArray(x) && x.every(function (i) { return isObj(i) && typeof i.id === "string"; }); }
  function primList(x) { return Array.isArray(x) && x.every(function (i) { return !i || typeof i !== "object"; }); }
  function ok(x, f) { return x === undefined || f(x); }
  function objMerge(b, m, t, deep) {
    var res = {}, keys = [], seen = {};
    Object.keys(t).forEach(function (k) { res[k] = t[k]; });
    Object.keys(b).concat(Object.keys(m)).forEach(function (k) { if (!seen[k]) { seen[k] = 1; keys.push(k); } });
    keys.forEach(function (k) {
      if (n(m[k]) === n(b[k])) return;
      if (n(t[k]) !== n(b[k]) && n(t[k]) !== n(m[k])) {
        if (deep && isObj(m[k]) && isObj(t[k]) && (b[k] === undefined || isObj(b[k]))) { res[k] = objMerge(b[k] || {}, m[k], t[k], true); return; }
        clash = true;
      }
      if (m[k] === undefined) delete res[k]; else res[k] = m[k];
    });
    return res;
  }
  function out(v) { return { value: JSON.stringify(v), clash: clash }; }
  if (ok(M, idList) && ok(T, idList) && ok(B, idList) && (idList(M) || idList(T))) {
    var bm = {}, mm = {}, bIds = [], mIds = [];
    (B || []).forEach(function (i) { bm[i.id] = i; bIds.push(i.id); });
    (M || []).forEach(function (i) { mm[i.id] = i; mIds.push(i.id); });
    var res = (T || []).slice();
    bIds.forEach(function (id) {
      var mi = mm[id], bi = bm[id], ti = null;
      res.forEach(function (x) { if (x.id === id) ti = x; });
      if (!mi) {
        if (ti && n(ti) !== n(bi)) clash = true;
        res = res.filter(function (x) { return x.id !== id; });
      } else if (n(mi) !== n(bi)) {
        if (!ti) { clash = true; res.push(mi); }
        else res = res.map(function (x) { return x.id === id ? (n(ti) === n(bi) ? mi : objMerge(bi, mi, ti, false)) : x; });
      }
    });
    mIds.forEach(function (id) {
      if (bm[id]) return;
      var ti = res.filter(function (x) { return x.id === id; })[0];
      if (!ti) res.push(mm[id]); // הוספתי
      else if (n(ti) !== n(mm[id])) res = res.map(function (x) { return x.id === id ? objMerge({}, mm[id], ti, true) : x; }); // שנינו "הוספנו" אותו פריט (בלי בסיס): לפי שדה
    });
    return out(res);
  }
  if (ok(B, primList) && ok(M, primList) && ok(T, primList) && (primList(M) || primList(T))) {
    var b = (B || []).map(String), m = (M || []).map(String);
    var r = (T || []).map(String).filter(function (x) { return !(b.indexOf(x) >= 0 && m.indexOf(x) < 0); });
    m.forEach(function (x) { if (b.indexOf(x) < 0 && r.indexOf(x) < 0) r.push(x); });
    return out(r);
  }
  if (ok(B, isObj) && ok(M, isObj) && ok(T, isObj) && (isObj(M) || isObj(T))) return out(objMerge(B || {}, M || {}, T || {}, true));
  return { value: mine, clash: true };
}
/* ───── יומן Google, קריאה בלבד (gcal_read_only ב-app_config; חייב להתאים ל-readOnly ב-rever-gcal/gcal.ts) ───── */
var GCAL_LOCKED_MSG = "מגיע מיומן גוגל: עורכים אותו בגוגל";
function gcalReadOnly_() { return PropertiesService.getScriptProperties().getProperty("gcal_read_only") !== "0"; }
/**
 * כתיבה ליומן Google (חייב להתאים ל-writeState ב-rever-gcal/write.ts): "off" | "dry" | "live".
 * דלוק רק כש-gcal_write_mode = create_edit וגם החיבור אושר עם הרשאת כתיבה. מצב ניסיון: רק מנהלים רואים ("dry"); לשאר "off"
 */
function gcalWrite_(me) {
  var P = PropertiesService.getScriptProperties();
  if (P.getProperty("gcal_write_mode") !== "create_edit") return "off";
  var A = "https://www.googleapis.com/auth/";
  var ok = String(P.getProperty("gcal_scope") || "").split(/\s+/).some(function (s) { return s === A + "calendar.events" || s === A + "calendar.events.owned" || s === A + "calendar"; });
  if (!ok || P.getProperty("gcal_test_cal")) return "off";
  if (P.getProperty("gcal_write_dry") !== "0") return me && me.role === "admin" && !me.ai ? "dry" : "off";
  return "live";
}
/** פריט שהגיע מגוגל (ⓖ) נעול כל עוד הסנכרון בקריאה בלבד: עריכה כאן הייתה נדרסת בסנכרון הבא */
function gcalLocked_(row) { return !!row && row.source === "google" && gcalReadOnly_(); }
function changedKeys_(row, base) { return Object.keys(row).filter(function (k) { return k !== "id" && normVal_(row[k]) !== normVal_(base[k]); }); }

function upsert_(me, table, input, base) {
  if (!TABLES[table] || table === "tombstones") throw err_("משהו השתבש בשמירה. רעננו ונסו שוב");
  if (!input || typeof input.id !== "string" || !input.id) throw err_("משהו השתבש בשמירה. רעננו ונסו שוב");
  if (FINANCE[table] && !can_(me, "finance")) throw err_("רק מי שיש לו הרשאת כספים יכול לעשות את זה");
  if (VAULT[table] && !(can_(me, "vault") && me.am)) throw err_("הכספת נעולה: כדי לראות עלויות, הקישו שוב את הקוד האישי (מצב מנהל)");
  if (table === "templates" && !can_(me, "templates")) throw err_("רק מי שיש לו הרשאה לתבניות יכול לערוך אותן. אפשר לבקש ממנהל");
  if ((table === "settings" || table === "members") && me.role !== "admin") throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  if (table === "activities") return addActivity_(me, input); // היסטוריה: הוספה בלבד
  // ליד בסל המחזור (או משהו ששייך לו): שמירה ישנה מהתור / ממכשיר אחר לא מחזירה אותו
  if (leadGone_(table === "leads" || table === "event_plans" ? input.id : input.lead_id)) throw err_("הליד נמחק (אולי במכשיר אחר). השינוי לא נשמר", "gone");
  var row = {};
  TABLES[table][1].forEach(function (c) { var k = c[0]; if (!PRIVATE_MEMBER[k]) row[k] = input[k] === undefined ? "" : input[k]; });
  var prev = findRow_(table, input.id), clashed = false, clashes = [];
  if (table === "calendar_items" && gcalLocked_(prev)) throw err_(GCAL_LOCKED_MSG); // ⓖ בקריאה בלבד: עורכים בגוגל
  // נמחק (אולי במכשיר אחר) ועכשיו מגיעה שמירה ישנה מהתור: לא יוצרים אותו מחדש
  if (!prev && TOMB[table] && findRow_("tombstones", table + ":" + input.id)) throw err_("הפריט נמחק (אולי במכשיר אחר). השינוי לא נשמר", "gone");
  // ליד / אירוע בלי בסיס (גרסה ישנה של המסך): כאילו בסיס ריק = מיזוג, לא דריסה של מה שמישהו אחר שמר (חייב להתאים ל-access.ts)
  if ((table === "leads" || table === "event_plans") && (!base || typeof base !== "object")) base = { id: input.id };
  if (prev && base && typeof base === "object") {
    var changed = changedKeys_(row, base);
    Object.keys(row).forEach(function (k) { if (k !== "id" && changed.indexOf(k) < 0) row[k] = prev[k] === undefined ? "" : prev[k]; });
    // שדה ששנינו שינינו מאז שנטען: מיזוג (רשימות לפי פריט, בתוך פריט לפי שדה). אותו דבר ממש: השינוי שלי נשמר + הודעה עדינה
    changed.forEach(function (k) {
      if (LWW_FIELDS[k] || normVal_(prev[k]) === normVal_(base[k])) return; // חותמת זמן: האחרון קובע, לא התנגשות
      var m = merge3_(base[k], row[k], prev[k]);
      row[k] = m.value;
      if (m.clash) { clashed = true; clashes.push(k); }
    });
  }
  var notice = clashed ? (prev.updated_by && prev.updated_by !== me.name ? prev.updated_by + " עדכן את זה עכשיו. השינוי שלך נשמר" : "עודכן גם בחלון אחר. השינוי שלך נשמר") : undefined;
  // ארכיון: להעביר לארכיון / לשחזר = רק מי שיש לו הרשאת מחיקה (חייב להתאים ל-access.ts)
  if (table === "leads" && normVal_(row.archived_at) !== normVal_(prev ? prev.archived_at : "") && !can_(me, "delete")) throw err_("אין הרשאה להעביר לארכיון");
  if (table === "leads") { row.dup_suspect = prev ? prev.dup_suspect || "" : ""; row.dup_ok = prev ? prev.dup_ok || "" : ""; } // "אולי כפול": רק בייבוא ובפעולות שלו
  if (table === "leads") LEAD_SERVER_ONLY.forEach(function (k) { row[k] = prev ? prev[k] || "" : ""; }); // סל המחזור: רק בפעולות שלו
  if (table === "leads" || table === "event_plans") row.updated_by = me.name; // מי עדכן אחרון (להודעה "X עדכן את זה עכשיו")
  // טקסט חופשי: עד 5,000 תווים (חייב להתאים ל-TEXT_LIMITS ב-access.ts); שדות JSON ארוכים: עד 200,000
  Object.keys(row).forEach(function (k) {
    var lim = TEXT_LIMITS[k] || 200000, v = row[k];
    if (typeof v === "string" && v.length > lim) throw err_("טקסט ארוך מדי (עד " + lim.toLocaleString("en-US") + " תווים)");
  });
  // שדות קישור (*_url): https:// או ריק. רק כשהערך השתנה, כדי שקישור ישן לא יחסום עריכה של שדות אחרים
  Object.keys(row).forEach(function (k) {
    if (!/_url$/.test(k)) return;
    var v = row[k] == null ? "" : String(row[k]).trim();
    if (!v || v === String(prev && prev[k] != null ? prev[k] : "").trim()) return;
    if (!HTTPS_URL.test(v)) throw err_(BAD_URL_MSG);
    row[k] = v;
  });
  if (VERSIONED[table]) row.row_rev = (Number(prev && prev.row_rev) || 0) + 1; // גרסת שורה: ב-Supabase נשמרת ב"השווה והחלף" (אין כתיבה עיוורת)
  if (table === "leads" && !can_(me, "prices")) { row.price = prev ? prev.price : ""; row.money_items = prev ? prev.money_items : ""; row.money_plan = prev ? prev.money_plan : ""; }
  else if (table === "leads" && !me.am) row.money_items = keepItemCosts_(row.money_items, prev && prev.money_items); // בלי מצב מנהל: העלויות נשארות כמו שהיו
  if (table === "leads" && !me.am) FEE_FIELDS.forEach(function (k) { row[k] = prev && prev[k] !== undefined ? prev[k] : ""; }); // שכר הפקה: רק במצב מנהל
  if (table === "leads" && me.role !== "admin") row.sheet_notes = prev && prev.sheet_notes !== undefined ? prev.sheet_notes : ""; // הערות מגיליון האירועים: רק מנהל כותב
  if (table === "settings" && prev && !("make_webhook_url" in input)) row.make_webhook_url = prev.make_webhook_url;
  if (table === "settings") row.labels = sanitizeLabels_(row.labels); // טקסטים ערוכים: טקסט רגיל בלבד
  if (table === "settings") row.task_template = prev && !("task_template" in input) ? prev.task_template : sanitizeTaskTemplate_(row.task_template);
  if (table === "settings") row.client_task_template = prev && !("client_task_template" in input) ? prev.client_task_template : sanitizeClientTaskTemplate_(row.client_task_template); // תבנית משימות הזוג: רק מנהל (הגדרות)
  if (table === "settings") row.lead_views = prev && !("lead_views" in input) ? prev.lead_views : sanitizeLeadViews_(row.lead_views); // תצוגות משותפות: רק מנהל (הגדרות)
  // "📋 תבניות לכל אירוע": רק מנהל (כל settings), רשימה סגורה של שדות, אורך וכמות מוגבלים (חייב להתאים ל-src/lib/eventTemplates.ts)
  if (table === "settings") row.check_template = prev && !("check_template" in input) ? prev.check_template : sanitizeCheckTemplate_(row.check_template);
  if (table === "settings") row.task_bundles = prev && !("task_bundles" in input) ? prev.task_bundles : sanitizeBundles_(row.task_bundles);
  if (table === "settings" || table === "members") row.task_view = taskView_(row.task_view); // תצוגת "משימות שוטפות" (ברירת מחדל לצוות / של העובד)
  if (table === "event_plans" && !me.am) row.suppliers = keepCosts_(row.suppliers, prev && prev.suppliers);
  if (table === "event_plans") row.gantt_rows = sanitizeGanttRows_(row.gantt_rows); // "📊 גאנט האירוע": רשימה סגורה של שדות (גם הזוג קורא ממנה)
  if (table === "guests") {
    var g = sanitizeGuest_(row); // אחרי המיזוג עם הגיליון (שמירה חלקית)
    var lead = prev ? prev.lead_id : String(row.lead_id || "");
    if (!findRow_("leads", lead)) throw err_("האירוע לא נמצא");
    if (!prev && readTable_("guests").filter(function (x) { return x.lead_id === lead; }).length >= MAX_GUESTS) throw err_("עד " + MAX_GUESTS + " מוזמנים לאירוע");
    TABLES.guests[1].forEach(function (c) { row[c[0]] = g[c[0]] === undefined ? "" : g[c[0]]; });
    row.lead_id = lead; // מוזמן לא עובר אירוע
    row.added_by = prev ? prev.added_by : me.name;
    row.created_at = prev ? prev.created_at : new Date().toISOString();
    row.rev = nextGuestRev_(prev, input.rev); // הזוג ערך בינתיים = לא דורסים
  }
  if (table === "files") {
    if (!fileAllowed_(me, row.kind) || (prev && !fileAllowed_(me, prev.kind))) throw err_("חוזים, הצעות מחיר וקבלות: רק עם הרשאת מחירים");
    // מסמך קיים: השייכות והנתיב נשארים כמו שנשמרו (לא עובר לאירוע / ספק אחר, גם עם נתיב "מתאים")
    if (prev) { row.lead_id = prev.lead_id || ""; row.supplier_id = prev.supplier_id || ""; row.path = prev.path || ""; }
    var bad = checkFileRow_(row, prev);
    if (bad) throw err_(bad);
    row.kind_text = row.kind === "other" ? String(row.kind_text || "").replace(/\s+/g, " ").trim().slice(0, 60) : ""; // "אחר": מה המסמך (טקסט חופשי)
    row.uploaded_by = prev ? prev.uploaded_by : me.id; // מי העלה: קובע השרת
    row.created_at = prev ? prev.created_at : new Date().toISOString();
    if (prev) row.path = prev.path || ""; // קובץ קיים לא עובר לנתיב אחר
    if (!prev && row.path && readTable_("files").some(function (f) { return f.path === row.path && f.id !== row.id; })) throw err_("הקובץ כבר משויך למסמך אחר");
  }
  if (table === "calendar_items") {
    // סנכרון עם Google (rever-gcal): המקור ומזהה האירוע בגוגל נקבעים בשרת בלבד; זמן העריכה = להתנגשות (המאוחר גובר)
    row.source = prev && prev.source ? prev.source : "system";
    row.gcal_id = prev ? prev.gcal_id || "" : "";
    row.done_at = prev ? prev.done_at || "" : ""; // "הושלם": רק דרך cal_done
    // תוכן מגוגל (תיאור, מי יצר, קישור, אירוע חוזר): רק הסנכרון קובע
    ["description", "creator_email", "organizer_email", "html_link", "recurring_event_id"].forEach(function (k) { row[k] = prev ? prev[k] || "" : ""; });
    row.updated_at = new Date().toISOString();
  }
  if (table === "tasks") {
    row.created_by = prev ? prev.created_by : me.id; // מי יצר: קובע השרת
    row.created_at = prev ? prev.created_at : new Date().toISOString();
    if (row.status !== "open" && row.status !== "done") row.status = "open";
    // משימה מתבנית (נוצרת רק בשרת, מיגרציה 023): המקור נשמר; שינוי ביד של תאריך היעד = לא זזה יותר עם תאריך האירוע
    row.template_id = prev ? prev.template_id || "" : "";
    row.who = prev ? prev.who || "" : "";
    row.due_manual = !!(prev && prev.template_id && (prev.due_manual === true || String(prev.due_manual).toUpperCase() === "TRUE" || normVal_(row.due) !== normVal_(prev.due)));
    // לוח המשימות (מיגרציה 025): שלב בקנבן כשהמשימה פתוחה; "הושלם" = status done. מתי בוצעה: קובע השרת
    if (TASK_STAGES.indexOf(row.stage) < 0) row.stage = "";
    row.due_time = row.due ? hhmm_(row.due_time) || "" : ""; // מיגרציה 049: שעה ליעד ("HH:MM"), רק עם תאריך
    row.done_at = row.status !== "done" ? "" : prev && prev.status === "done" && prev.done_at ? prev.done_at : new Date().toISOString();
    // משימה של הזוג (מהתבנית): את התוכן עורך רק מנהל. סימון, שלב ואחראי: כל הצוות
    // (משימה מהגאנט "ע"י הזוג" נערכת בחופשיות: רבר היא המקום הראשי לעבודה. רק משימת זוג מהתבנית נעולה)
    if (prev && prev.who === "couple" && prev.template_id && me.role !== "admin" && COUPLE_LOCKED.some(function (k) { return normVal_(row[k]) !== normVal_(prev[k]); })) throw err_("משימה של הזוג: רק מנהל עורך את התוכן שלה");
  }
  if (table === "suppliers" && !can_(me, "prices")) CATALOG_PRIVATE.forEach(function (k) { row[k] = prev && prev[k] !== undefined ? prev[k] : ""; }); // מחיר: רק מי שרואה מחירים
  if (table === "suppliers") {
    SUP_SERVER_ONLY.forEach(function (k) { row[k] = prev && prev[k] !== undefined ? prev[k] : ""; });
    if (!prev) row.created_at = new Date().toISOString();
    CATALOG_PRICE_NUM.forEach(function (k) { if (row[k] !== "" && row[k] !== null && row[k] !== undefined && (!isFinite(Number(row[k])) || Number(row[k]) < 0)) throw err_("מחיר לא תקין"); });
  }
  if (table === "event_plans" && !can_(me, "prices")) row.payment_plan = prev ? prev.payment_plan : "";
  var keepPortal = table === "event_plans" && (!can_(me, "portal") || (prev && staleAccess_(row, prev))); // אין הרשאה / עותק ישן של הדף
  var resetLock = table === "event_plans" && !keepPortal && prev && accessChanged_(row, prev);
  if (keepPortal) PORTAL_FIELDS.forEach(function (k) { row[k] = prev ? prev[k] : ""; });
  if (table === "event_plans") GUARDED.forEach(function (k) { row[k] = prev && prev[k] !== undefined ? prev[k] : ""; }); // נשמר הערך הקיים
  // תצוגת ספקים לזוג: ערך מהרשימה או ריק (= ברירת המחדל). באירוע: רק מנהל משנה (חייב להתאים ל-access.ts)
  if (table === "event_plans" || table === "settings") row.supplier_layout = isLayout_(row.supplier_layout) ? row.supplier_layout : "";
  if (table === "event_plans" && me.role !== "admin" && normVal_(row.supplier_layout) !== normVal_(prev ? prev.supplier_layout : "")) throw err_("רק מנהל בוחר את תצוגת הספקים לזוג");
  if (resetLock) { row.portal_fails = 0; row.portal_locked_until = ""; } // קוד חדש מבטל נעילה
  if (table === "event_plans" && row.portal_token) {
    var clash = readTable_("event_plans").filter(function (p) { return p.portal_token === row.portal_token && p.id !== row.id; });
    if (clash.length) throw err_("קוד קישור כפול");
  }
  if (table === "members") {
    if (row.id === me.id && (row.role !== "admin" || !row.active)) throw err_("אי אפשר להוריד לעצמך הרשאת מנהל");
    if (row.role !== "admin" && row.role !== "team") row.role = "team";
    ["can_prices", "can_finance", "can_delete", "can_templates", "can_portal", "can_admin_mode", "can_vault", "can_rules", "active"].forEach(function (k) { row[k] = !!row[k]; });
    if (prev) Object.keys(PRIVATE_MEMBER).forEach(function (k) { row[k] = prev[k]; }); // הקוד לא משתנה מכאן
  }
  writeRow_(table, row);
  if (clashes.length) logClash_(me, table, row, prev, clashes);
  if (table === "leads" && prev) portalOffOnStatus_(row.id, prev.status, row.status);
  return { notice: notice };
}

/**
 * שמירה שהתנגשה (merge3_: שנינו שינינו אותו שדה, השינוי שלי נשמר): הערך שנדרס נכתב בהיסטוריה של הליד, כדי שאפשר יהיה לשחזר.
 * כמו rever_patch (מיגרציה 046): כספים = kind "payment" (גלוי רק עם הרשאת מחירים), בלי עלויות; שכר הפקה (מצב מנהל) לא נרשם.
 * חייב להתאים ל-logClash ב-src/lib/server/access.ts
 */
var CLASH_MONEY = { price: 1, money_items: 1, money_plan: 1, payment_plan: 1, amount: 1, paid: 1 };
function clashLead_(table, row, prev) {
  var id = table === "leads" || table === "event_plans" ? row.id : String(row.lead_id || (prev && prev.lead_id) || "");
  return id && findRow_("leads", id) && !leadGone_(id) ? id : "";
}
function logClash_(me, table, row, prev, keys) {
  if (!prev || (prev.updated_by && prev.updated_by === me.name)) return; // אותו עובד בשני חלונות: לא התנגשות עם מישהו אחר
  var lead = clashLead_(table, row, prev);
  if (!lead) return;
  keys = keys.filter(function (k) { return FEE_FIELDS.indexOf(k) < 0 && k !== "cost" && k !== "cost_paid"; });
  if (!keys.length) return;
  var money = FINANCE[table] || keys.some(function (k) { return CLASH_MONEY[k]; });
  var vals = keys.map(function (k) {
    var v = prev[k];
    if (k === "money_items" || (k === "suppliers" && table === "event_plans")) v = stripItemCosts_(v); // בלי עלות / שולם לספק
    v = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return k + ": " + (v.length > 400 ? v.slice(0, 400) + "…" : v);
  });
  var text = "שינוי במקביל" + (money ? " (כספים)" : "") + ": " + me.name + " שמר על שינוי של " + (prev.updated_by || "מישהו") + ". הערך הקודם: " + vals.join(" · ");
  writeRow_("activities", { id: Utilities.getUuid(), lead_id: lead, kind: money ? "payment" : "note", text: text.slice(0, 2000), at: new Date().toISOString(), by: me.id });
}

/* ───── "משימות שוטפות": התצוגה של כל עובד (נשמרת אצלו, עוברת בין מכשירים). חייב להתאים ל-TASK_VIEWS ב-src/lib/taskBoard.ts ───── */
var TASK_VIEWS = ["list", "kanban", "event", "person", "day"];
var TASK_STAGES = ["todo", "doing", "waiting"];
var COUPLE_LOCKED = ["title", "notes", "due", "lead_id"];
function taskView_(v) { v = v === undefined || v === null ? "" : String(v); return TASK_VIEWS.indexOf(v) >= 0 ? v : ""; }
/** כל עובד שומר לעצמו (לא דרך שמירת "צוות", שהיא למנהלים בלבד). ריק = ברירת המחדל של הצוות */
function myPrefs_(me, req) {
  if (me.ai) throw err_("לא זמין בחיבור ה-AI");
  var v = taskView_(req.task_view);
  if (req.task_view && !v) throw err_("תצוגה לא מוכרת");
  writeRow_("members", { id: me.id, task_view: v });
  return { ok: true, task_view: v };
}

function remove_(me, table, id) {
  if (!TABLES[table] || table === "tombstones") throw err_("משהו השתבש בשמירה. רעננו ונסו שוב");
  if (table === "activities" && me.role !== "admin") throw err_("רק מנהלים מוחקים מההיסטוריה. אפשר לבקש ממנהל");
  if (table === "guests") {
    // מחיקת מוזמן: עם הרשאת מחיקה, או מי שהוסיף אותו (חייב להתאים ל-deleteRow ב-access.ts)
    var g0 = findRow_("guests", id);
    if (!g0 || !(can_(me, "delete") || g0.added_by === me.name)) throw err_("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
    deleteRow_("guests", id);
    tombstone_("guests", id, me);
    return;
  }
  if (table === "calendar_items" && gcalLocked_(findRow_("calendar_items", id))) throw err_(GCAL_LOCKED_MSG);
  if (table === "files" && !fileAllowed_(me, (findRow_("files", id) || {}).kind)) throw err_("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
  if (table === "files" && !can_(me, "delete")) {
    var f0 = findRow_("files", id);
    if (!f0 || f0.uploaded_by !== me.id) throw err_("אין הרשאה למחוק את זה. אפשר לבקש ממנהל"); // מי שהעלה יכול למחוק
    deleteRow_("files", id);
    return;
  }
  if (table === "tasks" && !can_(me, "delete")) {
    var t0 = findRow_("tasks", id);
    if (!t0 || t0.created_by !== me.id) throw err_("אין הרשאה למחוק את זה. אפשר לבקש ממנהל"); // מי שיצר משימה יכול למחוק אותה
    deleteRow_("tasks", id);
    tombstone_("tasks", id, me);
    return;
  }
  var ok = table === "templates" ? can_(me, "templates")
    : table === "members" ? me.role === "admin" && id !== me.id
    : table === "settings" ? false
    : VAULT[table] ? can_(me, "vault") && !!me.am && can_(me, "delete")
    : table === "leads" || table === "event_plans" ? me.role === "admin" // ליד / אירוע נמחק עם הכרטיס, המוזמנים, המסמכים והתשלומים: רק מנהל
      && (table !== "leads" || !!(findRow_("leads", id) || {}).archived_at) // מחיקה סופית רק מהארכיון
    : FINANCE[table] ? can_(me, "prices") && can_(me, "delete")
    : can_(me, "delete");
  if (!ok) throw err_("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
  if (table === "members") {
    var admins = readTable_("members").filter(function (m) { return m.role === "admin" && m.active; });
    if (admins.length <= 1 && admins[0] && admins[0].id === id) throw err_("חייב להישאר לפחות מנהל אחד. קודם מוסיפים מנהל אחר");
  }
  if (table === "leads") return softDeleteLead_(me, findRow_("leads", id), {}); // לסל המחזור (30 יום), לא מחיקה
  deleteRow_(table, id);
  if (TOMB[table]) tombstone_(table, id, me);
}

/* ───────────── מחיקות: "מצבה" לכל שורה שנמחקה, כדי ששמירה ישנה (תור / מכשיר אחר) לא תיצור אותה מחדש ───────────── */
var TOMB = { tasks: 1, calendar_items: 1, suppliers: 1, payments: 1, guests: 1 };
var TOMB_DAYS = 90;
function tombstone_(table, id, me) {
  var now = new Date();
  writeRow_("tombstones", { id: table + ":" + id, tbl: table, row_id: String(id), at: now.toISOString(), by: me && me.id ? me.id : "couple" });
  if (Math.random() < 0.02) readTable_("tombstones").forEach(function (x) { if (now - new Date(x.at) > TOMB_DAYS * 864e5) deleteRow_("tombstones", x.id); });
}

/* ───────────── היסטוריה: הוספה בלבד. מי ומתי קובע השרת; סוגים מרשימה; עריכה ומחיקה: מנהלים בלבד ───────────── */
var ACTIVITY_KINDS = ["created", "message", "call", "status", "note", "meeting", "payment"];
function addActivity_(me, input) {
  var kind = String(input.kind || ""), text = String(input.text || "").trim(), lead = String(input.lead_id || "");
  if (ACTIVITY_KINDS.indexOf(kind) < 0) throw err_("סוג לא מוכר בהיסטוריה");
  if (!text) throw err_("חסר תיאור");
  if (text.length > 2000) throw err_("טקסט ארוך מדי (עד 2,000 תווים)");
  var prev = findRow_("activities", input.id);
  if (prev) {
    // אותה שורה שוב (שליחה חוזרת מהתור): בסדר, בלי שינוי. שינוי אמיתי: רק מנהל
    if (prev.lead_id === lead && prev.kind === kind && String(prev.text) === text) return {};
    if (me.role !== "admin") throw err_("רק מנהלים עורכים את ההיסטוריה. אפשר להוסיף הערה חדשה");
    writeRow_("activities", { id: prev.id, lead_id: prev.lead_id, kind: kind, text: text, at: prev.at, by: prev.by });
    return {};
  }
  if (!findRow_("leads", lead)) throw err_("הליד לא נמצא");
  if (leadGone_(lead)) throw err_("הליד נמחק (אולי במכשיר אחר). השינוי לא נשמר", "gone");
  writeRow_("activities", { id: input.id, lead_id: lead, kind: kind, text: text, at: new Date().toISOString(), by: me.id });
  return {};
}

/* ───────────── סל מחזור: ליד שנמחק / אוחד נשמר 30 יום. רק מנהלים רואים, משחזרים ומוחקים לצמיתות ───────────── */
var LEAD_SERVER_ONLY = ["deleted_at", "deleted_by", "merged_into", "merge_moved"];
var RECYCLE_DAYS = 30;
/** שדות שבגללם לא מאחדים אוטומטית כשהם שונים (שני האירועים / שתי עסקאות שונות) */
var MERGE_MUST_MATCH = [["event_date", "תאריך האירוע"], ["price", "המחיר"], ["money_items", "הסכומים ללקוח"], ["money_plan", "תוכנית התשלומים"]];
function emptyVal_(v) { var s = normVal_(v); return s === null || s === "[]" || s === "{}"; }
function leadGone_(id) { if (!id) return false; var l = findRow_("leads", String(id)); return !!(l && l.deleted_at); }
function softDeleteLead_(me, lead, extra) {
  if (!lead) throw err_("הליד לא נמצא");
  var u = { id: lead.id, deleted_at: new Date().toISOString(), deleted_by: me.name, merged_into: extra.merged_into || "", merge_moved: extra.merge_moved || "", row_rev: (Number(lead.row_rev) || 0) + 1, updated_by: me.name };
  writeRow_("leads", u);
}
/** ניקוי לילי (rever-backup, אחרי גיבוי מוצלח) וגם בפתיחת "נמחקו לאחרונה": מה שבסל יותר מחודש נמחק לצמיתות. מחזיר כמה */
function purgeExpired_() {
  var now = Date.now(), n = 0;
  readTable_("leads").forEach(function (l) {
    if (l.deleted_at && now - new Date(l.deleted_at).getTime() > RECYCLE_DAYS * 864e5) { purgeLead_(l.id); n++; }
  });
  return n;
}
function recycleList_(me) {
  if (me.role !== "admin" || me.ai) throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  purgeExpired_(); // עבר חודש: נמחק לצמיתות
  var out = [];
  readTable_("leads").forEach(function (l) {
    if (!l.deleted_at) return;
    out.push({ id: l.id, name: l.name, phone: l.phone, event_date: l.event_date || null, deleted_at: l.deleted_at, deleted_by: l.deleted_by || "", merged_into: l.merged_into || null });
  });
  out.sort(function (a, b) { return String(b.deleted_at).localeCompare(String(a.deleted_at)); });
  return { items: out, days: RECYCLE_DAYS };
}
function leadRestore_(me, id) {
  if (me.role !== "admin" || me.ai) throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  var l = findRow_("leads", id);
  if (!l || !l.deleted_at) throw err_("הליד כבר לא ב\"נמחקו לאחרונה\". רעננו את הדף");
  // אוחד: מה שעבר ממנו חוזר אליו (רק מה שעדיין אצל הליד שנשאר)
  if (l.merged_into) {
    var moved = {};
    try { moved = JSON.parse(l.merge_moved || "{}") || {}; } catch (e) { moved = {}; }
    Object.keys(moved).forEach(function (t) {
      if (MERGE_CHILDREN.indexOf(t) < 0) return;
      (moved[t] || []).forEach(function (rid) { var r = findRow_(t, rid); if (r && r.lead_id === l.merged_into) { var u = { id: rid, lead_id: id }; if (VERSIONED[t]) u.row_rev = (Number(r.row_rev) || 0) + 1; writeRow_(t, u); } });
    });
  }
  writeRow_("leads", { id: id, deleted_at: "", deleted_by: "", merged_into: "", merge_moved: "", row_rev: (Number(l.row_rev) || 0) + 1, updated_by: me.name });
  writeRow_("activities", { id: Utilities.getUuid(), lead_id: id, kind: "note", text: "♻️ שוחזר מ\"נמחקו לאחרונה\"", at: new Date().toISOString(), by: me.id });
  return { ok: true };
}
function leadPurge_(me, id) {
  if (me.role !== "admin" || me.ai) throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  var l = findRow_("leads", id);
  if (!l || !l.deleted_at) throw err_("מוחקים לצמיתות רק מ\"נמחקו לאחרונה\"");
  purgeLead_(id);
  return { ok: true };
}
/** מחיקה לצמיתות: הליד וכל מה ששייך לו (ב-Postgres גם במחיקה המשורשרת) */
function purgeLead_(id) {
  MERGE_CHILDREN.forEach(function (t) { readTable_(t).forEach(function (r) { if (r.lead_id === id) deleteRow_(t, r.id); }); });
  if (findRow_("event_plans", id)) deleteRow_("event_plans", id);
  deleteRow_("leads", id);
}

/* ───────────── "אולי כפול": חתונות שונות / לאחד (חייב להתאים ל-src/lib/dupes.ts) ───────────── */

function jsonList_(v) { try { var x = JSON.parse(v || "[]"); return Array.isArray(x) ? x : []; } catch (e) { return []; } }
var DUP_LONG = { notes: 1, call_notes: 1, liked_locations: 1, attractions: 1, khalif_notes: 1, followup_note: 1 };
var DUP_LISTS = { regions: 1, location_types: 1 };
var DUP_SKIP = { id: 1, name: 1, phone: 1, contacts: 1, dup_suspect: 1, dup_ok: 1, row_rev: 1, updated_by: 1, created_at: 1, inquiry_at: 1, archived_at: 1, status: 1, handling_status: 1 };
var ROLE_MAX = 40;
/** איחוד שני לידים של אותה חתונה: הכרטיס שנשאר + פרטי השני (שם וטלפון לאנשי הקשר, הערות של שניהם, שדות ריקים מתמלאים) */
function mergeLeadRows_(keep, other, role, newId) {
  var out = {}, k;
  Object.keys(keep).forEach(function (x) { out[x] = keep[x]; });
  TABLES.leads[1].forEach(function (c) {
    k = c[0];
    if (DUP_SKIP[k]) return;
    var a = keep[k], b = other[k], ea = a === undefined || a === null || a === "", eb = b === undefined || b === null || b === "";
    if (eb) return;
    if (ea) { out[k] = b; return; }
    if (String(a) === String(b)) return;
    if (DUP_LONG[k]) { out[k] = String(a) + "\n---\n" + String(b); return; }
    if (DUP_LISTS[k]) {
      var u = jsonList_(a); jsonList_(b).forEach(function (v) { if (u.indexOf(v) < 0) u.push(v); });
      out[k] = JSON.stringify(u);
    }
  });
  // סטטוס: אם השני כבר נסגר, הוא קובע
  if (other.status === "won" && keep.status !== "won") { out.status = other.status; out.handling_status = other.handling_status || keep.handling_status || ""; }
  else if (!keep.handling_status && other.handling_status) out.handling_status = other.handling_status;
  ["created_at", "inquiry_at"].forEach(function (x) { if (other[x] && (!keep[x] || String(other[x]) < String(keep[x]))) out[x] = other[x]; });
  // אנשי קשר: השם והטלפון של השני (עם התפקיד), ואנשי הקשר של שניהם. בלי כפילויות לפי טלפון
  var seen = {}, list = [], key = function (c) { var d = String(c.phone || "").replace(/\D/g, "").slice(-9); return (d.length >= 9 ? d : "") + "|" + String(c.name || "").replace(/\s+/g, " ").trim().toLowerCase(); }; // אותו טלפון + שם אחר (הורה מאותו מספר) = איש קשר נוסף
  seen[key({ phone: keep.phone, name: keep.name })] = 1;
  var add = function (c) { if (!c || (!c.name && !c.phone)) return; var kk = key(c); if (seen[kk]) return; seen[kk] = 1; list.push({ id: String(c.id || newId()), name: String(c.name || "").slice(0, 80), role: c.role ? String(c.role).slice(0, ROLE_MAX) : undefined, phone: c.phone ? String(c.phone).slice(0, 30) : undefined }); };
  jsonList_(keep.contacts).forEach(add);
  add({ name: other.name, phone: other.phone, role: role ? String(role).trim() : "" });
  jsonList_(other.contacts).forEach(add);
  out.contacts = list.length ? JSON.stringify(list.map(function (c) { var o = { id: c.id, name: c.name }; if (c.role) o.role = c.role; if (c.phone) o.phone = c.phone; return o; })) : "";
  // "אולי כפול": מה שנשאר פתוח אצל שניהם, בלי הזוג עצמו
  var sus = [], ids = {};
  jsonList_(keep.dup_suspect).concat(jsonList_(other.dup_suspect)).forEach(function (d) { if (d && d.id && d.id !== keep.id && d.id !== other.id && !ids[d.id]) { ids[d.id] = 1; sus.push({ id: d.id, reason: String(d.reason || "") }); } });
  out.dup_suspect = sus.length ? JSON.stringify(sus) : "";
  var ok = jsonList_(keep.dup_ok);
  jsonList_(other.dup_ok).forEach(function (x) { if (x !== keep.id && ok.indexOf(x) < 0) ok.push(x); });
  if (ok.indexOf("=" + other.id) < 0) ok.push("=" + other.id); // "=" = אוחד לכאן (ייבוא חוזר ממלא את הכרטיס הזה, לא יוצר את השני מחדש)
  out.dup_ok = ok.length ? JSON.stringify(ok) : "";
  return out;
}
/**
 * "✓ הושלם" לפריט ביומן (כל עובד): נשמר רק במערכת, גם לפריט שהגיע מגוגל בקריאה בלבד (לא נכתב לגוגל, לא נדרס בסנכרון).
 * לא עובר דרך upsert_: שם פריט ⓖ נעול לעריכה
 */
function calDone_(me, id, done) {
  var r = findRow_("calendar_items", id);
  if (!r) throw err_("הפריט לא נמצא");
  if (leadGone_(r.lead_id)) throw err_("הליד נמחק", "gone");
  var at = done ? new Date().toISOString() : "";
  writeRow_("calendar_items", { id: id, done_at: at, row_rev: (Number(r.row_rev) || 0) + 1 });
  return { ok: true, done_at: at || null };
}
/**
 * קישור פגישה ביומן לזוג (כל עובד): רק במערכת, גם לפריט מגוגל (לא נכתב לגוגל, הסנכרון לא דורס את lead_id).
 * לא עובר דרך upsert_: שם פריט מגוגל נעול לעריכה. lead_id ריק = ביטול הקישור
 */
function calLink_(me, id, leadId) {
  var r = findRow_("calendar_items", id);
  if (!r) throw err_("הפריט לא נמצא");
  if (leadId) {
    if (!findRow_("leads", leadId)) throw err_("הליד לא נמצא");
    if (leadGone_(leadId)) throw err_("הליד נמחק", "gone");
  }
  var prev = String(r.lead_id || "");
  writeRow_("calendar_items", { id: id, lead_id: leadId, row_rev: (Number(r.row_rev) || 0) + 1 });
  var lid = leadId || prev;
  if (lid && !leadGone_(lid)) writeRow_("activities", { id: Utilities.getUuid(), lead_id: lid, kind: "note", text: leadId ? "📅 פגישה קושרה: " + String(r.title || "") : "📅 הקישור לפגישה בוטל: " + String(r.title || ""), at: new Date().toISOString(), by: me.id });
  return { ok: true, lead_id: leadId || null, prev: prev || null };
}
/**
 * פעולה על כמה לידים בבת אחת (בחירה ברשימה / "🗓 לתכנן פולואפים"): כל עובד, אותן הרשאות כמו עריכה רגילה.
 * רק שדות מהרשימה; "אירוע נסגר" לא (פותח כרטיס אירוע, דרך החלון הרגיל); ארכיון רק עם הרשאת מחיקה.
 * מחזיר את הערכים הקודמים של מה שהשתנה (prev), כך שביטול = אותה פעולה עם prev. שורה אחת בהיסטוריה לכל ליד.
 */
var BULK_FIELDS = ["next_followup", "followup_note", "assigned_to", "handling_status", "lost_reason", "archived_at", "last_contact"];
var BULK_MAX = 600;
function statusOfHandling_(h) {
  var s = String(h || "").trim();
  if (!s) return "new";
  if (s === "אירוע נסגר") return "won";
  if (s === "לא רלוונטי") return "lost";
  if (s.indexOf("נשלח תיק אירוע") === 0) return "quote";
  if (s.indexOf("פגישה") >= 0) return "meeting";
  return "talk";
}
function leadsBulk_(me, items, note) {
  if (me.ai) throw err_("אין הרשאה");
  if (!Array.isArray(items) || !items.length) return { ok: true, changed: 0, prev: [] };
  if (items.length > BULK_MAX) throw err_("יותר מדי לידים בבת אחת (עד " + BULK_MAX + ")");
  note = String(note || "").trim().slice(0, 300);
  var now = new Date().toISOString(), prev = [], changed = 0, seen = {};
  items.forEach(function (it) {
    var id = String((it && it.id) || ""), set = (it && it.set) || {};
    if (!id || seen[id]) return;
    seen[id] = 1;
    var r = findRow_("leads", id);
    if (!r || r.deleted_at) return;
    var out = { id: id }, before = {}, any = false;
    BULK_FIELDS.forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(set, k)) return;
      var v = set[k] === null || set[k] === undefined ? "" : String(set[k]).trim().slice(0, 500);
      if (k === "archived_at" && !can_(me, "delete")) throw err_("אין הרשאה להעביר לארכיון");
      if (k === "handling_status" && v === "אירוע נסגר") throw err_("סגירת אירוע: מהכרטיס של כל ליד");
      if (k === "assigned_to" && v && !findRow_("members", v)) throw err_("עובד לא מוכר");
      if ((k === "next_followup" || k === "archived_at" || k === "last_contact") && v && isNaN(new Date(v).getTime())) throw err_("תאריך לא תקין");
      if (String(r[k] == null ? "" : r[k]) === v) return;
      before[k] = r[k] == null ? "" : r[k];
      out[k] = v;
      any = true;
    });
    if (!any) return;
    if (Object.prototype.hasOwnProperty.call(out, "handling_status")) {
      var st = statusOfHandling_(out.handling_status);
      if (r.status !== st) { before.status = r.status || ""; out.status = st; }
    }
    if (Object.prototype.hasOwnProperty.call(set, "status") && Object.prototype.hasOwnProperty.call(set, "handling_status")) {
      // ביטול: הסטאטוס הפנימי חוזר בדיוק למה שהיה
      var s0 = String(set.status || "");
      if (["new", "talk", "meeting", "quote", "won", "lost"].indexOf(s0) >= 0 && s0 !== out.status) { if (!("status" in before)) before.status = r.status || ""; out.status = s0; }
    }
    out.row_rev = (Number(r.row_rev) || 0) + 1;
    out.updated_by = me.id;
    writeRow_("leads", out);
    if ("status" in out) portalOffOnStatus_(id, r.status, out.status);
    if (note) writeRow_("activities", { id: "bulk-" + Utilities.getUuid(), lead_id: id, kind: "note", text: note, at: now, by: me.id });
    prev.push({ id: id, set: before });
    changed++;
  });
  return { ok: true, changed: changed, prev: prev };
}
/** מחיקת קטגוריה ביומן: כל הפריטים שלה עוברים לקטגוריה אחרת (גם פריטים מגוגל: הקטגוריה היא שלנו, לא של גוגל). מנהל בלבד */
function calRecat_(me, from, to) {
  if (me.role !== "admin") throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  if (!/^[\w-]{1,40}$/.test(from) || !/^[\w-]{1,40}$/.test(to) || from === to) throw err_("קטגוריה לא תקינה");
  var moved = 0;
  readTable_("calendar_items").forEach(function (r) {
    if (r.cat !== from) return;
    writeRow_("calendar_items", { id: r.id, cat: to, row_rev: (Number(r.row_rev) || 0) + 1 });
    moved++;
  });
  return { ok: true, moved: moved };
}
function dupDismiss_(me, aId, bId) {
  var a = findRow_("leads", aId), b = findRow_("leads", bId);
  if (!a || !b || aId === bId) throw err_("הליד לא נמצא");
  var now = new Date().toISOString();
  [[a, b], [b, a]].forEach(function (p) {
    var x = p[0], y = p[1];
    var sus = jsonList_(x.dup_suspect).filter(function (d) { return d && d.id !== y.id; });
    var ok = jsonList_(x.dup_ok); if (ok.indexOf(y.id) < 0) ok.push(y.id);
    writeRow_("leads", { id: x.id, dup_suspect: sus.length ? JSON.stringify(sus) : "", dup_ok: JSON.stringify(ok), row_rev: (Number(x.row_rev) || 0) + 1, updated_by: me.name });
    writeRow_("activities", { id: Utilities.getUuid(), lead_id: x.id, kind: "note", text: "✓ לא כפול: חתונה אחרת מ\"" + String(y.name || "").slice(0, 80) + "\"", at: now, by: me.id });
  });
  return { ok: true };
}
var MERGE_CHILDREN = ["activities", "calendar_items", "payments", "expenses", "docs", "guests", "files", "tasks"];
function mergeLeads_(me, keepId, otherId, role) {
  if (!can_(me, "delete")) throw err_("איחוד לידים: צריך הרשאת מחיקה");
  var keep = findRow_("leads", keepId), other = findRow_("leads", otherId);
  if (!keep || !other || keepId === otherId) throw err_("הליד לא נמצא");
  var pk = findRow_("event_plans", keepId), po = findRow_("event_plans", otherId);
  if (pk && po) throw err_("לשני הלידים יש כרטיס אירוע. אי אפשר לאחד אוטומטית");
  if (po) throw err_("מאחדים לתוך הליד שיש לו כרטיס אירוע");
  MERGE_MUST_MATCH.forEach(function (f) {
    if (!emptyVal_(keep[f[0]]) && !emptyVal_(other[f[0]]) && normVal_(keep[f[0]]) !== normVal_(other[f[0]])) throw err_("לא מאחדים: " + f[1] + " שונה בין שני הלידים. תקנו באחד מהם ואז אחדו");
  });
  var row = mergeLeadRows_(keep, other, role, function () { return Utilities.getUuid(); });
  row.row_rev = (Number(keep.row_rev) || 0) + 1;
  row.updated_by = me.name;
  writeRow_("leads", row);
  portalOffOnStatus_(keepId, keep.status, row.status);
  var moved = {};
  MERGE_CHILDREN.forEach(function (t) {
    readTable_(t).forEach(function (r) { if (r.lead_id === otherId) { var u = { id: r.id, lead_id: keepId }; if (VERSIONED[t]) u.row_rev = (Number(r.row_rev) || 0) + 1; writeRow_(t, u); (moved[t] = moved[t] || []).push(r.id); } });
  });
  // לידים אחרים שסימנו את השני כ"אולי כפול": עכשיו זה הכרטיס שנשאר
  readTable_("leads").forEach(function (l) {
    if (l.id === keepId || l.id === otherId) return;
    var sus = jsonList_(l.dup_suspect), hit = false, out = [], seen = {};
    sus.forEach(function (d) { var id = d && d.id === otherId ? (hit = true, keepId) : d && d.id; if (id && !seen[id]) { seen[id] = 1; out.push({ id: id, reason: String(d.reason || "") }); } });
    if (hit) writeRow_("leads", { id: l.id, dup_suspect: out.length ? JSON.stringify(out) : "", row_rev: (Number(l.row_rev) || 0) + 1 });
  });
  // השני לא נמחק: עובר לסל המחזור כמו שהוא (תמונת מצב), עם מה שעבר ממנו, כדי שאפשר יהיה לבטל את האיחוד 30 יום
  softDeleteLead_(me, other, { merged_into: keepId, merge_moved: JSON.stringify(moved) });
  var who = [String(other.name || "").slice(0, 80), other.phone, role ? "(" + String(role).trim().slice(0, ROLE_MAX) + ")" : ""].filter(Boolean).join(" ");
  writeRow_("activities", { id: Utilities.getUuid(), lead_id: keepId, kind: "note", text: "🔗 אוחד עם ליד כפול (אותה חתונה): " + who, at: new Date().toISOString(), by: me.id });
  return { ok: true, id: keepId };
}

/* ───── קטלוג ספקים: איחוד כפולים (חייב להתאים ל-mergeSuppliers / unmergeSuppliers ב-src/lib/suppliersCatalog.ts; הבדיקות משוות) ───── */
var SUP_MERGE_FILL = ["instagram", "phone", "contact_name", "region", "includes", "price_min", "price_max", "rever_price", "location", "location_type", "capacity", "venue_info", "price_per_head", "commission", "click_producer", "contract_url", "contract_note", "contract_until"];
function supNorm_(v) { return String(v == null ? "" : v).trim().toLowerCase().replace(/\s+/g, " "); }
function supEmpty_(v) { return v === undefined || v === null || v === ""; }
/** ספק באירוע ↔ ספק בקטלוג (כמו isSame ב-catalog.ts) */
function supSame_(x, s) { if (x.supplier_id) return x.supplier_id === s.id; return !!x.name && supNorm_(x.name) === supNorm_(s.name) && (x.category || "other") === s.category; }
function supCopy_(o, skip) { var r = {}; Object.keys(o).forEach(function (k) { if (k !== skip) r[k] = o[k]; }); return r; }
function supStrings_(v) { return jsonList_(v).filter(function (x) { return typeof x === "string"; }); }
/** איחוד: other נבלע ב-keep (שדות ריקים מתמלאים, הערות של שניהם), כל ההפניות עוברות, other נשאר לא פעיל עם merged_into (לביטול). מנהלים בלבד */
function supplierMerge_(me, keepId, otherId) {
  if (me.role !== "admin" || me.ai) throw err_("איחוד ספקים: רק מנהלים");
  var keep = findRow_("suppliers", keepId), other = findRow_("suppliers", otherId);
  if (!keep || !other || keepId === otherId) throw err_("הספק לא נמצא");
  if (keep.merged_into || other.merged_into) throw err_("הספק כבר אוחד");
  var moved = { keep: {}, after: {}, plans: {}, sug: {}, money: {}, files: [], active: !!other.active };
  var upd = { id: keepId };
  SUP_MERGE_FILL.forEach(function (f) { if (supEmpty_(keep[f]) && !supEmpty_(other[f])) { moved.keep[f] = supEmpty_(keep[f]) ? "" : keep[f]; upd[f] = other[f]; } });
  if (!supEmpty_(other.notes) && supNorm_(other.notes) !== supNorm_(keep.notes)) { moved.keep.notes = supEmpty_(keep.notes) ? "" : keep.notes; upd.notes = supEmpty_(keep.notes) ? other.notes : keep.notes + "\n---\n" + other.notes; }
  Object.keys(moved.keep).forEach(function (f) { moved.after[f] = upd[f]; });
  readTable_("event_plans").forEach(function (p) {
    var u = { id: p.id }, hit = false;
    var list = jsonList_(p.suppliers).map(function (x) {
      if (!x || typeof x !== "object" || !supSame_(x, other)) return x;
      hit = true;
      (moved.plans[p.id] = moved.plans[p.id] || {})[x.id] = x.supplier_id || "";
      var y = supCopy_(x); y.supplier_id = keepId; return y;
    });
    if (hit) u.suppliers = JSON.stringify(list);
    var sug = supStrings_(p.suggested_suppliers);
    if (sug.indexOf(otherId) >= 0) {
      var had = sug.indexOf(keepId) >= 0;
      moved.sug[p.id] = had ? "d" : "r";
      u.suggested_suppliers = JSON.stringify(had ? sug.filter(function (x) { return x !== otherId; }) : sug.map(function (x) { return x === otherId ? keepId : x; }));
    }
    if (u.suppliers !== undefined || u.suggested_suppliers !== undefined) writeRow_("event_plans", supRev_(p, u));
  });
  readTable_("leads").forEach(function (l) {
    var items = jsonList_(l.money_items), ids = items.filter(function (i) { return i && i.supplier_id === otherId; }).map(function (i) { return i.id; });
    if (!ids.length) return;
    moved.money[l.id] = ids;
    writeRow_("leads", supRev_(l, { id: l.id, money_items: JSON.stringify(items.map(function (i) { if (!i || i.supplier_id !== otherId) return i; var y = supCopy_(i); y.supplier_id = keepId; return y; })) }));
  });
  readTable_("files").forEach(function (f) { if (f.supplier_id === otherId) { moved.files.push(f.id); writeRow_("files", { id: f.id, supplier_id: keepId }); } });
  if (Object.keys(upd).length > 1) writeRow_("suppliers", supRev_(keep, upd));
  writeRow_("suppliers", supRev_(other, { id: otherId, active: false, merged_into: keepId, merge_moved: JSON.stringify(moved) }));
  return { ok: true, id: keepId };
}
function supRev_(r, u) { u.row_rev = (Number(r.row_rev) || 0) + 1; return u; }
/** ביטול איחוד: מחזיר רק מה שעדיין כמו שהאיחוד השאיר (מה שנערך מאז נשאר) */
function supplierUnmerge_(me, otherId) {
  if (me.role !== "admin" || me.ai) throw err_("איחוד ספקים: רק מנהלים");
  var other = findRow_("suppliers", otherId);
  if (!other || !other.merged_into) throw err_("הספק לא אוחד");
  var keepId = other.merged_into, m;
  try { m = JSON.parse(other.merge_moved || ""); } catch (e) { throw err_("אין פרטים לביטול האיחוד"); }
  var keep = findRow_("suppliers", keepId);
  if (keep) {
    var upd = { id: keepId };
    Object.keys(m.keep || {}).forEach(function (f) { if (String(keep[f] == null ? "" : keep[f]) === String((m.after || {})[f] == null ? "" : m.after[f])) upd[f] = supEmpty_(m.keep[f]) ? "" : m.keep[f]; });
    if (Object.keys(upd).length > 1) writeRow_("suppliers", supRev_(keep, upd));
  }
  readTable_("event_plans").forEach(function (p) {
    var u = { id: p.id }, back = (m.plans || {})[p.id], how = (m.sug || {})[p.id];
    if (back) {
      var hit = false;
      var list = jsonList_(p.suppliers).map(function (x) {
        if (!x || typeof x !== "object" || !(x.id in back) || x.supplier_id !== keepId) return x;
        hit = true;
        var y = supCopy_(x, "supplier_id"); if (back[x.id]) y.supplier_id = back[x.id]; return y;
      });
      if (hit) u.suppliers = JSON.stringify(list);
    }
    if (how) {
      var sug = supStrings_(p.suggested_suppliers);
      if (sug.indexOf(otherId) < 0) u.suggested_suppliers = JSON.stringify(how === "r" && sug.indexOf(keepId) >= 0 ? sug.map(function (x) { return x === keepId ? otherId : x; }) : sug.concat([otherId]));
    }
    if (u.suppliers !== undefined || u.suggested_suppliers !== undefined) writeRow_("event_plans", supRev_(p, u));
  });
  readTable_("leads").forEach(function (l) {
    var ids = (m.money || {})[l.id];
    if (!ids) return;
    var items = jsonList_(l.money_items), mine = function (i) { return i && ids.indexOf(i.id) >= 0 && i.supplier_id === keepId; };
    if (!items.some(mine)) return;
    writeRow_("leads", supRev_(l, { id: l.id, money_items: JSON.stringify(items.map(function (i) { if (!mine(i)) return i; var y = supCopy_(i); y.supplier_id = otherId; return y; })) }));
  });
  readTable_("files").forEach(function (f) { if ((m.files || []).indexOf(f.id) >= 0 && f.supplier_id === keepId) writeRow_("files", { id: f.id, supplier_id: otherId }); });
  writeRow_("suppliers", supRev_(other, { id: otherId, active: !!m.active, merged_into: "", merge_moved: "" }));
  return { ok: true, id: otherId };
}

/** "התנתקות מכל המכשירים": כל האסימונים של העובד (כולל "זכור את המכשיר") מפסיקים לעבוד. לעצמי, או מנהל לעובד אחר */
function logoutAll_(me, staffId) {
  if (me.ai) throw err_("לא זמין בחיבור ה-AI");
  var id = staffId ? String(staffId) : me.id;
  if (id !== me.id && me.role !== "admin") throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  var m = findRow_("members", id);
  if (!m) throw err_("העובד לא נמצא");
  writeRow_("members", { id: m.id, tok_ver: (Number(m.tok_ver) || 0) + 1 });
  return { ok: true, self: id === me.id };
}

/**
 * "התנתקות" במכשיר אחד: רק האסימון הזה נחסם (לפי המזהה שלו, j), עד שהיה פג ממילא. מכשירים אחרים של העובד נשארים מחוברים.
 * נבחר על פני העלאת tok_ver (שמנתקת את כל המכשירים בלי שהעובד ביקש). אסימון ישן בלי j: נמחק רק במכשיר (עד שיפוג)
 */
var DENY_PREFIX = "tok_deny:";
function logout_(token) {
  var t = verifyToken_(token);
  if (!t || !t.j || t.a) return { ok: true };
  var props = PropertiesService.getScriptProperties();
  props.setProperty(DENY_PREFIX + t.j, String(t.exp));
  // ניקוי: חסימות של אסימונים שכבר פגו (בגוגל שיטס. ב-Supabase השרת מנקה, rever-api/handler.ts)
  if (typeof props.getProperties === "function") {
    var all = props.getProperties(), now = Date.now();
    Object.keys(all).forEach(function (k) { if (k.indexOf(DENY_PREFIX) === 0 && Number(all[k]) < now) props.deleteProperty(k); });
  }
  return { ok: true };
}

function setPin_(me, staffId, pin, oldPin, remember) {
  if (!validNewPin_(pin)) throw err_("קוד חדש: 6-8 ספרות");
  if (me.role !== "admin" && staffId !== me.id) throw err_("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  var m = findRow_("members", staffId);
  if (!m) throw err_("העובד לא נמצא");
  var self = staffId === me.id;
  // קוד לעצמי: רק עם הקוד הנוכחי (מכשיר פתוח לא מספיק כדי להשתלט על החשבון)
  // ניסיון שגוי נספר באותה נעילה של הכניסה (טוקן גנוב לא יכול לנחש את הקוד דרך החלפה)
  if (self && m.pin_hash) pinAttempt_(m, oldPin, "הקוד הנוכחי שגוי");
  m.pin_hash = hashPin_(pin); m.failed_attempts = 0; m.locked_until = "";
  m.pin_ver = (Number(m.pin_ver) || 0) + 1; // מנתק את כל האסימונים הקודמים של העובד
  writeRow_("members", m);
  return self ? { ok: true, token: makeToken_(m.id, m.pin_ver, remember) } : { ok: true };
}

// שדות בספקי האירוע שרק מנהלים רואים ("הכספת"): עלות. חוזים גלויים לכל הצוות (חייב להתאים ל-PRIVATE_SUPPLIER ב-access.ts)
var PRIVATE_SUPPLIER = ["cost"];
var CATALOG_PRIVATE = ["price_min", "price_max", "rever_price", "price_per_head", "commission", "click_producer"];
/** שדות מחיר מספריים (בדיקת תקינות). עמלה / מפיק בקליק פנימיים אבל טקסט חופשי כמו בגיליון ("10%", "כן") */
var CATALOG_PRICE_NUM = ["price_min", "price_max", "rever_price", "price_per_head"];
/** קטלוג: נקבעים רק בשרת (מתי נוסף, איחוד). merge_moved לא נשלח לאף אחד (יש בו ערכים קודמים, גם מחירים) */
var SUP_SERVER_ONLY = ["created_at", "merged_into", "merge_moved"];
/** שורות הכסף בלי עלות ו"שולם לספק" (חייב להתאים ל-stripItemCosts / keepItemCosts ב-money.ts) */
function stripItemCosts_(json) {
  if (!json) return json;
  try { return JSON.stringify(JSON.parse(json).map(function (i) { delete i.cost; delete i.cost_paid; return i; })); } catch (x) { return json; }
}
function keepItemCosts_(next, prev) {
  if (!next) return prev || "";
  try {
    var old = {};
    (prev ? JSON.parse(prev) : []).forEach(function (i) { old[i.id] = i; });
    return JSON.stringify(JSON.parse(next).map(function (i) {
      var o = old[i.id] || {};
      delete i.cost; delete i.cost_paid;
      if (o.cost !== undefined) i.cost = o.cost;
      if (o.cost_paid) i.cost_paid = o.cost_paid;
      return i;
    }));
  } catch (x) { return prev || ""; }
}
function stripCosts_(json) {
  if (!json) return json;
  try { return JSON.stringify(JSON.parse(json).map(function (s) { PRIVATE_SUPPLIER.forEach(function (k) { delete s[k]; }); return s; })); } catch (x) { return json; }
}
function keepCosts_(next, prev) {
  if (!next) return next;
  try {
    var old = {};
    (prev ? JSON.parse(prev) : []).forEach(function (s) { old[s.id] = s; });
    return JSON.stringify(JSON.parse(next).map(function (s) {
      var o = old[s.id] || {};
      PRIVATE_SUPPLIER.forEach(function (k) { if (o[k] !== undefined) s[k] = o[k]; else delete s[k]; });
      return s;
    }));
  } catch (x) { return ""; }
}

/* ───────────── קישור ללקוח (קריאה בלבד) ───────────── */
// חייב להתאים ל-src/lib/portal.ts (הבדיקות משוות בין השניים)
var CHECK_IDS = ["contract", "deposit", "meeting", "suppliers", "timeline", "venue", "invoice", "final_payment"];
var CLIENT_STEP_LABELS = { contract: "החוזה נחתם", deposit: "מקדמה התקבלה", meeting: "פגישת תיאום", suppliers: "הספקים נסגרו", timeline: "לו״ז סופי", venue: "תיאום עם המקום", invoice: "חשבונית", final_payment: "תשלום אחרון" };
var DEFAULT_CLIENT_STEPS = []; // כבויים עד שהצוות בוחר (חייב להתאים ל-portal.ts)
var DOC_LABELS = { quote: "הצעת מחיר", invoice: "חשבונית מס", receipt: "קבלה" };
var SUP_CATS = { venue: ["אולם / מקום", "🏛️"], catering: ["קייטרינג", "🍽️"], design: ["הפקה / עיצוב", "🎨"], flowers: ["פרחים", "💐"], photo: ["צילום", "📸"], video: ["וידאו", "🎥"], dj: ["DJ", "🎧"], light: ["תאורה והגברה", "💡"], attraction: ["אטרקציות", "🎉"], makeup: ["איפור ושיער", "💄"], transport: ["הסעות", "🚌"], other: ["אחר", "🤝"] };

/** סשן הזוג: 30 יום, ומתחדש בשימוש (portal_view מחזיר session חדש כשנשארו פחות מ-15 יום) */
var CLIENT_DAYS = 30, CLIENT_RENEW_DAYS = 15, CLIENT_MAX_TRIES = 5, CLIENT_LOCK_MIN = 15;
/** נעילה מדורגת אחרי כל 5 טעויות ברצף: רבע שעה, שעה, ואז 24 שעות. המונה מתאפס רק בכניסה נכונה או בקוד חדש */
var CLIENT_LOCK_STEPS_MIN = [15, 60, 24 * 60];
var CLIENT_FAILS_TEXT = "🔒 ניסיונות כניסה שגויים לדף הזוג";
// חייב להתאים ל-src/lib/portal.ts
var CLIENT_LOGIN_ERROR = "הקוד לא נכון. בדקו את 6 הספרות ונסו שוב";
var CLIENT_LOCKED_ERROR = "יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה, או לבקש מאיתנו קוד חדש";
var CLIENT_LINK_INACTIVE = "הקישור לא פעיל. בקשו מאיתנו קישור חדש";
var CLIENT_PAGE_INACTIVE = "הדף אינו פעיל כרגע. פנו לאיש הקשר שלכם";

/** קוד שגוי: הודעה + כמה ניסיונות נשארו (חייב להתאים ל-clientLoginFail ב-src/lib/portal.ts). אזהרת נעילה רק כשנשארו 2 או פחות */
function clientLoginFail_(fails) {
  var n = Math.max(1, Math.floor(Number(fails) || 1));
  var remaining = n % CLIENT_MAX_TRIES === 0 ? 0 : CLIENT_MAX_TRIES - (n % CLIENT_MAX_TRIES);
  if (remaining === 0) return { error: CLIENT_LOCKED_ERROR, remaining: 0 };
  var left = remaining === 1 ? "נשאר ניסיון אחד" : "נשארו " + remaining + " ניסיונות";
  return { error: "הקוד לא נכון. " + left + (remaining <= 2 ? " לפני נעילה זמנית" : ""), remaining: remaining };
}
/** מסך הכניסה (ציבורי, לפני הקוד): שם העסק וטלפון העסק בלבד (חייב להתאים ל-clientPublic ב-src/lib/portal.ts) */
function clientPublic_(settings) {
  settings = settings || {};
  var business = String(settings.business_name == null ? "" : settings.business_name).replace(/[<>]/g, "").trim().slice(0, 80);
  var phone = String(settings.contact_phone == null ? "" : settings.contact_phone).replace(/[^\d+\- ]/g, "").trim().slice(0, 20);
  var out = { business: business };
  if (phone) out.phone = phone;
  return out;
}
/** תפקיד המפיק לזוג: רק תפקיד שמיועד ללקוח, אחרת בלי (חייב להתאים ל-clientTitle ב-src/lib/portal.ts) */
var CLIENT_TITLE_RE = /מפיק|מפיקה|הפקה|מנהל(?:ת)? אירוע|רכז|מלווה|producer|planner|coordinator/i;
function clientTitle_(t) {
  var s = String(t == null ? "" : t).replace(/\s+/g, " ").trim().slice(0, 40);
  return s && CLIENT_TITLE_RE.test(s) ? s : "";
}

function makeClientToken_(pid, ver) {
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ typ: "client", pid: pid, v: ver, exp: Date.now() + CLIENT_DAYS * 86400000 }));
  return payload + "." + sign_("client:" + payload);
}
function verifyClientToken_(t) {
  if (!t || typeof t !== "string") return null;
  var p = t.split(".");
  if (p.length !== 2 || !safeEq_(sign_("client:" + p[0]), p[1])) return null;
  try {
    var o = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(p[0])).getDataAsString());
    return o.typ === "client" && typeof o.pid === "string" && o.exp > Date.now() ? { pid: o.pid, v: Number(o.v) || 0, exp: Number(o.exp) } : null;
  } catch (x) { return null; }
}

/** האירוע של הזוג לפי האסימון ("קוד חדש" מנתק אסימונים ישנים) */
function planBySession_(session) {
  var s = verifyClientToken_(session);
  if (!s) return null;
  var plan = findRow_("event_plans", s.pid);
  if (!plan || !plan.portal_enabled || (Number(plan.portal_code_ver) || 0) !== s.v) return null;
  var lead = findRow_("leads", plan.id);
  if (!lead) return null;
  if (lead.status !== "won" || lead.archived_at) throw err_(CLIENT_PAGE_INACTIVE, "inactive"); // לא רלוונטי: הודעה, לא חזרה למסך הקוד
  return { plan: plan, lead: lead, exp: s.exp };
}
function viewOf_(lead, plan) { return clientView_(lead, plan, readTable_("payments"), readTable_("docs"), readTable_("settings"), readTable_("members"), catalogForClient_()); }
/** קטלוג הספקים לדף הלקוח: רק מזהה, קטגוריה, שם ואינסטגרם. גיליון ישן בלי הלשונית = רשימה ריקה */
function catalogForClient_() {
  try {
    return readTable_("suppliers").map(function (s) { return { id: s.id, category: s.category, name: s.name, instagram: s.instagram, includes: s.includes }; });
  } catch (x) { return []; }
}

/**
 * מסלול הזוג (בלי קוד עובד): שגיאה לא צפויה (למשל "Lock timeout") חוזרת כהודעה כללית בעברית,
 * בלי לחשוף פרטים פנימיים. שגיאות שלנו (err_) עוברות כמו שהן.
 */
function portalGuard_(fn) {
  try { return fn(); } catch (x) {
    if (x && x.mine) throw x;
    throw err_("משהו השתבש. נסו שוב בעוד רגע");
  }
}
/**
 * מגבלת קצב כללית לבקשות של זוגות (לכל הזוגות יחד, לדקה), כדי שסקריפט לא יתקע את הצוות על המנעול.
 * רק ב-Apps Script (CacheService). ב-Edge אין CacheService, ושם יש מגבלות של Supabase.
 */
function throttle_(kind, perMinute) {
  if (typeof CacheService === "undefined") return;
  var c = CacheService.getScriptCache(), k = "rl:" + kind + ":" + Math.floor(Date.now() / 60000);
  var n = (Number(c.get(k)) || 0) + 1;
  if (n > perMinute) throw err_("יותר מדי בקשות כרגע. נסו שוב בעוד דקה");
  c.put(k, String(n), 120);
}

/** הזוג נכנס מהקישור האישי שלו + קוד. כל 5 טעויות ברצף נועלות: רבע שעה, שעה, 24 שעות */
function clientWait_(ms) { var m = Math.ceil(ms / 60000); if (m <= 60) return m === 60 ? "שעה" : m + " דקות"; var h = Math.ceil(m / 60); return h + " שעות"; }
function clientLockedText_(ms) { return ms <= CLIENT_LOCK_MIN * 60000 ? CLIENT_LOCKED_ERROR : "יותר מדי ניסיונות. אפשר לנסות שוב בעוד " + clientWait_(ms) + ", או לבקש מאיתנו קוד חדש"; }
function portalLogin_(token, code) {
  var t = String(token == null ? "" : token).trim(), c = String(code == null ? "" : code).trim();
  if (t.length < 20) throw err_(CLIENT_LINK_INACTIVE);
  if (!/^\d{6}$/.test(c)) throw err_(CLIENT_LOGIN_ERROR);
  // קודם מחפשים את הקישור בלי המנעול: קישור לא קיים / כבוי לא תופס את המנעול של הצוות
  var found = null;
  readTable_("event_plans").forEach(function (p) { if (p.portal_token && p.portal_token === t) found = p; });
  if (!found || !found.portal_enabled) throw err_(CLIENT_LINK_INACTIVE);
  return withLock_(function () {
    var plan = findRow_("event_plans", found.id), now = Date.now(); // קריאה טרייה בתוך המנעול (מונה הטעויות)
    if (plan && plan.portal_token !== t) plan = null;
    var lead = plan && findRow_("leads", plan.id);
    if (!plan || !plan.portal_enabled || !lead) throw err_(CLIENT_LINK_INACTIVE);
    if (lead.status !== "won" || lead.archived_at) throw err_(CLIENT_PAGE_INACTIVE, "inactive");
    var until = plan.portal_locked_until ? new Date(plan.portal_locked_until).getTime() : 0;
    if (until > now) throw err_(clientLockedText_(until - now));
    plan.portal_seq = (Number(plan.portal_seq) || 0) + 1; // כמו login_: ניסיון אחד לכל מצב, גם כשהקוד נכון
    if (!plan.portal_code || String(plan.portal_code) !== c) {
      // המונה ממשיך אחרי נעילה (לא מתאפס): כל 5 טעויות = נעילה ארוכה יותר. נרשם בהיסטוריה, כדי שהצוות יראה
      var fails = (Number(plan.portal_fails) || 0) + 1, step = fails % CLIENT_MAX_TRIES === 0 ? fails / CLIENT_MAX_TRIES : 0;
      var mins = step ? CLIENT_LOCK_STEPS_MIN[Math.min(step, CLIENT_LOCK_STEPS_MIN.length) - 1] : 0;
      plan.portal_fails = fails; plan.portal_locked_until = mins ? new Date(now + mins * 60000).toISOString() : "";
      writeRow_("event_plans", plan);
      if (mins) writeRow_("activities", { id: Utilities.getUuid(), lead_id: plan.id, kind: "note", text: CLIENT_FAILS_TEXT + ": " + fails + " ברצף. הכניסה נעולה ל" + clientWait_(mins * 60000), at: new Date(now).toISOString() });
      var f = clientLoginFail_(fails), e = err_(mins ? clientLockedText_(mins * 60000) : f.error);
      e.remaining = mins ? 0 : f.remaining;
      throw e;
    }
    plan.portal_fails = 0; plan.portal_locked_until = ""; writeRow_("event_plans", plan);
    return { session: makeClientToken_(plan.id, Number(plan.portal_code_ver) || 0) };
  });
}

/**
 * הדף של הזוג (אחרי כניסה). "נצפה לאחרונה" מתעדכן לכל היותר פעם ב-10 דקות, והיסטוריה פעם ב-6 שעות,
 * כך שרענון של הדף לא תופס את המנעול של הצוות בכל פעם.
 */
function portalView_(session) {
  var d = planBySession_(session);
  if (!d) throw err_("נדרשת כניסה מחדש", "auth");
  var seen = d.plan.portal_seen_at ? new Date(d.plan.portal_seen_at).getTime() : 0;
  if (!seen || Date.now() - seen >= 10 * 60e3) {
    withLock_(function () {
      var p = findRow_("event_plans", d.plan.id), now = new Date().toISOString(), prev = p.portal_seen_at;
      p.portal_seen_at = now; writeRow_("event_plans", p);
      if (!prev || new Date(now) - new Date(prev) >= 6 * 3600e3) writeRow_("activities", { id: Utilities.getUuid(), lead_id: d.plan.id, kind: "note", text: "👀 הלקוח צפה בדף האירוע", at: now });
    });
  }
  var out = { view: viewOf_(d.lead, d.plan) };
  // סשן מתחדש בשימוש: נשארו פחות מ-15 יום = סשן חדש של 30 יום (אותה גרסת קוד; "ניתוק כל המכשירים" עדיין מבטל)
  if (d.exp - Date.now() < CLIENT_RENEW_DAYS * 86400000) out.session = makeClientToken_(d.plan.id, Number(d.plan.portal_code_ver) || 0);
  return out;
}

/**
 * "ניתוק כל המכשירים של הזוג" (הצוות, עם הרשאת קישור ללקוח): כל הכניסות של הזוג מפסיקות לעבוד, בלי להחליף את הקוד.
 * מעלה את portal_code_ver (עותק ישן של הדף אצל הצוות לא מחזיר אותו: staleAccess_). נרשם בהיסטוריה
 */
function portalLogoutAll_(me, id) {
  if (me.ai || !can_(me, "portal")) throw err_("אין הרשאה לקישור ללקוח");
  var plan = id && findRow_("event_plans", id);
  if (!plan || leadGone_(id)) throw err_("האירוע לא נמצא");
  var ver = (Number(plan.portal_code_ver) || 0) + 1;
  writeRow_("event_plans", { id: plan.id, portal_code_ver: ver });
  writeRow_("activities", { id: Utilities.getUuid(), lead_id: plan.id, kind: "note", text: "🚪 הזוג נותק מכל המכשירים (" + me.name + ")", at: new Date().toISOString(), by: me.id });
  return { ok: true, portal_code_ver: ver };
}

/** תצוגה מקדימה לצוות לפי הקישור הסודי: קריאה בלבד, לא נרשמת צפייה */
function portalPreview_(token) {
  if (!token || String(token).length < 20) throw err_("הקישור לא פעיל");
  var plan = null;
  readTable_("event_plans").forEach(function (p) { if (p.portal_token === token) plan = p; });
  if (!plan || !plan.portal_enabled) throw err_("הקישור לא פעיל");
  var lead = findRow_("leads", plan.id);
  if (!lead || lead.status !== "won" || lead.archived_at) throw err_("הקישור לא פעיל");
  return { view: viewOf_(lead, plan) };
}

/** הפעולה היחידה שהלקוח כותב: המשימות שלהם */
function portalTasks_(session, req) {
  return withLock_(function () {
    var d = planBySession_(session);
    if (!d) throw err_("נדרשת כניסה מחדש", "auth");
    return saveTasks_(d.plan, req, true);
  });
}

/* ───── המוזמנים (חייב להתאים ל-src/lib/guests.ts: sanitizeGuest, applyGuestBatch) ───── */
var MAX_GUESTS = 1500;
var GUEST_CONFLICT = "המוזמן עודכן בינתיים על ידי מישהו אחר. טענו את הגרסה החדשה, בדקו ונסו שוב";
/** בדיקת גרסה (חייב להתאים ל-nextGuestRev): נשלחת הגרסה שנראתה +1. מוזמן חדש = 1 */
function nextGuestRev_(prev, sent) {
  if (!prev) return 1;
  var cur = Number(prev.rev) || 0;
  if (Number(sent) !== cur + 1) throw err_(GUEST_CONFLICT, "conflict");
  return cur + 1;
}
function gstr_(v, n) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n); }
function sanitizeGuest_(x) {
  var o = x && typeof x === "object" ? x : {};
  var id = String(o.id == null ? "" : o.id);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw err_("מזהה מוזמן לא תקין");
  var name = gstr_(o.name, 80);
  if (!name) throw err_("חסר שם למוזמן");
  var count = Math.round(Number(o.count == null ? 1 : o.count));
  var g = { id: id, name: name, count: isFinite(count) && count >= 1 ? Math.min(count, 30) : 1, rsvp: ["pending", "yes", "no", "maybe"].indexOf(o.rsvp) >= 0 ? o.rsvp : "pending" };
  var phone = gstr_(o.phone, 20).replace(/[^\d+\- ]/g, "");
  if (phone) g.phone = phone;
  if (["groom", "bride", "both"].indexOf(String(o.side)) >= 0) g.side = o.side;
  var group = gstr_(o.group_name, 40); if (group) g.group_name = group;
  var table = gstr_(o.table_no, 10); if (table) g.table_no = table;
  var notes = gstr_(o.notes, 200); if (notes) g.notes = notes;
  ["arrived", "kids"].forEach(function (k) { // חייב להתאים ל-sanitizeGuest ב-src/lib/guests.ts
    if (o[k] === undefined || o[k] === null || o[k] === "") return;
    var n = Math.round(Number(o[k]));
    if (isFinite(n) && n >= 0) g[k] = Math.min(n, 30);
  });
  return g;
}
/** מוזמן שהצוות הוסיף (חייב להתאים ל-staffGuest ב-src/lib/guests.ts) */
var STAFF_GUEST_MSG = "את המוזמן הזה הוסיף הצוות. לשינוי פנו אלינו";
function staffGuest_(g) { return !!g && !!g.added_by && g.added_by !== "couple"; }
function sameGuest_(g, prev) {
  return GUEST_VIEW.every(function (k) { return k === "rev" || k === "notes" || String(g[k] == null ? "" : g[k]) === String(prev[k] == null ? "" : prev[k]); }); // הערות: ראו viewGuest_
}
function applyGuestBatch_(existing, all, leadId, input, now, addedBy) {
  var ups = Array.isArray(input.upserts) ? input.upserts : [];
  var dels = Array.isArray(input.deletes) ? input.deletes.map(String) : [];
  if (ups.length > MAX_GUESTS || dels.length > MAX_GUESTS) throw err_("עד " + MAX_GUESTS + " מוזמנים לאירוע");
  var mine = {}, couple = !addedBy || addedBy === "couple";
  existing.forEach(function (g) { mine[g.id] = g; });
  dels.forEach(function (id) {
    if (!mine[id]) throw err_("מוזמן לא נמצא");
    if (couple && staffGuest_(mine[id])) throw err_(STAFF_GUEST_MSG);
  });
  var rows = ups.map(function (u) {
    var g = sanitizeGuest_(u);
    if (all.some(function (x) { return x.id === g.id && x.lead_id !== leadId; })) throw err_("מוזמן לא נמצא");
    var prev = mine[g.id];
    // הזוג לא עורך מוזמן שהצוות הוסיף. אותו ערך בדיוק (למשל ייבוא חוזר): פשוט לא נשמר
    if (couple && prev && staffGuest_(prev)) {
      if (sameGuest_(g, prev)) return null;
      throw err_(STAFF_GUEST_MSG);
    }
    g.rev = nextGuestRev_(prev, u && u.rev);
    g.lead_id = leadId; g.added_by = prev && prev.added_by ? prev.added_by : addedBy || "couple"; g.created_at = prev && prev.created_at ? prev.created_at : now;
    return g;
  }).filter(Boolean);
  var after = {};
  existing.forEach(function (g) { after[g.id] = 1; });
  rows.forEach(function (g) { after[g.id] = 1; });
  dels.forEach(function (id) { delete after[id]; });
  if (Object.keys(after).length > MAX_GUESTS) throw err_("עד " + MAX_GUESTS + " מוזמנים לאירוע");
  return { upserts: rows, deletes: dels };
}
/** מה שהזוג מקבל (חייב להתאים ל-viewGuest ב-src/lib/guests.ts) */
var GUEST_VIEW = ["id", "name", "phone", "side", "group_name", "count", "rsvp", "table_no", "arrived", "kids", "notes", "rev"];
function viewGuest_(g, staffNotes) {
  // הערה על מוזמן של הצוות: רק כשהודלק "הערות הצוות על מוזמנים" (חייב להתאים ל-viewGuest ב-src/lib/guests.ts)
  var o = {}, staff = !!g.added_by && g.added_by !== "couple";
  GUEST_VIEW.forEach(function (k) { if (g[k] !== undefined && g[k] !== null && g[k] !== "" && !(k === "notes" && staff && staffNotes !== true)) o[k] = g[k]; });
  o.added_by = staff ? "staff" : "couple";
  return o;
}
function guestsSectionOn_(plan) { var s = parse_(plan.portal_sections, {}) || {}; return s.guests === true; }
/** הזוג: רק המוזמנים של האירוע שלהם */
function portalGuests_(session) {
  var d = planBySession_(session);
  if (!d) throw err_("נדרשת כניסה מחדש", "auth");
  if (!guestsSectionOn_(d.plan)) throw err_("רשימת המוזמנים לא פתוחה");
  var staffNotes = (parse_(d.plan.portal_sections, {}) || {}).guest_notes === true;
  return { guests: readTable_("guests").filter(function (g) { return g.lead_id === d.plan.id; }).map(function (g) { return viewGuest_(g, staffNotes); }), max: MAX_GUESTS };
}
function portalGuestsSave_(session, req) {
  return withLock_(function () {
    var d = planBySession_(session);
    if (!d) throw err_("נדרשת כניסה מחדש", "auth");
    if (!guestsSectionOn_(d.plan)) throw err_("רשימת המוזמנים לא פתוחה");
    return saveGuestBatch_(d.plan.id, req, "couple");
  });
}
/** הצוות: אותה שמירה באצווה (ייבוא / עריכה), באירוע אחד. נוסף על ידי = העובד */
function staffGuestsSave_(me, req) {
  return withLock_(function () {
    var lead = findRow_("leads", String(req.lead_id || ""));
    if (!lead || lead.deleted_at) throw err_("האירוע לא נמצא");
    if (!can_(me, "delete") && Array.isArray(req.deletes) && req.deletes.length) {
      var mine = {}; readTable_("guests").forEach(function (g) { if (g.added_by === me.name) mine[g.id] = 1; });
      if (req.deletes.some(function (id) { return !mine[String(id)]; })) throw err_("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
    }
    return saveGuestBatch_(lead.id, req, me.name);
  });
}
function saveGuestBatch_(leadId, req, addedBy) {
  var all = readTable_("guests"), existing = all.filter(function (g) { return g.lead_id === leadId; });
  var r = applyGuestBatch_(existing, all, leadId, req, new Date().toISOString(), addedBy);
  var known = {}; existing.forEach(function (g) { known[g.id] = 1; });
  // מוזמן שנמחק ועכשיו מגיעה עליו שמירה ישנה (מכשיר אחר / תור): לא חוזר
  var dead = {}; readTable_("tombstones").forEach(function (x) { if (x.tbl === "guests") dead[x.row_id] = 1; });
  var gone = 0;
  r.upserts = r.upserts.filter(function (g) { if (!known[g.id] && dead[g.id]) { gone++; return false; } return true; });
  var fresh = r.upserts.filter(function (g) { return !known[g.id]; });
  r.upserts.filter(function (g) { return known[g.id]; }).forEach(function (g) { writeRow_("guests", g); });
  if (fresh.length) appendRows_("guests", fresh);
  r.deletes.forEach(function (id) { deleteRow_("guests", id); tombstone_("guests", id, addedBy === "couple" ? null : { id: addedBy }); });
  return { ok: true, count: existing.length + fresh.length - r.deletes.length, gone: gone };
}

/* ───── המשימות של הזוג: ולידציה ושמירה (חייב להתאים ל-src/lib/tasks.ts + portal.ts) ───── */
var TASK_LIMITS = { count: 100, title: 120, note: 300, id: 40, dismissed: 200 };
var TASK_OWNERS = ["a", "b", "both", "none"], TASK_STATUSES = ["todo", "doing", "on_it"];
var TASK_CATS = ["guests", "rabbinate", "outfit", "rings", "transport", "day", "money", "after", "other"];
var TASKS_LOG_PREFIX = "✅ הזוג עדכן משימות";

function str_(v, max) { return typeof v === "string" ? v.trim().slice(0, max) : ""; }
function sanitizeTasks_(input) {
  if (!Array.isArray(input)) throw err_("רשימה לא תקינה");
  if (input.length > TASK_LIMITS.count) throw err_("עד " + TASK_LIMITS.count + " משימות");
  var seen = {};
  return input.map(function (raw, i) {
    var r = raw && typeof raw === "object" ? raw : {};
    var id = str_(r.id, TASK_LIMITS.id), title = str_(r.title, TASK_LIMITS.title + 1);
    if (!id || seen[id]) throw err_("משימה בלי מזהה");
    if (!title) throw err_("משימה בלי שם");
    if (title.length > TASK_LIMITS.title) throw err_("שם משימה עד " + TASK_LIMITS.title + " תווים");
    seen[id] = 1;
    if (TASK_OWNERS.indexOf(r.owner) < 0) throw err_("אחראי לא תקין");
    if (TASK_STATUSES.indexOf(r.status) < 0) throw err_("סטטוס לא תקין");
    if (r.section !== "before" && r.section !== "after") throw err_("חלק לא תקין");
    var start = str_(r.start, 10);
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw err_("תאריך לא תקין");
    var note = str_(r.note, TASK_LIMITS.note), order = Number(r.order);
    var t = { id: id, title: title, owner: r.owner, category: TASK_CATS.indexOf(r.category) >= 0 ? r.category : "other", status: r.status, done: r.done === true, section: r.section, order: isFinite(order) ? Math.round(order) : i };
    if (start) t.start = start;
    if (note) t.note = note;
    return t;
  });
}
/** המשימות כפי שהן נשלחות ללקוח: רק שדות ידועים, בלי לזרוק (חייב להתאים ל-viewTasks ב-src/lib/tasks.ts) */
function viewTasks_(s) {
  var list = parse_(s, []), out = [];
  if (!Array.isArray(list)) return out;
  list.forEach(function (raw, i) {
    var r = raw && typeof raw === "object" ? raw : {};
    var id = str_(r.id, TASK_LIMITS.id), title = str_(r.title, TASK_LIMITS.title);
    if (!id || !title) return;
    var start = str_(r.start, 10), note = str_(r.note, TASK_LIMITS.note), order = Number(r.order);
    var t = { id: id, title: title, owner: TASK_OWNERS.indexOf(r.owner) >= 0 ? r.owner : "none", category: TASK_CATS.indexOf(r.category) >= 0 ? r.category : "other", status: TASK_STATUSES.indexOf(r.status) >= 0 ? r.status : "todo", done: r.done === true, section: r.section === "after" ? "after" : "before", order: isFinite(order) ? Math.round(order) : i };
    if (start && /^\d{4}-\d{2}-\d{2}$/.test(start)) t.start = start;
    if (note) t.note = note;
    out.push(t);
  });
  return out.slice(0, TASK_LIMITS.count);
}
function sanitizeDismissed_(input) {
  if (!Array.isArray(input)) return [];
  var out = [];
  input.forEach(function (x) { if (typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x) && out.indexOf(x) < 0) out.push(x); });
  return out.slice(0, TASK_LIMITS.dismissed);
}
function describeChange_(prev, next) {
  var before = {}, after = {};
  prev.forEach(function (t) { before[t.id] = t; });
  next.forEach(function (t) { after[t.id] = t; });
  var done = next.filter(function (t) { return t.done && before[t.id] && !before[t.id].done; }).map(function (t) { return t.title; });
  var added = next.filter(function (t) { return !before[t.id]; }).map(function (t) { return t.title; });
  var removed = prev.filter(function (t) { return !after[t.id]; }).map(function (t) { return t.title; });
  var parts = [];
  if (done.length) parts.push("סימנו: " + done.join(", "));
  if (added.length) parts.push("הוסיפו: " + added.join(", "));
  if (removed.length) parts.push("מחקו: " + removed.join(", "));
  return parts.join(" · ") || "עדכנו פרטים";
}
function saveTasks_(plan, req, client) {
  var s = parse_(plan.portal_sections, {}) || {};
  if (client && s.tasks !== true) throw err_("המשימות לא פתוחות לעריכה");
  var cur = Number(plan.client_tasks_rev) || 0;
  if (Number(req.rev) !== cur) throw err_("הרשימה עודכנה בינתיים. טוענים מחדש", "conflict");
  var tasks = sanitizeTasks_(req.tasks), prev = parse_(plan.client_tasks, []);
  if (!Array.isArray(prev)) prev = [];
  var row = findRow_("event_plans", plan.id) || { id: plan.id };
  row.client_tasks = JSON.stringify(tasks);
  row.client_tasks_rev = cur + 1;
  row.dismissed_suggestions = JSON.stringify(sanitizeDismissed_(req.dismissed != null ? req.dismissed : parse_(plan.dismissed_suggestions, [])));
  writeRow_("event_plans", row);
  if (client) {
    var now = new Date().toISOString(), change = describeChange_(prev, tasks);
    var last = readTable_("activities").filter(function (a) { return a.lead_id === plan.id && String(a.text).indexOf(TASKS_LOG_PREFIX) === 0; }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); })[0];
    var merged = last ? last.text + " · " + change : "";
    if (last && new Date(now) - new Date(last.at) < 3600e3 && merged.length <= 400) {
      last.text = merged; last.at = now; writeRow_("activities", last);
    } else writeRow_("activities", { id: Utilities.getUuid(), lead_id: plan.id, kind: "note", text: (TASKS_LOG_PREFIX + ": " + change).slice(0, 400), at: now });
  }
  return { rev: cur + 1 };
}
function keepPaid_(next, prev) {
  var old = {};
  var p0 = parse_(prev, []);
  if (Array.isArray(p0)) p0.forEach(function (p) { old[p.id] = p.paid; });
  var n = parse_(next, null);
  if (!Array.isArray(n)) return prev || "";
  return JSON.stringify(n.map(function (p) { var o = {}; Object.keys(p).forEach(function (k) { if (k !== "paid") o[k] = p[k]; }); if (old[p.id]) o.paid = old[p.id]; return o; }));
}
function partners_(lead, plan) {
  var parts = String(lead.name || "").split(/\s+ו(?=\S)|\s*&\s*|\s*\+\s*/);
  var a = plan.partner_a || (parts.length > 1 ? parts[0].trim() : "");
  var b = plan.partner_b || (parts.length > 1 ? parts[1].trim() : "");
  return { a: a || "צד א׳", b: b || "צד ב׳" };
}

function parse_(s, d) { if (!s) return d; try { return JSON.parse(s); } catch (x) { return d; } }
function timeKey_(t) { var p = String(t || "").split(":"); var h = Number(p[0]) || 0, m = Number(p[1]) || 0; return (h < 6 ? h + 24 : h) * 60 + m; }

/** "@name" / instagram.com/name → "name", אחרת undefined (חייב להתאים ל-instagramHandle ב-src/lib/catalog.ts) */
function igHandle_(raw) {
  var s = String(raw == null ? "" : raw).trim();
  if (!s) return undefined;
  var m = s.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  var h = (m ? m[1] : s.replace(/^@/, "")).replace(/\/+$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(h) ? h : undefined;
}
/* ───── תצוגת ספקים לזוג (חייב להתאים ל-src/lib/supplierView.ts) ───── */
var SUP_LAYOUTS = { cards: 1, list: 1, timeline: 1, domains: 1 };
var SUP_LAYOUT_DEFAULT = "cards";
function isLayout_(v) { return typeof v === "string" && Object.prototype.hasOwnProperty.call(SUP_LAYOUTS, v); }
function supplierLayout_(plan, settings) { return isLayout_(plan) ? plan : isLayout_(settings) ? settings : SUP_LAYOUT_DEFAULT; }
function hhmm_(raw) {
  var m = String(raw == null ? "" : raw).trim().match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (!m) return undefined;
  var h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return undefined;
  return (h < 10 ? "0" : "") + h + ":" + (mi < 10 ? "0" : "") + mi;
}
/**
 * מה שיוצא לזוג על ספק: רשימה סגורה בלבד (חייב להתאים ל-CLIENT_SUPPLIER_FIELDS ב-src/lib/portal.ts).
 * חוזה (contract_url / contract_note), טלפון, עלות, פירוט פנימי ולינק: לעולם לא נשלחים, גם לספק שאישר
 */
var CLIENT_SUPPLIER_FIELDS = ["name", "cat", "closed", "instagram", "price", "includes", "time"]; // בלי "place": הערת יום האירוע נשארת פנימית
function pickClientSupplier_(item) {
  var out = {};
  CLIENT_SUPPLIER_FIELDS.forEach(function (k) { if (item[k] !== undefined) out[k] = item[k]; });
  return out;
}
/** הספקים שהזוג רואה, לפי קטגוריה (חייב להתאים ל-clientSuppliers ב-src/lib/portal.ts) */
function clientSuppliers_(plan, catalog) {
  var key = function (name, cat) { return String(name == null ? "" : name).trim().toLowerCase() + "|" + (typeof cat === "string" && cat ? cat : "other"); };
  var known = function (cat) { return SUP_CATS[cat] ? cat : "other"; };
  var raw = parse_(plan.suppliers, []);
  var own = (Array.isArray(raw) ? raw : []).filter(function (x) { return x && typeof x === "object"; });
  var closed = {};
  own.forEach(function (x) { if (x.confirmed && x.name && x.show_client === true) closed[key(x.name, x.category)] = 1; }); // "סגור" רק מספק שמוצג לזוג
  var rows = [];
  // תג מחיר ללקוח (ידני לאירוע) ו"מה השירות כולל" (מהקטלוג, או דריסה לאירוע). חייב להתאים ל-clientSuppliers ב-portal.ts
  var txt = function (v, n) { return String(v == null ? "" : v).replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n); };
  var push = function (name, cat, ig, price, includes, time, place) {
    var n = String(name == null ? "" : name).trim().slice(0, 80);
    if (!n) return;
    var c = known(cat), k = key(n, c);
    var have = rows.filter(function (r) { return r.k === k; })[0];
    var item = have ? have.item : { name: n, cat: c, closed: !!closed[k] };
    var h = igHandle_(ig);
    if (h && !item.instagram) item.instagram = h;
    var p = txt(price, 40), inc = txt(includes, 300), t = hhmm_(time), pl = txt(place, 80);
    if (p) item.price = p;
    if (inc) item.includes = inc;
    if (t) item.time = t;
    if (pl) item.place = pl;
    if (!have) rows.push({ cat: c, k: k, item: item });
  };
  var ids = parse_(plan.suggested_suppliers, []);
  (Array.isArray(ids) ? ids : []).forEach(function (id) {
    if (typeof id !== "string") return;
    var s = catalog.filter(function (c) { return c.id === id; })[0];
    if (s) push(s.name, s.category, s.instagram, "", s.includes);
  });
  own.forEach(function (x) {
    if (x.show_client !== true || !x.name) return; // רק ספק שסומן במפורש "הזוג רואה"
    var m = catalog.filter(function (c) { return (x.supplier_id && c.id === x.supplier_id) || key(c.name, c.category) === key(x.name, known(x.category)); })[0];
    push(x.name, x.category, m && m.instagram, x.client_price, x.includes || (m && m.includes), x.arrival_time);
  });
  return Object.keys(SUP_CATS).map(function (id) {
    var items = rows.filter(function (r) { return r.cat === id; }).map(function (r) { return r.item; });
    items = items.filter(function (i) { return i.closed; }).concat(items.filter(function (i) { return !i.closed; })).map(pickClientSupplier_);
    return { category: SUP_CATS[id][0], icon: SUP_CATS[id][1], closed: items.some(function (i) { return i.closed; }), items: items };
  }).filter(function (g) { return g.items.length; });
}
/* ───── טקסטים ערוכים (חייב להתאים ל-src/lib/labels.ts: cleanLabel, sanitizeLabels, clientLabels) ───── */
function cleanLabel_(v) {
  return String(v == null ? "" : v).replace(/[<>]/g, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}
function sanitizeLabels_(raw) {
  var o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw || "{}"); } catch (x) { o = {}; } }
  var out = {};
  if (o && typeof o === "object" && !Array.isArray(o)) {
    Object.keys(o).slice(0, 300).forEach(function (k) {
      if (!/^[a-z_]{1,20}(\.[a-z_]{1,40}){1,2}$/.test(k)) return;
      var v = cleanLabel_(o[k]);
      if (v) out[k] = v;
    });
  }
  return JSON.stringify(out);
}
/* ───── תצוגות לידים משותפות (חייב להתאים ל-sanitizeLeadViews ב-src/lib/leadFilters.ts) ───── */
var LEAD_FILTER_SHAPE = { pipe: "multi", status: "multi", owner: "multi", source: "multi", inquiry: "date", preferred: "date", region: "multi", guests: "multi", followup: "multi", file: "bool", dup: "bool" };
function sanitizeLeadFilters_(raw) {
  var o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}, out = {};
  var iso = function (x) { return typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : undefined; };
  Object.keys(LEAD_FILTER_SHAPE).forEach(function (k) {
    var kind = LEAD_FILTER_SHAPE[k], v = o[k];
    if (kind === "multi" && Array.isArray(v)) {
      var vals = [];
      v.forEach(function (x) { if (typeof x === "string" && x.length <= 120 && vals.indexOf(x) < 0) vals.push(x); });
      vals = vals.slice(0, 50);
      if (vals.length) out[k] = vals;
    } else if (kind === "bool" && v === true) out[k] = true;
    else if (kind === "date" && v && typeof v === "object" && !Array.isArray(v)) {
      var from = iso(v.from), to = iso(v.to), r = {};
      if (from) r.from = from;
      if (to) r.to = to;
      if (from || to) out[k] = r;
    }
  });
  return out;
}
function sanitizeLeadViews_(raw) {
  var arr = raw;
  if (typeof raw === "string") { try { arr = JSON.parse(raw || "[]"); } catch (x) { arr = []; } }
  if (!Array.isArray(arr)) return "[]";
  var clean = function (v, n) { return String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n); };
  var keyList = function (v) {
    var out = [];
    if (Array.isArray(v)) v.forEach(function (k) { if (typeof k === "string" && /^[a-z_]{1,40}$/.test(k) && out.indexOf(k) < 0) out.push(k); });
    return out.slice(0, 60);
  };
  var seen = {}, out = [];
  arr.forEach(function (o) {
    if (!o || typeof o !== "object" || out.length >= 40) return;
    var id = String(o.id == null ? "" : o.id), name = clean(o.name, 60);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !name || seen[id]) return;
    seen[id] = 1;
    var v = { id: id, name: name, filters: sanitizeLeadFilters_(o.filters) };
    var s = o.sort;
    if (s && typeof s.key === "string" && /^[a-z_]{1,40}$/.test(s.key) && (s.dir === 1 || s.dir === -1)) v.sort = { key: s.key, dir: s.dir };
    if (o.columns && typeof o.columns === "object") v.columns = { order: keyList(o.columns.order), hidden: keyList(o.columns.hidden) };
    var by = clean(o.by, 60);
    if (by) v.by = by;
    out.push(v);
  });
  return JSON.stringify(out);
}
/* ───── תבניות לכל אירוע (חייב להתאים ל-src/lib/eventTemplates.ts) ───── */
var TPL_LIMITS_ = { label: 120, name: 60, checkItems: 60, bundles: 30, bundleItems: 60 };
function tplClean_(v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function tplJson_(raw) {
  if (typeof raw !== "string") return raw;
  if (!raw.trim()) return null;
  try { return JSON.parse(raw); } catch (x) { return null; }
}
function sanitizeCheckTemplate_(raw) {
  var x = tplJson_(raw), arr = x && typeof x === "object" && Array.isArray(x.items) ? x.items : [];
  var seen = {}, items = [];
  arr.forEach(function (o) {
    if (!o || typeof o !== "object" || items.length >= TPL_LIMITS_.checkItems) return;
    var id = String(o.id == null ? "" : o.id), builtin = CHECK_IDS.indexOf(id) >= 0;
    if ((!builtin && !/^t_[a-z0-9]{1,16}$/.test(id)) || seen[id]) return;
    var label = tplClean_(o.label, TPL_LIMITS_.label);
    if (!builtin && !label) return;
    seen[id] = 1;
    var it = { id: id };
    if (label) it.label = label;
    if (builtin && o.hidden === true) it.hidden = true;
    if (!builtin && o.section === "after") it.section = "after";
    items.push(it);
  });
  var trivial = items.every(function (i, k) { return CHECK_IDS.indexOf(i.id) >= 0 && !i.label && !i.hidden && CHECK_IDS[k] === i.id; });
  return items.length && !trivial ? JSON.stringify({ items: items }) : "";
}
function sanitizeBundles_(raw) {
  var arr = tplJson_(raw);
  if (!Array.isArray(arr)) return "";
  var out = [], seen = {}, hasDefault = {};
  arr.forEach(function (o) {
    if (!o || typeof o !== "object" || out.length >= TPL_LIMITS_.bundles) return;
    var id = String(o.id == null ? "" : o.id), name = tplClean_(o.name, TPL_LIMITS_.name), kind = o.kind;
    if (!/^b_[a-z0-9]{1,16}$/.test(id) || seen[id] || !name || ["check", "couple", "team"].indexOf(kind) < 0) return;
    var items = [], have = {};
    if (kind === "couple") items = cleanClientTplList_(o.items, TPL_LIMITS_.bundleItems, "cb", {}); // כמו פריט בתבנית משימות הזוג (dev1)
    else (Array.isArray(o.items) ? o.items : []).forEach(function (v) { var t = tplClean_(v, TPL_LIMITS_.label); if (t && !have[t] && items.length < TPL_LIMITS_.bundleItems) { have[t] = 1; items.push(t); } });
    if (!items.length) return;
    seen[id] = 1;
    var b = { id: id, name: name, kind: kind, items: items };
    if (o.default === true && !hasDefault[kind]) { b.default = true; hasDefault[kind] = 1; }
    out.push(b);
  });
  return out.length ? JSON.stringify(out) : "";
}
/** פריטים קבועים שהוסתרו בתבנית הצ'קליסט (לא נספרים במוכנות) */
function hiddenChecks_(tplRaw) {
  var t = tplJson_(sanitizeCheckTemplate_(tplRaw || "")), out = {};
  ((t && t.items) || []).forEach(function (i) { if (i.hidden) out[i.id] = 1; });
  return out;
}
/* ───── תבנית משימות לאירוע (חייב להתאים ל-sanitizeTaskTemplate ב-src/lib/taskTemplate.ts) ───── */
function sanitizeTaskTemplate_(raw) {
  var arr = raw;
  if (typeof raw === "string") { if (!raw.trim()) return ""; try { arr = JSON.parse(raw); } catch (x) { return ""; } }
  if (!Array.isArray(arr)) return "";
  var seen = {}, out = [];
  var clean = function (v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); };
  arr.forEach(function (o) {
    if (!o || typeof o !== "object" || out.length >= 200) return;
    var id = String(o.id == null ? "" : o.id), label = clean(o.label, 200);
    if (!/^[A-Za-z0-9_:-]{1,40}$/.test(id) || !label || seen[id]) return;
    seen[id] = 1;
    var close = o.anchor === "close", d = Math.round(Number(close ? o.days : o.days_before));
    var it = close
      ? { id: id, label: label, anchor: "close", days: isFinite(d) ? Math.max(0, Math.min(365, d)) : 0, who: "production" }
      : { id: id, label: label, days_before: isFinite(d) ? Math.max(-365, Math.min(730, d)) : 0, who: "production" };
    if (o.who === "couple") it.who = "couple";
    var owner = clean(o.owner, 60), note = clean(o.note, 300), check = String(o.check == null ? "" : o.check);
    if (owner) it.owner = owner;
    if (note) it.note = note;
    if (/^[a-z_]{1,30}$/.test(check)) it.check = check;
    out.push(it);
  });
  return JSON.stringify(out);
}
/** תבנית "משימות הזוג" לפי סוג אירוע (חייב להתאים ל-sanitizeClientTaskTemplate ב-src/lib/tasks.ts). "" = הרשימות שבקוד */
var CLIENT_TPL_KINDS = ["wedding", "mitzva", "generic"], CLIENT_TPL_LIMITS = { base: 60, suggest: 30, title: 120, daysMin: -365, daysMax: 730 };
function cleanClientTplList_(arr, max, prefix, seen) {
  var out = [];
  if (!Array.isArray(arr)) return out;
  var text = function (v, m) { return String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, m); };
  for (var i = 0; i < arr.length && out.length < max; i++) {
    var o = arr[i];
    if (!o || typeof o !== "object") continue;
    var title = text(o.title, CLIENT_TPL_LIMITS.title);
    if (!title) continue;
    var key = typeof o.key === "string" && /^[a-z0-9-]{1,40}$/.test(o.key) && !seen[o.key] ? o.key : "";
    for (var n = out.length + 1; !key; n++) if (!seen[prefix + n]) key = prefix + n;
    seen[key] = 1;
    var it = { key: key, title: title, owner: TASK_OWNERS.indexOf(o.owner) >= 0 ? o.owner : "none", category: TASK_CATS.indexOf(o.category) >= 0 ? o.category : "other", section: o.section === "after" ? "after" : "before" };
    var d = o.days == null || o.days === "" ? NaN : Math.round(Number(o.days));
    if (isFinite(d)) it.days = Math.max(CLIENT_TPL_LIMITS.daysMin, Math.min(CLIENT_TPL_LIMITS.daysMax, d));
    out.push(it);
  }
  return out;
}
function sanitizeClientTaskTemplate_(raw) {
  var o = raw;
  if (typeof raw === "string") { if (!raw.trim()) return ""; try { o = JSON.parse(raw); } catch (x) { return ""; } }
  if (!o || typeof o !== "object" || Array.isArray(o)) return "";
  var out = {}, any = false;
  CLIENT_TPL_KINDS.forEach(function (k) {
    var v = o[k];
    if (!v || typeof v !== "object" || Array.isArray(v)) return;
    var seen = {};
    out[k] = { base: cleanClientTplList_(v.base, CLIENT_TPL_LIMITS.base, k.charAt(0) + "t", seen), suggest: cleanClientTplList_(v.suggest, CLIENT_TPL_LIMITS.suggest, k.charAt(0) + "s", seen) };
    any = true;
  });
  return any ? JSON.stringify(out) : "";
}
function clientLabels_(raw) {
  var all = JSON.parse(sanitizeLabels_(raw)), out = {};
  Object.keys(all).forEach(function (k) { if (k.indexOf("client.") === 0) out[k] = all[k]; });
  return out;
}
/** פרטי התשלום של שורה לזוג: רק כשמסומן show_pay (חייב להתאים ל-payOf ב-src/lib/portal.ts) */
function payOf_(i, o) {
  if (i.show_pay !== true) return; // פרטיות קודם: רק true מפורש
  var deposit = Number(i.deposit) || 0;
  o.deposit = deposit;
  o.remaining = Math.max(0, (Number(i.price) || 0) - deposit);
  // רשימה סגורה (חייב להתאים ל-payOf ב-portal.ts): תאריך רק YYYY-MM-DD, שיטת תשלום רק מפתח מוכר
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(i.due || ""))) o.due = i.due;
  if (PAY_METHOD_KEYS_.indexOf(String(i.method || "")) >= 0) o.method = i.method;
}
var PAY_METHOD_KEYS_ = ["transfer", "cash", "check", "bit", "credit", "other"]; // חייב להתאים ל-PAY_METHODS ב-src/lib/types.ts

/**
 * פריטי צ'קליסט שמתמלאים מהנתונים (חייב להתאים ל-autoChecks ב-src/lib/events.ts):
 * חוזה נחתם · ספקים (יש ≥1 וכולם אישרו) · מקדמה (התשלום הראשון בתוכנית שולם) · תשלום אחרון (נשאר 0). סימון ידני (checklist) גובר
 */
function autoChecks_(lead, plan, vatRate) {
  var out = {};
  if (plan.contract_status === "signed") out.contract = true;
  var sup = (parse_(plan.suppliers, []) || []).filter(function (x) { return x && (String(x.name || "").trim() || x.role); });
  if (sup.length) out.suppliers = sup.every(function (x) { return !!x.confirmed; });
  if (lead) {
    var pays = parse_(lead.money_plan, []) || [];
    if (pays.length) out.deposit = !!pays[0].paid;
    var own = parse_(lead.money_items, []) || [];
    var fee = feeItem_(lead, vatRate);
    var total = (own.length ? own.reduce(function (s, i) { return s + (Number(i.price) || 0); }, 0) : Number(lead.price) || 0) + (fee ? fee.price : 0);
    var paid = pays.reduce(function (s, p) { return s + (p.paid ? Number(p.paid.amount) || 0 : 0); }, 0);
    if (total > 0) out.final_payment = Math.max(0, total - paid) === 0;
  }
  return out;
}
function checkDone_(checklist, auto, id) { return Object.prototype.hasOwnProperty.call(checklist, id) ? !!checklist[id] : !!auto[id]; }
/** מוכנות: פריטי "לפני האירוע" (פריט שהועבר ל"אחרי" ב-check_meta לא נספר). חייב להתאים ל-readiness ב-src/lib/events.ts */
function readiness_(lead, plan, vatRate, checkTpl) {
  var checklist = parse_(plan.checklist, {}) || {}, extra = parse_(plan.extra_checks, []) || [];
  var meta = parse_(plan.check_meta, {}) || {}, items = meta && typeof meta.items === "object" && meta.items ? meta.items : {};
  var auto = autoChecks_(lead, plan, vatRate);
  var hidden = hiddenChecks_(checkTpl); // תבנית הצ'קליסט: פריט קבוע שהוסתר לא נספר
  var ids = CHECK_IDS.filter(function (id) { return !hidden[id]; }).concat(extra.map(function (x) { return "x:" + x; })).filter(function (id) { return !(items[id] && items[id].section === "after"); });
  var done = ids.filter(function (id) { return checkDone_(checklist, auto, id); }).length;
  return { pct: ids.length ? Math.round(done / ids.length * 100) : 0, auto: auto, checklist: checklist };
}

/**
 * "📊 גאנט האירוע" ברבר (event_plans.gantt_rows, מיגרציה 048): ניקוי בכל שמירה. רשימה סגורה של שדות, אורך וכמות מוגבלים.
 * חייב להתאים ל-cleanRows ב-supabase/functions/_shared/ganttRows.ts (הבדיקות משוות)
 */
var GROW_STATUS = ["todo", "doing", "done", "na", "none"], GROW_MAX = 400;
function gTxt_(v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t]+/g, " ").trim().slice(0, max); }
function gLine_(v, max) { return gTxt_(v, max).replace(/\s+/g, " "); }
function gObj_(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
function gStatus_(v) { return GROW_STATUS.indexOf(v) >= 0 ? v : "todo"; }
function gSeen_(s) {
  if (!gObj_(s)) return undefined;
  var o = { title: gLine_(s.title, 200), status: gStatus_(s.status) };
  if (typeof s.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.due)) o.due = s.due;
  var dt = gLine_(s.dueText, 60); if (dt) o.dueText = dt;
  var note = gTxt_(s.note, 1000); if (note) o.note = note;
  var who = gLine_(s.who, 60); if (who) o.who = who;
  if (s.couple === true) o.couple = true;
  return o;
}
function gRow_(x) {
  if (!gObj_(x) || typeof x.id !== "string" || !/^[A-Za-z0-9_:.-]{1,64}$/.test(x.id)) return null;
  var r = { id: x.id, title: gLine_(x.title, 200), status: gStatus_(x.status) };
  if (x.kind === "section") r.kind = "section";
  if (typeof x.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.due)) r.due = x.due;
  else if (typeof x.offset === "number" && Math.floor(x.offset) === x.offset && Math.abs(x.offset) <= 1100) r.offset = x.offset;
  var dt = gLine_(x.dueText, 60); if (dt && !r.due) r.dueText = dt;
  var who = gLine_(x.who, 60); if (who) r.who = who;
  if (x.couple === true) r.couple = true;
  var note = gTxt_(x.note, 1000); if (note) r.note = note;
  var key = typeof x.key === "string" ? x.key.slice(0, 220) : ""; if (key) r.key = key;
  if (typeof x.si === "number" && Math.floor(x.si) === x.si && x.si >= 0 && x.si < 10000) r.si = x.si;
  var seen = gSeen_(x.seen); if (seen) r.seen = seen;
  if (typeof x.deleted_at === "string" && x.deleted_at && x.deleted_at.length <= 40) r.deleted_at = x.deleted_at;
  return r;
}
function cleanGanttRows_(raw) {
  var arr = raw;
  if (typeof raw === "string") { if (!raw.trim()) return null; arr = parse_(raw, null); }
  if (!Array.isArray(arr)) return null;
  var seen = {}, out = [];
  for (var i = 0; i < arr.length && out.length < GROW_MAX; i++) {
    var r = gRow_(arr[i]);
    if (!r || seen[r.id]) continue;
    seen[r.id] = 1;
    out.push(r);
  }
  return out;
}
function sanitizeGanttRows_(raw) { var r = cleanGanttRows_(raw); return r ? JSON.stringify(r) : ""; }
function gAddDays_(ymd, n) { return new Date(Date.parse(ymd + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10); }
function gDue_(r, eventDate) {
  if (r.due) return r.due;
  var ev = typeof eventDate === "string" ? eventDate.slice(0, 10) : "";
  return typeof r.offset === "number" && /^\d{4}-\d{2}-\d{2}$/.test(ev) ? gAddDays_(ev, -r.offset) : "";
}

/**
 * משימות הזוג ("✅ המשימות שלנו"): יש "📊 גאנט האירוע" ברבר (gantt_rows) = שורות "לזוג" (couple === true), בלי שנמחקו / כותרות /
 * "לא רלוונטי". אין עדיין = שורות "ע"י הזוג" מהעותק של השיטס. רק שם / סטטוס / תאריך יעד (או מועד כטקסט).
 * הערות, ע״י, שאר השורות, קישור לשיטס ושעת הסנכרון לא יוצאים לזוג. חייב להתאים ל-coupleRows ב-_shared/ganttRows.ts
 */
function clientGantt_(raw, rowsRaw, eventDate) {
  var out = [], i;
  var rows = typeof rowsRaw === "string" ? cleanGanttRows_(rowsRaw) : null;
  if (rows) {
    for (i = 0; i < rows.length && out.length < 300; i++) {
      var r = rows[i];
      if (r.deleted_at || r.kind === "section" || r.couple !== true || ["done", "doing", "todo", "none"].indexOf(r.status) < 0 || !r.title) continue;
      var o = { title: r.title, status: r.status }, d = gDue_(r, eventDate);
      if (d) o.due = d; else if (r.dueText) o.dueText = r.dueText;
      out.push(o);
    }
    return out;
  }
  var g = typeof raw === "string" ? parse_(raw, null) : null;
  var items = g && typeof g === "object" && Array.isArray(g.items) ? g.items : [];
  for (i = 0; i < items.length && out.length < 300; i++) {
    var it = items[i];
    if (!it || typeof it !== "object" || it.couple !== true || ["done", "doing", "todo", "none"].indexOf(String(it.status)) < 0) continue; // none = גאנט בלי סטטוס
    var title = String(it.title == null ? "" : it.title).replace(/\s+/g, " ").trim().slice(0, 200);
    if (!title) continue;
    var x = { title: title, status: String(it.status) };
    if (typeof it.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(it.due)) x.due = it.due;
    else if (typeof it.dueText === "string") { var dt = it.dueText.replace(/\s+/g, " ").trim().slice(0, 60); if (dt) x.dueText = dt; } // מועד כטקסט ("שבוע לפני")
    out.push(x);
  }
  return out;
}

function clientView_(lead, plan, payments, docs, settingsRows, members, catalog) {
  // הכל כבוי עד שהצוות מדליק במפורש: רק true שנשמר מוצג (חייב להתאים ל-sectionsOf ב-src/lib/portal.ts)
  var sections = { status: false, tasks: false, guests: false, timeline: false, payments: false, suppliers: false, details: false };
  var s = parse_(plan.portal_sections, {}) || {};
  Object.keys(sections).forEach(function (k) { sections[k] = s[k] === true; });
  var settings = settingsRows[0] || {};
  var owner = members.filter(function (m) { return m.id === lead.assigned_to; })[0];
  var view = {
    business: settings.business_name || "",
    event: sections.details ? { name: lead.name, type: lead.event_type, date: lead.event_date, venue: lead.venue, guests: lead.guests } : { name: lead.name, type: lead.event_type, date: lead.event_date }, // מקום / מוזמנים רק עם "פרטי האירוע" (חייב להתאים ל-portal.ts)
    sections: sections,
    // מי מלווה: המטפל בליד. אין מטפל = שם העסק (לא שם של עובד אחר)
    contact: { name: String(settings.business_name || ""), phone: settings.contact_phone || undefined }, // העסק (לא העובד המטפל). חייב להתאים ל-portal.ts
    labels: clientLabels_(settings.labels)
  };
  // אמון: מי המפיק (חייב להתאים ל-clientView ב-portal.ts)
  if (owner && owner.name && s.producer === true) { // המפיק/ה: רק כשהודלק (חייב להתאים ל-producerShown ב-portal.ts)
    view.producer = { name: String(owner.name) };
    if (clientTitle_(owner.title)) view.producer.title = clientTitle_(owner.title); // רק תפקיד שמיועד ללקוח ("בעלים" לא יוצא)
    if (owner.phone && s.producer_phone === true) view.producer.phone = String(owner.phone); // טלפון אישי רק כשסומן
  }
  // ג3 (14.12): צ'קליסט ההכנה ירד מדף הזוג: בלי steps / readiness (חייב להתאים ל-portal.ts)
  if (sections.tasks) {
    view.tasks = { gantt: clientGantt_(plan.gantt, plan.gantt_rows, lead.event_date) }; // "📊 גאנט האירוע" ברבר (או העותק מהשיטס), לקריאה (חייב להתאים ל-clientGantt ב-portal.ts)
    var open = view.tasks.gantt.filter(function (t) { return t.status !== "done"; });
    var nxt = open.filter(function (t) { return t.due; }).sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; })[0] || open[0];
    if (nxt) { view.next_step = { title: nxt.title }; if (nxt.due) view.next_step.start = nxt.due; }
  }
  if (sections.timeline) {
    view.timeline = parse_(plan.timeline, []).filter(function (t) { return t.show_client === true && t.title; })
      .sort(function (a, b) { return timeKey_(a.time) - timeKey_(b.time); })
      .map(function (t) { return { time: t.time, title: t.title }; });
  }
  if (sections.payments) {
    // מכרטיס הלקוח (חייב להתאים ל-src/lib/money.ts): סכומים + תוכנית, בלי "איך שולם" ובלי הערות
    var items = parse_(lead.money_items, []), mplan = parse_(lead.money_plan, []);
    if (!Array.isArray(items)) items = [];
    if (!Array.isArray(mplan)) mplan = [];
    var base = items.length ? null : Number(lead.price) || 0; // בלי שורות: מחיר הליד (ושכר ההפקה נוסף עליו)
    var fee = feeItem_(lead, settings.vat_rate);
    if (fee) items = items.concat([fee]);
    // הסה"כ והיתרה רק מהשורות הגלויות (חייב להתאים ל-clientView ב-src/lib/portal.ts)
    // כלל אחד (חייב להתאים ל-isVisibleItem / isHiddenItem ב-money.ts): גלויה = לא כבויה ויש שם או מחיר; מוסתרת = כבויה ויש מחיר
    var visible = items.filter(function (i) { return i.show_client === true && (String(i.service == null ? "" : i.service).trim() || (Number(i.price) || 0) !== 0); })
      .map(function (i) { var o = { service: String(i.service == null ? "" : i.service).trim() || i.supplier || "שירות", supplier: i.supplier || undefined, price: Number(i.price) || 0 }; payOf_(i, o); return o; });
    var total = (base === null ? 0 : base) + visible.reduce(function (a, i) { return a + i.price; }, 0);
    var paid = mplan.reduce(function (a, p) { return a + (p.paid ? Number(p.paid.amount) || 0 : 0); }, 0);
    // חייב להתאים ל-planRevealsHidden ב-src/lib/money.ts: תוכנית שחושפת שורה מוסתרת = רק שמות ותאריכים
    var planned = mplan.reduce(function (a, p) { return a + (Number(p.amount) || 0); }, 0);
    var reveals = mplan.length > 0 && items.some(function (i) { return i.show_client !== true && (Number(i.price) || 0) !== 0; }) && Math.abs(planned - total) > 0.5;
    if (s.payment_plan !== true) {
      view.payments = { total: total, vat_included: true, items: visible, plan: [] }; // בלי תוכנית / שולם / נותר עד שמדליקים
    } else if (reveals) {
      view.payments = { total: total, vat_included: true, items: visible, plan: mplan.map(function (p) { return { name: p.name, due: p.due || undefined, paid: !!p.paid }; }), pending: true }; // "שולם" כ-true/false בלבד, בלי סכום
    } else view.payments = {
      total: total, vat_included: true, paid: paid, balance: Math.max(0, total - paid),
      items: visible,
      plan: mplan.map(function (p) { return { name: p.name, amount: Number(p.amount) || 0, due: p.due || undefined, paid: !!p.paid }; })
    };
  }
  if (sections.suppliers) {
    view.suppliers = clientSuppliers_(plan, catalog || []);
    view.supplier_layout = supplierLayout_(plan.supplier_layout, settings.supplier_layout);
  }
  if (sections.details) {
    var tl = view.timeline || [], arrival;
    tl.forEach(function (t) { if (!arrival && /קבלת פנים|הגעת אורחים/.test(t.title)) arrival = t.time; });
    view.details = { venue: lead.venue, arrival: arrival, guests: lead.guests, day_contact: s.day_contact === true ? plan.contact_name || undefined : undefined, requests: plan.requests || undefined };
  }
  return JSON.parse(JSON.stringify(view)); // מסיר undefined, כמו JSON בצד השני
}

/* ───────────── קריאה וכתיבה לגיליון ───────────── */

function sheet_(t) {
  var sh = SpreadsheetApp.getActive().getSheetByName(TABLES[t][0]);
  if (!sh) throw err_("חסרה הלשונית \"" + TABLES[t][0] + "\" בגיליון. פנו למי שהקים את המערכת");
  return sh;
}
/** מספר העמודה (0..) לכל מפתח, לפי שורת הכותרות */
function headerIndex_(sh, t) {
  var head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  var idx = {};
  TABLES[t][1].forEach(function (c) {
    var i = head.indexOf(c[1]);
    if (i < 0) i = head.indexOf(c[0]);
    if (i >= 0) idx[c[0]] = i;
  });
  return { idx: idx, width: head.length };
}
function fromCell_(k, v) {
  if (v === "" || v === null || v === undefined) return undefined;
  if (v instanceof Date) return /date$/.test(k) && k !== "updated" ? Utilities.formatDate(v, "UTC", "yyyy-MM-dd") : v.toISOString();
  if (BOOLS[k]) return v === true || String(v).toUpperCase() === "TRUE" || v === "כן";
  if (NUMBERS[k]) { var n = Number(String(v).replace(/[,₪\s]/g, "")); return isNaN(n) ? undefined : n; }
  return String(v);
}
function toCell_(k, v) {
  if (v === undefined || v === null) return "";
  if (BOOLS[k]) return v ? "TRUE" : "FALSE";
  return String(v);
}
function readTable_(t) {
  var sh = sheet_(t), last = sh.getLastRow();
  if (last < 2) return [];
  var h = headerIndex_(sh, t), vals = sh.getRange(2, 1, last - 1, h.width).getValues(), out = [];
  vals.forEach(function (r) {
    var o = {};
    Object.keys(h.idx).forEach(function (k) { var v = fromCell_(k, r[h.idx[k]]); if (v !== undefined) o[k] = v; });
    if (o.id) out.push(o);
  });
  return out;
}
function rowNumber_(sh, h, id) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var col = (h.idx.id || 0) + 1;
  var ids = sh.getRange(2, col, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}
function findRow_(t, id) {
  var all = readTable_(t);
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}
function writeRow_(t, row) {
  var sh = sheet_(t), h = headerIndex_(sh, t), n = rowNumber_(sh, h, row.id);
  var cur = n > 0 ? sh.getRange(n, 1, 1, h.width).getValues()[0] : new Array(h.width).fill("");
  Object.keys(h.idx).forEach(function (k) { if (k in row) cur[h.idx[k]] = toCell_(k, row[k]); });
  if (n > 0) sh.getRange(n, 1, 1, h.width).setValues([cur]);
  else sh.appendRow(cur);
}
/** הוספת הרבה שורות בבת אחת (ייבוא מוזמנים): כתיבה אחת לגיליון במקום שורה-שורה */
function appendRows_(t, rows) {
  if (!rows.length) return;
  var sh = sheet_(t), h = headerIndex_(sh, t);
  var vals = rows.map(function (row) {
    var cur = new Array(h.width).fill("");
    Object.keys(h.idx).forEach(function (k) { if (k in row) cur[h.idx[k]] = toCell_(k, row[k]); });
    return cur;
  });
  sh.getRange(sh.getLastRow() + 1, 1, vals.length, h.width).setValues(vals);
}
function deleteRow_(t, id) {
  var sh = sheet_(t), n = rowNumber_(sh, headerIndex_(sh, t), id);
  if (n > 0) sh.deleteRow(n);
}

/* ───────────── עזר ───────────── */

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function err_(msg, code) { var e = new Error(msg); e.code = code; e.mine = true; return e; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
