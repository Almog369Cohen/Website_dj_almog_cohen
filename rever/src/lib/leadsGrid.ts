/**
 * טבלת הלידים ("כמו בשיטס", ל-1,100+ לידים): העדפות עמודות לכל עובד, מיון, סינון לפי תאריך, חיפוש מהיר וחלון גלילה.
 * פונקציות טהורות: הטבלה (src/components/LeadsGrid.tsx) והבדיקות (tests/leads-grid.test.ts) משתמשות באותו קוד.
 */
import type { Lead } from "./types";
import { parsePreferred, rangeMs } from "./preferredDate";
/** עמודה: מפתח בליד + סוג (מ-SHEET_FIELDS) */
export interface Col { key: string; kind: string }

export type Density = "comfortable" | "compact";
export interface GridSort { key: string; dir: 1 | -1 }
export interface DateFilter { key: string; from?: string; to?: string }
export interface GridPrefs {
  /** סדר העמודות (מפתחות). עמודת השם תמיד ראשונה וקבועה */
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
  density: Density;
  sort: GridSort | null;
  date: DateFilter | null;
}

export const NAME_KEY = "name";
export const ROW_H: Record<Density, number> = { comfortable: 48, compact: 36 };
export const MIN_W = 70, MAX_W = 600;
const KIND_W: Record<string, number> = { followup: 150, status: 190, member: 150, long: 240, phone: 130, email: 200, url: 100, date: 120, multi: 200, choice: 160, text: 140 };
/** רוחב לפי עמודה (ברירת המחדל נכנסת ב-1366×768 בלי גלילה הצידה), אחרת לפי סוג */
const KEY_W: Record<string, number> = { [NAME_KEY]: 220, phone: 150, handling_status: 160, next_followup: 132, assigned_to: 118, preferred_date: 118, source: 108, inquiry_at: 120 };
export const defaultWidth = (f: Col) => KEY_W[f.key] ?? KIND_W[f.kind] ?? 140;
/**
 * רוחב מינימלי: העמודות גמישות (minmax(מינימום, משקל fr)) ומתכווצות עד כאן. ברירת המחדל (7 עמודות) = 760px,
 * כלומר נכנסת בלי גלילה הצידה מ-780px תוכן (מחשב נייד 1093×560) ומעלה. עמודה שהמשתמש שינה את רוחבה = קבועה
 */
const KEY_MIN: Record<string, number> = { [NAME_KEY]: 140, phone: 150, handling_status: 120, next_followup: 100, assigned_to: 80, preferred_date: 90, source: 80, inquiry_at: 108 };
export const minWidth = (f: Col) => KEY_MIN[f.key] ?? Math.min(110, Math.round((KIND_W[f.kind] ?? 140) * 0.7));

/** ברירת מחדל: העמודות ב-visible מוצגות בסדר הזה, והשאר מוסתרות (אפשר להציג מ"⚙️ עמודות"). בלי visible: הכל */
export const defaultPrefs = (fields: { key: string }[], visible?: string[]): GridPrefs => {
  const keys = fields.map((f) => f.key);
  const vis = visible ? visible.filter((k) => keys.includes(k)) : keys;
  return { order: [...vis, ...keys.filter((k) => !vis.includes(k))], hidden: keys.filter((k) => !vis.includes(k)), widths: {}, density: "comfortable", sort: null, date: null };
};

/** העדפות שמורות (localStorage) → ערכים תקינים בלבד. עמודה חדשה במערכת נכנסת בסוף; עמודה שנעלמה יוצאת */
export function sanitizePrefs(raw: unknown, fields: { key: string }[], visible?: string[]): GridPrefs {
  const keys = fields.map((f) => f.key);
  const d = defaultPrefs(fields, visible);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return d;
  const o = raw as Record<string, unknown>;
  const order = Array.isArray(o.order) ? [...new Set(o.order.filter((k): k is string => typeof k === "string" && keys.includes(k)))] : [...d.order];
  for (const k of keys) if (!order.includes(k)) order.push(k);
  const hidden = Array.isArray(o.hidden) ? [...new Set(o.hidden.filter((k): k is string => typeof k === "string" && keys.includes(k) && k !== NAME_KEY))] : [...d.hidden];
  const widths: Record<string, number> = {};
  if (o.widths && typeof o.widths === "object")
    for (const [k, v] of Object.entries(o.widths as Record<string, unknown>)) if (keys.includes(k) && Number.isFinite(Number(v))) widths[k] = clampW(Number(v));
  const s = o.sort as Partial<GridSort> | null | undefined;
  const sort = s && typeof s.key === "string" && keys.includes(s.key) && (s.dir === 1 || s.dir === -1) ? { key: s.key, dir: s.dir } : null;
  const df = o.date as Partial<DateFilter> | null | undefined;
  const iso = (x: unknown) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : undefined);
  const date = df && typeof df.key === "string" && keys.includes(df.key) && (iso(df.from) || iso(df.to)) ? { key: df.key, from: iso(df.from), to: iso(df.to) } : null;
  return { ...d, order, hidden, widths, density: o.density === "compact" ? "compact" : "comfortable", sort, date };
}
export const clampW = (w: number) => Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));

/** העמודות שמוצגות, בסדר: השם ראשון (קבוע), אחר כך לפי הסדר השמור, בלי המוסתרות */
export function visibleColumns<F extends { key: string }>(prefs: GridPrefs, fields: F[]): F[] {
  const by = new Map(fields.map((f) => [f.key, f]));
  const rest = prefs.order.filter((k) => k !== NAME_KEY && !prefs.hidden.includes(k) && by.has(k)).map((k) => by.get(k)!);
  return by.has(NAME_KEY) ? [by.get(NAME_KEY)!, ...rest] : rest;
}

/** גרירת עמודה: from עובר למקום של to (השם לא זז) */
export function moveColumn(order: string[], from: string, to: string): string[] {
  if (from === to || from === NAME_KEY || to === NAME_KEY) return order;
  const next = order.filter((k) => k !== from);
  const i = next.indexOf(to);
  if (i < 0) return order;
  const forward = order.indexOf(from) < order.indexOf(to);
  next.splice(forward ? i + 1 : i, 0, from);
  return next;
}

/* תאריכים חופשיים: _shared/leadWatch.ts (משותף לשרת) */
export { looseDate } from "../../supabase/functions/_shared/leadWatch";
import { looseDate } from "../../supabase/functions/_shared/leadWatch";
/**
 * מתי נכנס הליד, בשעון ישראל "מקודד" ב-UTC (כמו looseDate: קוראים עם getUTC*). קודם מהגיליון ("2026-12-14 10:32"),
 * ולליד שנוצר במערכת: created_at (UTC אמיתי) מומר לשעון ישראל. time=false = יש רק תאריך. NaN = לא ידוע
 */
/** לידים שנוצרו מייבוא (תיק אירוע / גיליון אירועים סגורים): created_at = שעת הייבוא, לא שעת הפנייה (ליאל וארד 15.12: "הלידים קפצו") */
export const IMPORT_SOURCES = new Set(["תיק אירוע", "גיליון אירועים סגורים"]);
export function inquiryMs(l: Pick<Lead, "inquiry_at" | "created_at"> & { source?: string }): { ms: number; time: boolean } {
  const raw = String(l.inquiry_at ?? "").trim();
  const m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return { ms: Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0), time: !!m[4] };
  const loose = looseDate(raw);
  if (Number.isFinite(loose)) return { ms: loose, time: false };
  if (l.source && IMPORT_SOURCES.has(l.source)) return { ms: NaN, time: false }; // לא ידוע: במיון יורד לסוף
  const c = Date.parse(String(l.created_at ?? ""));
  if (!Number.isFinite(c)) return { ms: NaN, time: false };
  return { ms: israelWall(c), time: true };
}
const IL = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** רגע אמיתי (UTC) → שעון ישראל מקודד ב-UTC */
function israelWall(ms: number): number {
  const p = Object.fromEntries(IL.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}
const two = (n: number) => String(n).padStart(2, "0");
/** "14.12.26 10:32" (עמודת "תאריך פניה") */
export function inquiryText(l: Pick<Lead, "inquiry_at" | "created_at"> & { source?: string }): string {
  const { ms, time } = inquiryMs(l);
  if (!Number.isFinite(ms)) return String(l.inquiry_at ?? "");
  const d = new Date(ms);
  return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${String(d.getUTCFullYear()).slice(2)}` + (time ? ` ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : "");
}
/**
 * מתחת לשם: מתי נכנס. "היום 10:32" / "אתמול 18:05" / "12.12 09:14 · לפני 2 ימים" (שנה אחרת: "12.12.25").
 * full = לחלון "עוד" (title): "נכנס: 12.12.2026 בשעה 09:14"
 */
export function inquiryLabel(l: Pick<Lead, "inquiry_at" | "created_at"> & { source?: string }, now = Date.now()): { short: string; full: string; days: number } | null {
  const { ms, time } = inquiryMs(l);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const today = israelWall(now);
  const dayOf = (x: number) => Math.floor(x / 864e5);
  const days = Math.max(0, dayOf(today) - dayOf(ms));
  const hm = time ? `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : "";
  const sameYear = new Date(today).getUTCFullYear() === d.getUTCFullYear();
  const date = `${d.getUTCDate()}.${d.getUTCMonth() + 1}` + (sameYear ? "" : `.${String(d.getUTCFullYear()).slice(2)}`);
  const short = days === 0 ? `היום${hm ? " " + hm : ""}` : days === 1 ? `אתמול${hm ? " " + hm : ""}` : `${date}${hm ? " " + hm : ""} · לפני ${days} ימים`;
  const full = `נכנס: ${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}${hm ? " בשעה " + hm : ""}`;
  return { short, full, days };
}

const DATE_KEYS = new Set(["inquiry_at", "preferred_date", "event_date", "created_at", "next_followup"]);
export const isDateColumn = (f: Col) => f.kind === "date" || DATE_KEYS.has(f.key);

/** ערך למיון: תאריך = מספר, השאר = טקסט (מטפל = שם העובד) */
export function sortValue(l: Lead, f: Col, nameOf: (id?: string) => string | undefined): string | number {
  const v = (l as unknown as Record<string, unknown>)[f.key];
  if (f.kind === "member") return (nameOf(v as string) ?? "").toString();
  // תאריך מועדף חופשי: לפי תחילת הטווח המשוער ("קיץ 27" = 1.6.27)
  if (f.key === "preferred_date") return rangeMs(parsePreferred(v, l.inquiry_at || l.created_at))[0];
  if (isDateColumn(f)) {
    if (f.key === "inquiry_at") return inquiryMs(l).ms; // כולל שעה: לידים מאותו יום לפי סדר הכניסה
    const t = looseDate(v);
    return Number.isNaN(t) ? NaN : t;
  }
  return String(v ?? "").trim();
}

const collator = new Intl.Collator("he", { numeric: true, sensitivity: "base" });
/** מיון יציב. ריקים תמיד בסוף (בשני הכיוונים) */
export function sortRows<T extends Lead>(rows: T[], sort: GridSort | null, fields: Col[], nameOf: (id?: string) => string | undefined): T[] {
  if (!sort) return rows;
  const f = fields.find((x) => x.key === sort.key);
  if (!f) return rows;
  const vals = new Map(rows.map((r) => [r, sortValue(r, f, nameOf)]));
  const empty = (v: string | number) => v === "" || (typeof v === "number" && Number.isNaN(v));
  return rows
    .map((r, i) => ({ r, i, v: vals.get(r)! }))
    .sort((a, b) => {
      const ea = empty(a.v), eb = empty(b.v);
      if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1;
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : collator.compare(String(a.v), String(b.v));
      return c * sort.dir || a.i - b.i;
    })
    .map((x) => x.r);
}

/** סינון לפי טווח תאריכים בעמודה (כולל הקצוות). ליד בלי תאריך קריא יוצא */
export function inDateRange(l: Lead, df: DateFilter | null): boolean {
  if (!df) return true;
  const t = looseDate((l as unknown as Record<string, unknown>)[df.key]);
  if (Number.isNaN(t)) return false;
  if (df.from && t < looseDate(df.from)) return false;
  if (df.to && t > looseDate(df.to)) return false;
  return true;
}

/* ───── חיפוש מהיר: טקסט אחד לכל ליד, מחושב פעם אחת לכל גרסה של הרשימה ───── */
/** חיפוש: אותיות קטנות, בלי ניקוד, גרש / גרשיים בכל הצורות (' ׳ " ״) זהים, מקפים ורווחים = רווח */
export const norm = (s: string) => s.toLowerCase().replace(/[׳`’]/g, "'").replace(/[״“”]/g, '"').replace(/[֑-ׇ]/g, "").replace(/[-\s]+/g, " ");
const SEARCH_KEYS = ["name", "phone", "email", "event_type", "venue", "call_notes", "notes", "preferred_date", "regions", "liked_locations", "handling_status"] as const;
export function searchIndex(leads: Lead[]): Map<string, string> {
  return new Map(leads.map((l) => {
    const r = l as unknown as Record<string, unknown>;
    const d = String(l.phone ?? "").replace(/\D/g, "");
    const phone = d.startsWith("972") && d.length >= 11 ? "0" + d.slice(3) : d;
    return [l.id, norm(SEARCH_KEYS.map((k) => String(r[k] ?? "")).join(" ") + " " + phone)];
  }));
}
/** כל המילים צריכות להופיע (בכל סדר). טלפון: גם בלי מקפים */
export function matches(index: Map<string, string>, id: string, q: string): boolean {
  // טלפון שלם בכל כתיב ("+972-52-123-4567", "052 123 4567"): כמספר אחד
  if (/^[\d\s+()-]+$/.test(q.trim())) {
    let d = q.replace(/\D/g, "");
    if (d.startsWith("972") && d.length >= 11) d = "0" + d.slice(3);
    if (d.length >= 7) return (index.get(id) ?? "").includes(d);
  }
  const words = norm(q).trim().split(" ").filter(Boolean);
  if (!words.length) return true;
  const hay = index.get(id) ?? "";
  return words.every((w) => {
    if (hay.includes(w)) return true;
    let d = w.replace(/\D/g, "");
    if (d.startsWith("972") && d.length >= 11) d = "0" + d.slice(3);
    return d.length > 0 && hay.includes(d);
  });
}

/** חלון גלילה: אילו שורות לצייר (עם עודף למעלה ולמטה) */
export function windowRange(scrollTop: number, viewport: number, rowH: number, total: number, overscan = 10) {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const end = Math.min(total, Math.ceil((scrollTop + viewport) / rowH) + overscan);
  return { start, end, top: start * rowH, bottom: Math.max(0, (total - end) * rowH) };
}
