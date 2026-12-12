/**
 * "📋 תבניות לכל אירוע" (בקשה של אלמוג, 12.12): ברירות מחדל ומקבצים שחוזרים על עצמם.
 *
 * settings.check_template (צ'קליסט): {"items":[{id, label?, hidden?, section?}]}
 *   - פריט קבוע (CHECKS): id = המזהה הקבוע; label = שם אחר, hidden = לא מוצג ולא נספר במוכנות. סדר המערך = סדר ברירת המחדל.
 *   - פריט נוסף: id = "t_…" עם label ו-section (before / after). אירוע חדש מקבל אותו כ-extra_checks ("t_…").
 *   - ריק = בדיוק כמו היום.
 * settings.client_task_template (משימות הזוג): הפורמט והקוד של dev1 (src/lib/tasks.ts, ClientTaskTemplateEditor). לא כאן.
 * settings.task_bundles (מקבצים): [{id, name, kind: "check"|"couple"|"team", default?, items}]. check / team: טקסט;
 *   couple: פריט כמו בתבנית של dev1 ({key, title, owner, category, section, days?}), מוחל עם applyCoupleBundle של dev1.
 *   "ברירת מחדל" (אחד לכל סוג) מוחל על אירוע חדש. בכרטיס: "➕ הוספת מקבץ" מוסיף רק מה שחסר. אירוע קיים לא משתנה לבד.
 *
 * חייב להתאים ל-sanitizeCheckTemplate_ / sanitizeBundles_ / readiness_ ב-apps-script/Code.gs.
 * נבדק ב-tests/event-templates.test.ts
 */
import { cleanCoupleItems, type ClientTaskTplItem } from "./tasks";

export const BUILTIN_CHECK_IDS = ["contract", "deposit", "meeting", "suppliers", "timeline", "venue", "invoice", "final_payment"] as const;
export const TPL_LIMITS = { label: 120, name: 60, checkItems: 60, bundles: 30, bundleItems: 60 };
export type BundleKind = "check" | "couple" | "team";
export const BUNDLE_KINDS: BundleKind[] = ["check", "couple", "team"];

export interface CheckTplItem { id: string; label?: string; hidden?: boolean; section?: "after" }
export interface CheckTemplate { items: CheckTplItem[] }
export interface Bundle { id: string; name: string; kind: BundleKind; default?: boolean; items: string[] | ClientTaskTplItem[] }
/** שמות הפריטים במקבץ (טקסט, או כותרת של פריט זוג) */
export const bundleTitles = (b: Bundle): string[] => (b.items as (string | ClientTaskTplItem)[]).map((x) => (typeof x === "string" ? x : x.title));

const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const parseJson = (raw: unknown): unknown => {
  if (typeof raw !== "string") return raw;
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};
/** טקסט להשוואה ("מה כבר קיים"): בלי רווחים כפולים, בלי הבדל אותיות */
export const normText = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/* ───────── צ'קליסט ───────── */
export function sanitizeCheckTemplate(raw: unknown): string {
  const x = parseJson(raw) as { items?: unknown } | null;
  const arr = x && typeof x === "object" && Array.isArray(x.items) ? x.items : [];
  const seen = new Set<string>();
  const items: CheckTplItem[] = [];
  for (const o of arr as Record<string, unknown>[]) {
    if (!o || typeof o !== "object" || items.length >= TPL_LIMITS.checkItems) continue;
    const id = String(o.id ?? "");
    const builtin = (BUILTIN_CHECK_IDS as readonly string[]).includes(id);
    if ((!builtin && !/^t_[a-z0-9]{1,16}$/.test(id)) || seen.has(id)) continue;
    const label = clean(o.label, TPL_LIMITS.label);
    if (!builtin && !label) continue;
    seen.add(id);
    const it: CheckTplItem = { id };
    if (label) it.label = label;
    if (builtin && o.hidden === true) it.hidden = true;
    if (!builtin && o.section === "after") it.section = "after";
    items.push(it);
  }
  // רק סדר קבועים בלי שינוי = ריק (בדיוק כמו היום)
  const trivial = items.every((i, k) => (BUILTIN_CHECK_IDS as readonly string[]).includes(i.id) && !i.label && !i.hidden && BUILTIN_CHECK_IDS[k] === i.id);
  return items.length && !trivial ? JSON.stringify({ items }) : "";
}
export function parseCheckTemplate(s?: string | null): CheckTemplate {
  const j = sanitizeCheckTemplate(s ?? "");
  return j ? (JSON.parse(j) as CheckTemplate) : { items: [] };
}
/** הפריטים הנוספים בתבנית (לאירוע חדש / "להחיל את התבנית") */
export const templateExtraChecks = (t: CheckTemplate) => t.items.filter((i) => i.id.startsWith("t_")).map((i) => ({ key: i.id, label: i.label!, section: (i.section ?? "before") as "before" | "after" }));

/* ───────── מקבצים ───────── */
export function sanitizeBundles(raw: unknown): string {
  const arr = parseJson(raw);
  if (!Array.isArray(arr)) return "";
  const out: Bundle[] = [];
  const seen = new Set<string>(), hasDefault = new Set<BundleKind>();
  for (const o of arr as Record<string, unknown>[]) {
    if (!o || typeof o !== "object" || out.length >= TPL_LIMITS.bundles) continue;
    const id = String(o.id ?? ""), name = clean(o.name, TPL_LIMITS.name), kind = o.kind as BundleKind;
    if (!/^b_[a-z0-9]{1,16}$/.test(id) || seen.has(id) || !name || !BUNDLE_KINDS.includes(kind)) continue;
    // זוג: פריטים כמו בתבנית של dev1 (אותו ניקוי). צ'קליסט / צוות: טקסט
    const items = kind === "couple" ? cleanCoupleItems(o.items, TPL_LIMITS.bundleItems) : [...new Set((Array.isArray(o.items) ? o.items : []).map((v) => clean(v, TPL_LIMITS.label)).filter(Boolean))].slice(0, TPL_LIMITS.bundleItems);
    if (!items.length) continue;
    seen.add(id);
    const b: Bundle = { id, name, kind, items };
    if (o.default === true && !hasDefault.has(kind)) (b.default = true), hasDefault.add(kind); // ברירת מחדל אחת לכל סוג
    out.push(b);
  }
  return out.length ? JSON.stringify(out) : "";
}
export const parseBundles = (s?: string | null): Bundle[] => {
  const j = sanitizeBundles(s ?? "");
  return j ? (JSON.parse(j) as Bundle[]) : [];
};
export const newTplId = (p: "t" | "b") => p + "_" + Math.random().toString(36).slice(2, 12);

/* ───────── להחיל: רק מה שחסר ───────── */
/** פריטים נוספים לצ'קליסט שעוד לא קיימים (לפי מזהה התבנית או לפי אותו שם) */
export function missingChecks(existing: { id: string; label: string }[], extra: string[], entries: { key?: string; label: string; section?: "before" | "after" }[]) {
  const have = new Set(existing.map((i) => normText(i.label)));
  const ids = new Set(extra);
  const out: { key?: string; label: string; section: "before" | "after" }[] = [];
  for (const e of entries) {
    const n = normText(e.label);
    if (!n || have.has(n) || (e.key && ids.has(e.key))) continue;
    have.add(n);
    out.push({ key: e.key, label: e.label, section: e.section ?? "before" });
  }
  return out;
}
/** משימות צוות לאירוע: רק כותרות שאין עדיין לאירוע הזה */
export function missingTeamTasks(existing: { title: string; lead_id?: string }[], leadId: string, items: string[]) {
  const have = new Set(existing.filter((t) => t.lead_id === leadId).map((t) => normText(t.title)));
  const out: string[] = [];
  for (const it of items) {
    const n = normText(it);
    if (!n || have.has(n)) continue;
    have.add(n);
    out.push(it);
  }
  return out;
}
export const defaultBundle = (bundles: Bundle[], kind: BundleKind) => bundles.find((b) => b.kind === kind && b.default);
