import { L } from "./labels";
export type LeadStatus = "new" | "talk" | "meeting" | "quote" | "won" | "lost";

// label: הטקסט להצגה, לפי מפתח (status.<id>) שגל וליאל יכולים לערוך. הלוגיקה תמיד לפי id
const status = (id: LeadStatus, hint: string, color: string) => ({ id, hint, color, get label() { return L(`status.${id}`); } });
export const STATUSES: { id: LeadStatus; readonly label: string; hint: string; color: string }[] = [
  status("new", "עוד לא דיברנו", "var(--blue)"),
  status("talk", "מחכים לתשובה", "var(--orange)"),
  status("meeting", "פגישה ביומן", "var(--violet)"),
  status("quote", "נשלחה, ממתינה", "var(--gold)"),
  status("won", "לקוח סגור", "var(--green)"),
  status("lost", "ירד מהפרק", "var(--dim)"),
];

export const statusLabel = (s: LeadStatus) => STATUSES.find((x) => x.id === s)?.label ?? s;

export const EVENT_TYPES = ["חתונה", "בר מצווה", "בת מצווה", "חינה", "אירוע חברה", "כנס", "יום הולדת", "אחר"];
export const LOST_REASONS = ["מחיר", "תאריך תפוס", "בחרו מישהו אחר", "לא ענו", "לא חזרו", "אחר"];
export const SOURCES = ["שאלון", "פייסבוק", "אינסטגרם", "וואטסאפ", "אתר", "המלצה", "אחר"];

export interface Lead {
  /** בארכיון: מוסתר מכל הרשימות, ואפשר לשחזר (במקום מחיקה) */
  archived_at?: string;
  updated_by?: string;
  row_rev?: number;
  id: string;
  name: string;
  phone: string;
  email?: string;
  event_type: string;
  event_date?: string; // YYYY-MM-DD
  guests?: number;
  guests_commit?: number; // התחייבות לכמות אנשים (מול האולם). מחיר לראש לפיה, ואם ריק לפי guests
  venue?: string;
  source: string;
  status: LeadStatus;
  price?: number; // מחיר סגור / מחיר בהצעה
  next_followup?: string; // ISO datetime
  followup_note?: string;
  pending_message?: string; // הודעה מתוזמנת שממתינה לשליחה
  last_contact?: string; // ISO
  notes?: string;
  assigned_to?: string; // העובד שמטפל בליד
  lost_reason?: string; // למה לא סגרנו
  contacts?: string; // JSON: Contact[] (חתן, כלה, הורים…). הטלפון הראשי נשאר ב-phone
  dup_suspect?: string; // JSON: [{id, reason}] לידים שאולי אותה חתונה (מהייבוא). נקבע בשרת בלבד
  dup_ok?: string; // JSON: [id] שסומנו "חתונות שונות" (לא מסמנים שוב)
  money_items?: string; // JSON: MoneyItem[] — הסכומים שרבר מציגים ללקוח (שירות, ספק, מחיר)
  money_plan?: string; // JSON: MoneyPay[] — תוכנית תשלומים + רישום מה שולם (לא סליקה)
  created_at: string;
  // ---- כמו בגיליון של רבר (src/lib/leadSheet.ts) ----
  inquiry_at?: string; // תאריך פניה
  handling_status?: string; // מצב טיפול
  call_notes?: string; // הערות שיחה
  /** הערות פנימיות מ"ייבוא אירועים סגורים" (עמודות מהגיליון שלא זוהו). לא יוצא לזוג לעולם. מיגרציה 041 */
  sheet_notes?: string;
  event_file_url?: string; // לינק לתיק אירוע
  preferred_date?: string; // תאריך מועדף (טקסט חופשי)
  guests_text?: string; // כמות מוזמנים (טווח)
  regions?: string; // JSON: string[] איזורים מועדפים לאולם
  location_types?: string; // JSON: string[] סוג לוקיישן מועדף
  guest_list_status?: string; // עשו רשימת מוזמנים?
  liked_locations?: string; // לוקיישנים ספציפיים שראיתי ואהבתי
  attractions?: string; // אטרקציות שאני רוצה
  venue_closed?: string; // סגרתם אולם
  venue_min?: string; // מינימום אולם
  fb_status?: string; // פייסבוק: סטאטוס
  questionnaire_status?: string; // פייסבוק: שאלון
  khalif_notes?: string; // פייסבוק: הערות כליף
  // ---- שכר הפקה (מצב מנהל בלבד: בלי האסימון השרת לא שולח את השדות) ----
  rever_pct?: number; // אחוז רבר (ברירת מחדל 10)
  fee_type?: "fixed" | "pct" | "pct_plus"; // סכום קבוע / % מהעסקה / % בנוסף לעסקה
  fee_value?: number;
  fee_vat?: "incl" | "excl"; // כולל מע"מ / לפני מע"מ
  /** שכר הפקה צפוי (ליד): אותן שלוש אפשרויות. בלי = % מהעסקה לפי rever_pct (ברירת מחדל 10) */
  exp_fee_type?: "fixed" | "pct" | "pct_plus";
  exp_fee_value?: number;
  exp_fee_vat?: "incl" | "excl";
  /** שורת "שכר הפקה" (רק "% בנוסף לעסקה") מוצגת לזוג בסכומים */
  fee_show_client?: boolean;
}
export interface Contact { id: string; name: string; role?: string; phone?: string }
/**
 * שורת כסף בכרטיס הלקוח. price = מה שהלקוח משלם (ומה שהוא רואה).
 * cost / cost_paid = כמה רבר משלמים לספק ומתי שולם: פנימי, מנהלים בלבד, לא נשלח ללקוח אף פעם.
 */
export interface MoneyItem {
  id: string;
  service: string;
  supplier?: string;
  supplier_id?: string;
  price: number;
  show_client?: boolean;
  /** פרטי תשלום של השורה (עם "מחירים"): מקדמה ששולמה, מועד לתשלום, שיטה. נותר = מחיר פחות מקדמה */
  deposit?: number;
  due?: string;
  method?: PayMethod;
  /** להציג לזוג גם את פרטי התשלום (מקדמה, נותר, מועד, שיטה) */
  show_pay?: boolean;
  /** מצב מנהל בלבד: עלות לרבר ומה שולם לספק */
  cost?: number;
  cost_paid?: MoneyPaid;
  /** הערה פנימית לשורה (למשל "פרטים" מתיק האירוע). לא נשלחת לזוג */
  note?: string;
  /** הכנה (P2, עוד לא בשימוש): מע"מ לשורה. חסר = כולל מע"מ, כמו היום. ראו src/lib/moneyV2.ts */
  vat?: "incl" | "excl" | "none";
}
export type PayMethod = "transfer" | "cash" | "check" | "bit" | "credit" | "other";
export const PAY_METHODS: Record<PayMethod, string> = { transfer: "העברה", cash: "מזומן", check: "צ׳ק", bit: "ביט", credit: "אשראי", other: "אחר" };
export interface MoneyPaid { date: string; amount: number; method: PayMethod; note?: string }
export interface MoneyPay { id: string; name: string; to?: string; amount: number; due?: string; paid?: MoneyPaid }

export type ActivityKind = "created" | "message" | "call" | "status" | "note" | "meeting" | "payment";
export interface Activity {
  id: string;
  lead_id: string;
  kind: ActivityKind;
  text: string;
  at: string;
  by?: string; // מזהה העובד שביצע
}

export type CalendarKind = "event" | "meeting" | "followup";
export interface CalendarItem {
  id: string;
  /** "✓ הושלם" (רק במערכת, גם לפריט מגוגל). נקבע בשרת דרך cal_done */
  done_at?: string;
  /** תוכן מיומן גוגל (קריאה בלבד, רק הסנכרון קובע): תיאור כטקסט נקי, מי יצר, מארגן, קישור לגוגל, אירוע חוזר */
  description?: string;
  creator_email?: string;
  organizer_email?: string;
  html_link?: string;
  recurring_event_id?: string;
  kind: CalendarKind;
  title: string;
  start: string; // ISO datetime
  ends_at?: string; // ISO datetime. בלי סוף = שעה אחת
  location?: string;
  lead_id?: string;
  cat?: string; // קטגוריית צבע (settings.calendar_cats). בלי = לפי הסוג
  gcal_id?: string; // מזהה האירוע בגוגל (נקבע בשרת, rever-gcal)
  source?: "system" | "google"; // מאיפה הגיע: נוצר במערכת / נמשך מיומן גוגל
  all_day?: boolean; // אירוע של יום שלם (מגוגל)
  updated_at?: string; // נערך לאחרונה (נקבע בשרת)
}

export interface Template {
  id: string;
  name: string;
  description: string;
  body: string;
  sort: number;
}

export type PaymentKind = "deposit" | "payment" | "refund";
export const PAYMENT_KINDS: Record<PaymentKind, string> = { deposit: "מקדמה", payment: "תשלום", refund: "החזר" };
export const PAYMENT_METHODS = ["העברה בנקאית", "ביט", "פייבוקס", "אשראי", "מזומן", "צ׳ק"];

export interface Payment {
  id: string;
  lead_id: string;
  kind: PaymentKind;
  amount: number;
  date: string; // YYYY-MM-DD
  method: string;
  note?: string;
}

export const EXPENSE_CATEGORIES = ["ספקים", "ציוד", "שיווק ופרסום", "עובדים", "רכב והובלה", "משרד", "אחר"];
export interface Expense {
  id: string;
  date: string;
  amount: number;
  category: string;
  supplier: string;
  note?: string;
  lead_id?: string;
}

export type DocType = "quote" | "invoice" | "receipt";
export const DOC_TYPES: Record<DocType, string> = { quote: "הצעת מחיר", invoice: "חשבונית מס", receipt: "קבלה" };
export type DocStatus = "draft" | "sent" | "paid" | "cancelled";
export const DOC_STATUS: Record<DocStatus, string> = { draft: "טיוטה", sent: "נשלח", paid: "שולם", cancelled: "בוטל" };
export interface Doc {
  id: string;
  lead_id: string;
  type: DocType;
  number: string;
  amount: number;
  date: string;
  status: DocStatus;
  show_client?: boolean; // להציג בקישור ללקוח
}

export interface Settings {
  id: string;
  business_name: string;
  owner_name: string;
  whatsapp_mode: "link" | "webhook";
  make_webhook_url?: string;
  vat_rate: number;
  sheet_url?: string; // גיליון לידים בגוגל שיטס
  sheet_map?: string; // JSON: איזה עמודה = איזה שדה
  sheet_auto?: boolean; // למשוך לידים חדשים אוטומטית בכל כניסה
  sheet_last_pull?: string;
  contact_phone?: string; // טלפון לפניות לקוחות (בקישור ללקוח)
  calendar_cats?: string; // JSON: CalendarCat[] (src/lib/agenda.ts). קטגוריות צבע ביומן
  labels?: string; // JSON: טקסטים ערוכים (src/lib/labels.ts). רק מנהל עורך
  /** לא עמודה: השרת מוסיף בטעינה. הסנכרון עם Google בקריאה בלבד (ברירת מחדל). ⓖ נעולים, ומה שנוצר כאן נשאר רק במערכת */
  gcal_read_only?: boolean;
  /** לא עמודה: השרת מוסיף בטעינה. כתיבה ליומן Google: "off" (ברירת מחדל) | "dry" (מצב ניסיון, מנהלים בלבד) | "live". rever-gcal/write.ts */
  gcal_write?: "off" | "dry" | "live";
  client_task_template?: string; // JSON: { wedding, mitzva, generic } של משימות הזוג (ריק = הרשימות ב-src/lib/tasks.ts)
  task_template?: string; // JSON: TaskTemplateItem[] (ריק = ברירת המחדל ב-src/lib/taskTemplate.ts)
  /** "📋 תבניות לכל אירוע" (src/lib/eventTemplates.ts, מיגרציה 040). ריק = בדיוק כמו היום */
  check_template?: string;
  task_bundles?: string;
  lead_statuses?: string; // JSON: string[] "מצב טיפול" (ריק = ברירת המחדל ב-src/lib/leadSheet.ts)
  /** תצוגת ספקים לזוג – ברירת מחדל (src/lib/supplierView.ts). מנהלים בלבד */
  supplier_layout?: string;
  /** תצוגות לידים משותפות לצוות (JSON: LeadView[], src/lib/leadFilters.ts). רק מנהל שומר */
  lead_views?: string;
  /** "משימות שוטפות": ברירת המחדל של הצוות (מנהל). ריק = "היום שלי" בטלפון, "רשימה לפי זמן" במחשב */
  task_view?: TaskView;
}

export type Role = "admin" | "team";
export type Perm = "prices" | "finance" | "admin_mode" | "vault" | "delete" | "templates" | "portal" | "rules" | "settings";
/** הרשאות שהמנהלים מדליקים לכל עובד. "settings" (הגדרות + צוות) וכסף ("prices"/"finance") = מנהלים בלבד */
/** הרשאות שמנהל מדליק לכל עובד (לעובד חדש הכל כבוי). מאזן והוצאות העסק: מנהלים בלבד, בלי מתג */
export const PERMS: { id: Exclude<Perm, "settings" | "finance">; label: string; hint: string }[] = [
  { id: "prices", label: "רואה מחירים", hint: "המחיר ללקוח, מקדמה, נותר, מועד ושיטת תשלום (בלי עלויות ובלי שכר הפקה)" },
  { id: "admin_mode", label: "מצב מנהל", hint: "פותח בכרטיס (אחרי הקלדת הקוד שוב) את העלות לרבר, מה שולם לספק, הרווח ושכר ההפקה" },
  { id: "vault", label: "כספת", hint: "מסך הכספת: מאזן, הוצאות העסק ותובנות (אחרי הקלדת הקוד שוב)" },
  { id: "delete", label: "מחיקה", hint: "מחיקת לידים ופריטים" },
  { id: "templates", label: "עריכת תבניות", hint: "שינוי תבניות ההודעה" },
  { id: "rules", label: "חוקים אוטומטיים", hint: "יצירה והפעלה של חוקים שמעדכנים לידים לבד (למשל: פולואפ ישן → לא רלוונטי). כל ריצה אפשר לבטל" },
  { id: "portal", label: "קישור ללקוח", hint: "הפעלה ושליחה של הקוד ללקוח, ומה מוצג לו. שימו לב: מי שרואה את הקוד יכול להיכנס כמו הלקוח ולראות את סכומי התשלום שלו" },
];

/** עובד. כולם נכנסים עם חשבון הגוגל של העסק, ואז כל אחד מקיש קוד אישי. */
export interface Member {
  id: string;
  name: string;
  title?: string; // תפקיד: מזכירה, תפעול…
  phone?: string; // מוצג ללקוח כשהעובד מטפל באירוע שלו
  /** "מייל גוגל" (לא חובה): מאפשר להציג "נוצר ע״י <שם>" בפריטים מיומן גוגל */
  google_email?: string;
  role: Role; // admin = קוד מנהל
  can_prices: boolean;
  can_finance: boolean;
  can_delete: boolean;
  can_templates: boolean;
  can_portal?: boolean;
  can_admin_mode?: boolean; // מצב מנהל
  can_vault?: boolean; // כספת
  can_rules?: boolean; // 🤖 חוקים אוטומטיים
  active: boolean;
  has_pin?: boolean; // מגיע מהשרת: האם הוגדר קוד
  handle?: string; // מגיע מהשרת: הידית ללינק האישי (?u=), במקום המזהה
  pin?: string; // מצב דמו בלבד
  created_at?: string;
  /** "משימות שוטפות": התצוגה שהעובד בחר לעצמו (ריק = ברירת המחדל של הצוות) */
  task_view?: TaskView;
}

/** בדיקת הרשאה. משותף לשרת ולמסך. */
export function memberCan(m: Member | undefined, perm: Perm): boolean {
  if (!m || !m.active) return false;
  if (m.role === "admin") return true;
  // חייב להתאים ל-can_ ב-Code.gs. מחירים ("finance" הישן = אותו דבר): המחיר ללקוח, מקדמה, נותר, מועד ושיטה.
  // מצב מנהל: עלות, שולם לספק, רווח ושכר הפקה (רק עם אסימון מצב מנהל פתוח). כספת: מאזן, הוצאות ותובנות
  if (perm === "prices" || perm === "finance") return !!(m.can_prices || m.can_finance || m.can_admin_mode);
  if (perm === "admin_mode") return !!(m.can_admin_mode || m.can_finance);
  if (perm === "vault") return !!m.can_vault;
  if (perm === "delete") return m.can_delete;
  if (perm === "templates") return m.can_templates;
  if (perm === "portal") return !!m.can_portal;
  if (perm === "rules") return !!m.can_rules;
  return false;
}

/** כרטיס אירוע (לליד שנסגר). id = מזהה הליד. רשימות נשמרות כ-JSON כדי שיעבדו גם בגוגל שיטס */
export interface EventPlan {
  id: string;
  /** העותק של הגאנט מהשיטס (JSON, _shared/gantt.ts): רק השרת כותב (מה נקרא, מתי, שגיאה) */
  gantt?: string;
  /** "📊 גאנט האירוע" ברבר (מיגרציה 048, JSON, _shared/ganttRows.ts): נערך כאן; השיטס רק מוסיף ומשלים */
  gantt_rows?: string;
  /** מתי הגאנט נקרא מהשיטס */
  gantt_at?: string;
  /** קבצים נוספים מהדרייב (JSON: DriveFile[], _shared/driveFiles.ts): גיליון נפרד לגאנט / הוצאות / מוזמנים / ספקים / אולמות. הצוות עורך; לא יוצא לזוג */
  drive_files?: string;
  /** תצוגת ספקים לזוג לאירוע הזה (cards / list / timeline / domains). ריק = ברירת המחדל בהגדרות. רק מנהל משנה */
  supplier_layout?: string;
  updated_by?: string; // מי שמר אחרון (להודעה "X עדכן את זה עכשיו")
  row_rev?: number;
  timeline?: string; // JSON: TimelineItem[]
  suppliers?: string; // JSON: Supplier[]
  checklist?: string; // JSON: Record<string, boolean>
  extra_checks?: string; // JSON: string[] (פריטים שהוסיפו)
  check_meta?: string; // JSON: CheckMetaAll (src/lib/events.ts): שם, תאריך יעד, הערה, לפני/אחרי, סדר. הלקוח לא רואה
  contact_name?: string;
  contact_phone?: string;
  requests?: string; // בקשות מיוחדות
  notes?: string;
  after?: string; // JSON: { review_asked, review_got, footage_got, skip }
  // ---- קישור ללקוח ----
  portal_token?: string;
  portal_enabled?: boolean;
  portal_sections?: string; // JSON: Record<PortalSection, boolean>
  portal_seen_at?: string;
  client_steps?: string; // JSON: מזהי צ'קליסט שהלקוח רואה
  payment_plan?: string; // JSON: PlanPayment[]
  contract_status?: "none" | "sent" | "signed";
  internal_notes?: string; // הלקוח לא רואה
  // ---- כניסת הזוג (קישור אישי + קוד) ----
  portal_code?: string; // 6 ספרות. רק מי שיש לו הרשאת "קישור ללקוח" רואה
  portal_code_ver?: number; // עולה בכל "קוד חדש" ומנתק כניסות ישנות
  portal_fails?: number; // שרת בלבד
  portal_locked_until?: string; // שרת בלבד
  // ---- המשימות של הזוג ----
  client_tasks?: string; // JSON: ClientTask[] (src/lib/tasks.ts)
  client_tasks_rev?: number; // גרסה: מונע דריסה בין הזוג לצוות
  partner_a?: string;
  partner_b?: string;
  dismissed_suggestions?: string; // JSON: string[]
  suggested_suppliers?: string; // JSON: string[] מזהי ספקים מהקטלוג שמוצעים לזוג
  updated_at?: string;
}
/** note: הערות פנימיות לשורה (ליאל 16.12). רק בלו״ז הצוות; לא בלו״ז הספקים ולא אצל הזוג */
export interface TimelineItem { id: string; time: string; title: string; who?: string; note?: string; show_client?: boolean }
/**
 * ספק באירוע. supplier_id = הספק בקטלוג (להיסטוריה אמינה, לא לפי שם).
 * cost / contract_url / contract_note: מנהלים בלבד (השרת מסיר ושומר אותם), והזוג לא מקבל אותם אף פעם.
 */
export interface Supplier {
  id: string; role: string; name: string; phone?: string; cost?: number; confirmed?: boolean; category?: string; show_client?: boolean; supplier_id?: string; contract_url?: string; contract_note?: string;
  /** תג מחיר ללקוח (ידני לאירוע, טקסט: "₪8,000"). ריק = לא מוצג בדף הזוג */
  client_price?: string;
  /** "מה השירות כולל" לאירוע הזה (בלי = מהקטלוג) */
  includes?: string;
  /** פירוט (מה בדיוק סוכם לאירוע הזה) ולינק (עמוד / אתר / אינסטגרם, https). מתיק האירוע או ידני */
  details?: string;
  link?: string;
  /** ביום האירוע: שעת הגעה ("16:30") ומיקום / הערה. מוצג לזוג בתצוגת "ציר זמן" (כשהספק מוצג לזוג) */
  arrival_time?: string;
  arrival_note?: string;
}
export interface PlanPayment { id: string; name: string; amount: number; due?: string }
export type PortalSection = "status" | "tasks" | "guests" | "timeline" | "payments" | "suppliers" | "details";
export const PORTAL_SECTIONS: { id: PortalSection; label: string; hint?: string }[] = [
  // "status" (סטטוס הכנה) ירד מדף הזוג (ג3, 14.12): המפתח נשאר ב-PortalSection כדי שערך שמור לא יישבר, אבל לא מוצג ולא נשלח
  { id: "tasks", label: "✅ המשימות שלנו", hint: "רק שורות \"לזוג\" / \"ע״י הזוג\" מ\"📊 גאנט האירוע\" (שם, סטטוס ותאריך)" },
  { id: "guests", label: "👥 המוזמנים שלנו", hint: "הזוג עורך, מייבא ומייצא" },
  { id: "timeline", label: "🕒 לו״ז הערב", hint: "בלי \"מי אחראי\"" },
  { id: "payments", label: "💳 התשלומים", hint: "שורות \"ללקוח\", תוכנית התשלומים, כמה שולם וכמה נותר. בלי עלויות ורווח" },
  { id: "suppliers", label: "🤝 ספקים", hint: "שם, מה כולל, שעת הגעה, ותג מחיר רק אם הוזן" },
  { id: "details", label: "📍 פרטי האירוע ומה שסיכמנו" },
];
/**
 * סוגי ספקים. הסדר כאן = הסדר בדף הזוג ובכרטיס האירוע (חייב להתאים ל-SUP_CATS ב-Code.gs).
 * בקטלוג הספקים הצ'יפים לפי CATALOG_TYPE_ORDER (src/lib/suppliersCatalog.ts).
 * video / flowers / makeup / transport נוספו בקטלוג "pro max" (12.26); design היה "עיצוב ופרחים".
 */
export const SUPPLIER_CATEGORIES = [
  { id: "venue", label: "אולם / מקום", icon: "🏛️" },
  { id: "catering", label: "קייטרינג", icon: "🍽️" },
  { id: "design", label: "הפקה / עיצוב", icon: "🎨" },
  { id: "flowers", label: "פרחים", icon: "💐" },
  { id: "photo", label: "צילום", icon: "📸" },
  { id: "video", label: "וידאו", icon: "🎥" },
  { id: "dj", label: "DJ", icon: "🎧" },
  { id: "light", label: "תאורה והגברה", icon: "💡" },
  { id: "attraction", label: "אטרקציות", icon: "🎉" },
  { id: "makeup", label: "איפור ושיער", icon: "💄" },
  { id: "transport", label: "הסעות", icon: "🚌" },
  { id: "other", label: "אחר", icon: "🤝" },
];

/**
 * ספק בקטלוג של רבר. phone ו-notes פנימיים (לצוות בלבד).
 * מה שהזוג רואה כשמציעים לו ספק (שם, קטגוריה, אינסטגרם) נקבע בדף הלקוח, לא כאן.
 */
export interface CatalogSupplier {
  id: string; category: string; name: string; instagram?: string; phone?: string; notes?: string; active: boolean;
  /** מה השירות כולל (מוצג לזוג; אפשר לדרוס לכל אירוע) */
  includes?: string;
  /** חוזה כללי (קישור ל-Drive/PDF), הערה ותוקף. מנהלים בלבד */
  contract_url?: string; contract_note?: string; contract_until?: string;
  /** עמוד לרשתות / אתר (https). מתמלא לבד בספק אירוע שנבחר מהקטלוג (מיגרציה 039) */
  social_url?: string;
  /** איש קשר אצל הספק (פנימי) */
  contact_name?: string;
  /** אזור עבודה (טקסט חופשי, למשל "מרכז", "צפון") */
  region?: string;
  /** מחיר / טווח מחיר (₪). רק מי שרואה מחירים: השרת לא שולח ולא משנה לאחרים (CATALOG_PRIVATE ב-Code.gs וב-access.ts) */
  price_min?: number; price_max?: number;
  /** מחירון REVER: כמה הספק עולה לרבר (₪, פנימי, רק עם הרשאת מחירים). רווח = מחיר ללקוח פחות זה */
  rever_price?: number;
  /** אולמות (סעיף 56): מיקום, סוג לוקיישן, כמויות אנשים, ופרטים נוספים (JSON: VenueInfo) */
  location?: string; location_type?: string; capacity?: string; venue_info?: string;
  /** אולם, פנימי (רק עם הרשאת מחירים): מחיר לראש, עמלה, מפיק בקליק (כמו שכתוב בגיליון) */
  price_per_head?: number; commission?: string; click_producer?: string;
  /** מתי נוסף (קובע השרת) */
  created_at?: string;
  /** "איחוד ספקים": הספק הזה אוחד לתוך ספק אחר (קובע השרת בלבד, supplier_merge). מוסתר מהקטלוג, אפשר לבטל */
  merged_into?: string;
  /** מה עבר באיחוד (לביטול). שרת בלבד, לא נשלח למסכים */
  merge_moved?: string;
}

/** משימת צוות (לא המשימות של הזוג). כולם רואים ויוצרים. created_by נקבע בשרת */
export type TeamTaskStatus = "open" | "done";
/** template_id / due_manual / who: משימה שנוצרה מתבנית האירוע (src/lib/taskTemplate.ts). נקבעים רק בשרת */
export interface TeamTask { id: string; title: string; assignee?: string; due?: string; status: TeamTaskStatus; lead_id?: string; notes?: string; created_by?: string; created_at?: string; template_id?: string; due_manual?: boolean; who?: "couple" | "production"; /** שלב בקנבן כשפתוחה (ריק = לעשות). "הושלם" = status done */ stage?: TaskStage; /** מתי סומנה "בוצע" (השרת קובע) */ done_at?: string; /** נוצרה מפריט-משימה ביומן Google (הפריט לא מוצג שוב ברשימות) */ cal_item_id?: string; /** בארכיון (מיגרציה 047): מוסתרת מכל הרשימות, אפשר לשחזר */ archived_at?: string; /** סדר ידני (מיגרציה 047) */ sort_order?: number; /** שעה ליעד "HH:MM" (מיגרציה 049). ריק = כל היום */ due_time?: string }
/** לוח "משימות שוטפות" (src/lib/taskBoard.ts). חייב להתאים ל-TASK_STAGES / TASK_VIEWS ב-Code.gs ולמיגרציה 025 */
export type TaskStage = "todo" | "doing" | "waiting";
export type TaskView = "list" | "kanban" | "event" | "person" | "day";

/**
 * מסמך של אירוע (lead_id) או של ספק (supplier_id): קובץ שהועלה (path ב-Storage, דרך rever-api) או קישור (url).
 * כל הצוות רואה; הזוג לא מקבל קבצים בכלל. uploaded_by / created_at נקבעים בשרת.
 */
/** 16.12 (אלמוג): "חוזה" = חוזה מול רבר בלבד (בחלק החוזה). כל השאר נכנס ל"📎 מסמכים" של האירוע. transfer = אסמכתא להעברה, service = מסמך שירות */
export type FileKind = "contract" | "transfer" | "service" | "quote" | "receipt" | "other";
export const FILE_KINDS: Record<FileKind, string> = { contract: "חוזה מול רבר", transfer: "אסמכתא להעברה", service: "שירות", quote: "הצעה", receipt: "קבלה", other: "אחר" };
/** חוזה / הצעת מחיר / קבלה / אסמכתא / שירות (סכומים): רק עם הרשאת מחירים (או מנהל). חייב להתאים ל-SENSITIVE_FILE ב-Code.gs */
export const SENSITIVE_FILE_KINDS: FileKind[] = ["contract", "transfer", "service", "quote", "receipt"];
/**
 * links (16.12, אלמוג: "לכמה מקומות בבת אחת"): לאן המסמך שייך באירוע, מופרד בפסיקים.
 * "m:<id>" = שורה בטבלת הכספים (MoneyItem.id), "p:<id>" = תשלום בתוכנית התשלומים / מה שולם (MoneyPay.id). רק למסמך של אירוע, לא לחוזה מול רבר
 */
/** kind_text: כשהסוג "אחר", מה המסמך בטקסט חופשי (אלמוג 18.12) */
export interface FileDoc { id: string; lead_id?: string; supplier_id?: string; links?: string; kind: FileKind; kind_text?: string; name: string; path?: string; url?: string; size?: number; uploaded_by?: string; created_at?: string }

/** מוזמן לאירוע. הזוג מוסיף ועורך מהדף שלו; הצוות בלשונית "מוזמנים". added_by = "couple" או שם העובד */
export type GuestSide = "groom" | "bride" | "both";
export type GuestRsvp = "pending" | "yes" | "no" | "maybe";
export interface Guest { id: string; lead_id: string; name: string; phone?: string; side?: GuestSide; group_name?: string; count: number; rsvp: GuestRsvp; table_no?: string; /** הגיעו בפועל */ arrived?: number; /** ילדים */ kids?: number; notes?: string; added_by?: string; created_at?: string; /** גרסה: כל שמירה שולחת גרסה+1, והשרת דוחה אם מישהו שמר בינתיים */ rev?: number }

export interface DB {
  leads: Lead[];
  activities: Activity[];
  calendar_items: CalendarItem[];
  suppliers: CatalogSupplier[];
  tasks: TeamTask[];
  files: FileDoc[];
  guests: Guest[];
  templates: Template[];
  payments: Payment[];
  expenses: Expense[];
  docs: Doc[];
  settings: Settings[];
  members: Member[];
  event_plans: EventPlan[];
}

export type Table = keyof DB;
export const TABLES: Table[] = ["leads", "activities", "calendar_items", "templates", "payments", "expenses", "docs", "settings", "members", "event_plans", "suppliers", "tasks", "files", "guests"];
