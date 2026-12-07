/**
 * תבנית משימות לכל אירוע (settings.task_template). השרת (מיגרציה 023, טריגר על leads) יוצר מהן משימות
 * כשליד נהיה "אירוע נסגר": id = tpl:<ליד>:<פריט>, due = תאריך האירוע − days_before (שלילי = אחרי).
 * פריטים 'chk:<id>' הם פריטי הצ'קליסט של ההכנה (CHECKS): סימון בוצע עובר בין המשימה לצ'קליסט בשני הכיוונים.
 * חייב להתאים ל-rever_default_task_template() ב-023 ול-sanitizeTaskTemplate_ ב-Code.gs.
 */
export interface TaskTemplateItem { id: string; label: string; days_before: number; owner?: string; note?: string }

export const DEFAULT_TASK_TEMPLATE: TaskTemplateItem[] = [
  { id: "chk:contract", label: "חוזה נחתם", days_before: 180 },
  { id: "chk:deposit", label: "מקדמה התקבלה", days_before: 175 },
  { id: "chk:suppliers", label: "ספקים סגורים ואישרו", days_before: 90 },
  { id: "chk:meeting", label: "פגישת תיאום עם הלקוח", days_before: 30 },
  { id: "chk:venue", label: "תיאום עם האולם / המקום", days_before: 14 },
  { id: "chk:timeline", label: 'לו"ז סופי, אושר מול הלקוח ונשלח לספקים', days_before: 7 },
  { id: "chk:final_payment", label: "תשלום אחרון התקבל", days_before: 3 },
  { id: "chk:invoice", label: "חשבונית הופקה", days_before: -3 },
];

export const MAX_TEMPLATE_ITEMS = 200;
export const TEMPLATE_BY = "🔁 תבנית";
const ID_RE = /^[A-Za-z0-9_:-]{1,40}$/;
const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** פריטים תקינים בלבד: מזהה ייחודי, שם, ימים שלמים בין -365 ל-730 */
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
    const d = Math.round(Number(o.days_before));
    const it: TaskTemplateItem = { id, label, days_before: Number.isFinite(d) ? Math.max(-365, Math.min(730, d)) : 0 };
    const owner = clean(o.owner, 60);
    const note = clean(o.note, 300);
    if (owner) it.owner = owner;
    if (note) it.note = note;
    out.push(it);
  }
  return JSON.stringify(out);
}

export function parseTaskTemplate(s?: string | null): TaskTemplateItem[] {
  if (s == null || s === "") return DEFAULT_TASK_TEMPLATE;
  const v = sanitizeTaskTemplate(s);
  return v ? (JSON.parse(v) as TaskTemplateItem[]) : DEFAULT_TASK_TEMPLATE;
}

export const newTemplateId = () => "t" + Math.random().toString(36).slice(2, 10);
/** "30 ימים לפני" / "3 ימים אחרי" / "ביום האירוע" */
export const daysLabel = (n: number) => (n === 0 ? "ביום האירוע" : n > 0 ? `${n} ימים לפני` : `${-n} ימים אחרי`);
