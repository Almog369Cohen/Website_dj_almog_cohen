/**
 * תבנית משימות לכל אירוע (settings.task_template). השרת (מיגרציה 023, טריגר על leads) יוצר מהן משימות
 * כשליד נהיה "אירוע נסגר": id = tpl:<ליד>:<פריט>.
 *   anchor "event" (ברירת מחדל): due = תאריך האירוע − days_before (שלילי = אחרי). זז עם תאריך החתונה.
 *   anchor "close": due = יום הסגירה + days ("מיידי / ראשוני"). לא זז.
 *   who: "couple" = הזוג עושה וההפקה עוקבת (בכרטיס, לא ביומן) / "production" = ההפקה (גם ביומן, קטגוריית "משימות").
 *   check: מזהה בצ'קליסט ההכנה (CHECKS ב-events.ts): "בוצע" מסונכרן בשני הכיוונים. גם id 'chk:<id>' נחשב כזה.
 * ברירת המחדל = הגאנט הקבוע של רבר ("פורמט קבוע - גנט אירוע"). חייב להתאים ל-rever_default_task_template() ב-023
 * ול-sanitizeTaskTemplate_ ב-Code.gs.
 */
export type TemplateAnchor = "event" | "close";
export type TemplateWho = "couple" | "production";
export interface TaskTemplateItem { id: string; label: string; anchor?: "close"; days_before?: number; days?: number; who: TemplateWho; owner?: string; note?: string; check?: string }

export const DEFAULT_TASK_TEMPLATE: TaskTemplateItem[] = [
  {"id": "g01", "label": "חתימת חוזה מול חברת ההפקה + מקדמה", "anchor": "close", "days": 0, "who": "couple", "note": "מיידי", "check": "contract"},
  {"id": "g02", "label": "פגישות לוקיישן", "anchor": "close", "days": 7, "who": "couple", "note": "ראשוני"},
  {"id": "g03", "label": "תשלום מקדמה לחברת ההפקה וללוקיישן", "anchor": "close", "days": 7, "who": "couple", "note": "ראשוני", "check": "deposit"},
  {"id": "g04", "label": "סגירת לוקיישן", "anchor": "close", "days": 14, "who": "couple", "note": "ראשוני"},
  {"id": "g05", "label": "הכנת אקסל מוזמנים", "days_before": 150, "who": "couple"},
  {"id": "g06", "label": "פגישת תכנון ובניית אירוע - הצגת הספקים הרלוונטים", "days_before": 150, "who": "production"},
  {"id": "g07", "label": "בחירת ספקים מרכזיים (די ג'יי וצילום)", "days_before": 120, "who": "couple"},
  {"id": "g08", "label": "שליחת SAVE THE DATE", "days_before": 90, "who": "couple"},
  {"id": "g09", "label": "הכנת גרפיקה להזמנות", "days_before": 90, "who": "couple"},
  {"id": "g10", "label": "סגירת שאר הספקים המשניים", "days_before": 90, "who": "couple"},
  {"id": "g11", "label": "סגירת לינה לזוג ליום לפני + אחרי", "days_before": 90, "who": "couple"},
  {"id": "g12", "label": "סגירת מקומות התארגנות", "days_before": 90, "who": "couple"},
  {"id": "g13", "label": "שליחת הזמנות לאורחים", "days_before": 60, "who": "couple"},
  {"id": "g14", "label": "סגירת רב", "days_before": 60, "who": "couple"},
  {"id": "g15", "label": "סגירת בר האלכוהול", "days_before": 60, "who": "couple"},
  {"id": "g16", "label": "פגישה ראשונית עם מעצבת", "days_before": 60, "who": "couple"},
  {"id": "g17", "label": "פתיחת תיק ברבנות", "days_before": 60, "who": "couple"},
  {"id": "g18", "label": "יום טעימות", "days_before": 30, "who": "couple"},
  {"id": "g19", "label": "סגירת העיצוב הסופי", "days_before": 30, "who": "couple"},
  {"id": "g20", "label": "פגישת תפריט מוסיקלי עם הדי ג'יי", "days_before": 30, "who": "couple"},
  {"id": "g21", "label": "סגירת הסעות במידת הצורך", "days_before": 30, "who": "couple"},
  {"id": "g22", "label": "התחלת שיחות ואסמסים לאישור הגעה", "days_before": 30, "who": "couple"},
  {"id": "g23", "label": "קניה של אביזרי רחבה לאירוע", "days_before": 7, "who": "couple"},
  {"id": "g24", "label": "פגישת ליין אפ לאירוע - הפקה", "days_before": 7, "who": "production"},
  {"id": "g25", "label": "קניית מוצרי טואלטיקה", "days_before": 7, "who": "couple"},
  {"id": "g26", "label": "ליין אפ ספקים", "days_before": 7, "who": "production", "note": "שיחות מול הספקים"},
  {"id": "g27", "label": "ליין אפ הקמה ופירוק", "days_before": 7, "who": "production"},
  {"id": "g28", "label": "תחילת ההושבה של הזוג עפ\"י הסקיצה", "days_before": 2, "who": "couple"},
  {"id": "g29", "label": "הכנת תיק אישי ליום האירוע - צ'ק ליסט", "days_before": 2, "who": "couple", "note": "צרכים אישיים + צרכי חופה"},
];

export const MAX_TEMPLATE_ITEMS = 200;
export const TEMPLATE_BY = "🔁 תבנית";
const ID_RE = /^[A-Za-z0-9_:-]{1,40}$/;
const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** פריטים תקינים בלבד: מזהה ייחודי, שם, ימים שלמים (לפני החתונה: -365..730; אחרי הסגירה: 0..365) */
export function sanitizeTaskTemplate(raw: unknown): string {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return "";
    try {
      arr = JSON.parse(raw);
    } catch {
      return "";
    }
  }
  if (!Array.isArray(arr)) return "";
  const seen = new Set<string>();
  const out: TaskTemplateItem[] = [];
  for (const x of arr) {
    if (!x || typeof x !== "object" || out.length >= MAX_TEMPLATE_ITEMS) continue;
    const o = x as Record<string, unknown>;
    const id = String(o.id ?? "");
    const label = clean(o.label, 200);
    if (!ID_RE.test(id) || !label || seen.has(id)) continue;
    seen.add(id);
    const close = o.anchor === "close";
    const d = Math.round(Number(close ? o.days : o.days_before));
    const ordered: TaskTemplateItem = close
      ? { id, label, anchor: "close", days: Number.isFinite(d) ? Math.max(0, Math.min(365, d)) : 0, who: "production" }
      : { id, label, days_before: Number.isFinite(d) ? Math.max(-365, Math.min(730, d)) : 0, who: "production" };
    if (o.who === "couple") ordered.who = "couple";
    const owner = clean(o.owner, 60);
    const note = clean(o.note, 300);
    const check = String(o.check ?? "");
    if (owner) ordered.owner = owner;
    if (note) ordered.note = note;
    if (/^[a-z_]{1,30}$/.test(check)) ordered.check = check;
    out.push(ordered);
  }
  return JSON.stringify(out);
}

export function parseTaskTemplate(s?: string | null): TaskTemplateItem[] {
  if (s == null || s === "") return DEFAULT_TASK_TEMPLATE;
  const v = sanitizeTaskTemplate(s);
  return v ? (JSON.parse(v) as TaskTemplateItem[]) : DEFAULT_TASK_TEMPLATE;
}

export const newTemplateId = () => "t" + Math.random().toString(36).slice(2, 10);
/** "30 ימים לפני" / "3 ימים אחרי" / "ביום האירוע" / "מיד בסגירה" / "7 ימים אחרי הסגירה" */
export const daysLabel = (n: number) => (n === 0 ? "ביום האירוע" : n > 0 ? `${n} ימים לפני` : `${-n} ימים אחרי`);
export const whenLabel = (t: TaskTemplateItem) =>
  t.anchor === "close" ? (t.days ? `${t.days} ימים אחרי הסגירה` : "מיד בסגירה") : daysLabel(t.days_before ?? 0);
export const WHO_LABEL: Record<TemplateWho, string> = { couple: "זוג", production: "הפקה" };
/** מפתח בצ'קליסט ההכנה של פריט (או undefined). חייב להתאים ל-rever_check_key ב-023 */
export const checkKey = (t: Pick<TaskTemplateItem, "id" | "check">) => (t.id.startsWith("chk:") ? t.id.slice(4) : t.check || undefined);
