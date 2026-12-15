/**
 * "📊 גאנט האירוע" ברבר (אלמוג, 15.12): הגאנט של האירוע נשמר ונערך ברבר, כמו הגיליון בשיטס. לא משימות צוות.
 * event_plans.gantt_rows (מיגרציה 048): רשימת שורות JSON, כל שורה עם id. נשמרת בשמירה הרגילה של כרטיס האירוע
 * (פעולות לפי שורה, rever_patch: שני עובדים שעורכים שורות שונות לא דורסים זה את זה), עם עדכון חי והיסטוריה.
 *
 * השיטס (לשונית "גאנט" בתיק האירוע / קובץ גנט מהדרייב) הוא מקור משני, קריאה בלבד (rever-gcal/ganttSync.ts → mergeSheet):
 * - שורה חדשה בשיטס = שורה חדשה ברבר (אחרי השורה שלפניה בשיטס).
 * - seen = מה שהשיטס אמר בפעם הקודמת, לכל שדה. שדה ברבר ששווה ל-seen = אף אחד לא ערך אותו ברבר: השיטס מעדכן.
 *   שדה ששונה מ-seen = נערך ברבר: רבר גוברת. לא דורסים.
 * - שורה שנמחקה ברבר (deleted_at, עם "ביטול" ושחזור) לא חוזרת לעולם. אף פעם לא כותבים לגוגל.
 * - שורה ברבר בלי מפתח (גאנט ידני / "+ שורה") באותו שם כמו שורה בשיטס = אותה שורה (לא כפילות): השיטס רק ממלא שדות ריקים.
 * תאריך יעד: due (תאריך קבוע) או offset (ימים לפני האירוע, מהתבנית / מהעתקה): התאריך נגזר מתאריך האירוע,
 * כך שתאריך אירוע שזז מזיז את השורות. שינוי ביד של התאריך = due קבוע (offset יורד).
 * "לזוג" (couple === true, או "ע״י הזוג" בשיטס): הזוג רואה את השורה (שם, סטטוס צבעוני, תאריך) ב"✅ המשימות שלנו".
 * אותו קוד משמש את המסך, את השרת (Next + Edge) ואת הסנכרון. Code.gs: sanitizeGanttRows_ / clientGantt_ (הבדיקות משוות).
 */
import { COUPLE_NOTE, ganttCounted, type GanttItem, type GanttStatus } from "./gantt.ts";

export interface GanttSeen {
  title: string;
  status: GanttStatus;
  due?: string;
  dueText?: string;
  note?: string;
  who?: string;
  couple?: boolean;
}
export interface GanttRow {
  id: string;
  /** "section" = כותרת קבוצה (שורת כותרת בגאנט) */
  kind?: "section";
  title: string;
  status: GanttStatus;
  /** YYYY-MM-DD: תאריך קבוע */
  due?: string;
  /** ימים לפני האירוע (שלילי = אחרי). רק כשאין due: התאריך = תאריך האירוע − offset */
  offset?: number;
  /** מועד שאינו תאריך ("שבוע לפני"), כמו בשיטס */
  dueText?: string;
  /** ע״י / אחראי (טקסט חופשי: "הזוג", "הפקה", שם) */
  who?: string;
  /** "לזוג": הזוג רואה את השורה. רק true מפורש */
  couple?: boolean;
  note?: string;
  /** זהות השורה בשיטס (השם המנורמל + מספר מופע) */
  key?: string;
  /** המקום בשיטס בקריאה האחרונה */
  si?: number;
  /** מה שהשיטס אמר בפעם האחרונה */
  seen?: GanttSeen;
  /** נמחקה ברבר (מוסתרת, אפשר לשחזר; השיטס לא מחזיר אותה) */
  deleted_at?: string;
}

export const ROWS_MAX = 400;
export const STATUSES: GanttStatus[] = ["todo", "doing", "done", "na", "none"];
/** 4 הערכים של הרשימה הנפתחת בשיטס, באותם צבעים: אפור / צהוב / ירוק / אדום */
export const PILL: { id: Exclude<GanttStatus, "none">; label: string }[] = [
  { id: "todo", label: "לא התחילה" },
  { id: "doing", label: "בעבודה" },
  { id: "done", label: "הושלמה" },
  { id: "na", label: "לא רלוונטי" },
];

/* ───────────── ניקוי (כל כתיבה: מסך, שרת, סנכרון). חייב להתאים ל-sanitizeGanttRows_ ב-Code.gs ───────────── */

const ID_RE = /^[A-Za-z0-9_:.-]{1,64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const txt = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[ \t]+/g, " ").trim().slice(0, max);
const line = (v: unknown, max: number) => txt(v, max).replace(/\s+/g, " ");
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const statusOf = (v: unknown): GanttStatus => (STATUSES.includes(v as GanttStatus) ? (v as GanttStatus) : "todo");

function cleanSeen(s: unknown): GanttSeen | undefined {
  if (!isObj(s)) return undefined;
  const o: GanttSeen = { title: line(s.title, 200), status: statusOf(s.status) };
  if (typeof s.due === "string" && DAY_RE.test(s.due)) o.due = s.due;
  const dt = line(s.dueText, 60);
  if (dt) o.dueText = dt;
  const note = txt(s.note, 1000);
  if (note) o.note = note;
  const who = line(s.who, 60);
  if (who) o.who = who;
  if (s.couple === true) o.couple = true;
  return o;
}

export function cleanRow(x: unknown): GanttRow | null {
  if (!isObj(x) || typeof x.id !== "string" || !ID_RE.test(x.id)) return null;
  const r: GanttRow = { id: x.id, title: line(x.title, 200), status: statusOf(x.status) };
  if (x.kind === "section") r.kind = "section";
  if (typeof x.due === "string" && DAY_RE.test(x.due)) r.due = x.due;
  else if (typeof x.offset === "number" && Number.isInteger(x.offset) && Math.abs(x.offset) <= 1100) r.offset = x.offset;
  const dt = line(x.dueText, 60);
  if (dt && !r.due) r.dueText = dt;
  const who = line(x.who, 60);
  if (who) r.who = who;
  if (x.couple === true) r.couple = true;
  const note = txt(x.note, 1000);
  if (note) r.note = note;
  const key = typeof x.key === "string" ? x.key.slice(0, 220) : "";
  if (key) r.key = key;
  if (typeof x.si === "number" && Number.isInteger(x.si) && x.si >= 0 && x.si < 10000) r.si = x.si;
  const seen = cleanSeen(x.seen);
  if (seen) r.seen = seen;
  if (typeof x.deleted_at === "string" && x.deleted_at && x.deleted_at.length <= 40) r.deleted_at = x.deleted_at;
  return r;
}

/** הרשימה כפי שנשמרת: רק שורות תקינות, מזהה ייחודי, עד ROWS_MAX. לא רשימה = null */
export function cleanRows(raw: unknown): GanttRow[] | null {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      arr = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(arr)) return null;
  const seen = new Set<string>();
  const out: GanttRow[] = [];
  for (const x of arr) {
    const r = cleanRow(x);
    if (!r || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
    if (out.length >= ROWS_MAX) break;
  }
  return out;
}
/** לשמירה: JSON של הרשימה הנקייה ("" = אין גאנט ברבר) */
export const rowsJson = (raw: unknown) => {
  const r = cleanRows(raw);
  return r ? JSON.stringify(r) : "";
};

/* ───────────── תאריכים, מוכנות ───────────── */

export const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/** תאריך היעד בפועל: קבוע, או תאריך האירוע − offset (בלי תאריך אירוע = אין) */
export function rowDue(r: Pick<GanttRow, "due" | "offset">, eventDate?: string | null): string | undefined {
  if (r.due) return r.due;
  const ev = typeof eventDate === "string" ? eventDate.slice(0, 10) : "";
  return typeof r.offset === "number" && DAY_RE.test(ev) ? addDays(ev, -r.offset) : undefined;
}
export const liveRows = (rows: GanttRow[]) => rows.filter((r) => !r.deleted_at);
/** נספרת במוכנות: שורה (לא כותרת), לא "לא רלוונטי", לא "בלי סטטוס" */
export const rowCounted = (r: GanttRow) => r.kind !== "section" && !r.deleted_at && ganttCounted(r);
export const rowLate = (r: GanttRow, eventDate: string | null | undefined, today: string) => {
  const d = rowDue(r, eventDate);
  return rowCounted(r) && r.status !== "done" && !!d && d < today;
};
export function rowsProgress(rows: GanttRow[], eventDate: string | null | undefined, today: string) {
  const rel = rows.filter(rowCounted);
  const done = rel.filter((r) => r.status === "done").length;
  const late = rel.filter((r) => rowLate(r, eventDate, today)).length;
  return { total: rel.length, done, late, pct: rel.length ? Math.round((done / rel.length) * 100) : 0 };
}

/* ───────────── מפתח שורה בשיטס ───────────── */

/** השם לזיהוי: בלי רווחים, פיסוק ומרכאות, אותיות קטנות */
export const ganttNorm = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[\s"'״׳`?!.,:;()[\]{}\-–—_/\\+*|]/g, "");
/** מפתח לכל שורה: "שם" ובמופע השני והלאה "שם#2" */
export function ganttKeys(items: Pick<GanttItem, "title" | "kind">[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    // כותרת קבוצה: מפתח נפרד ("§ספקים"), כדי שכותרת ומשימה באותו שם לא יתבלבלו
    const n = (it.kind === "header" ? "§" : "") + (ganttNorm(it.title) || "_");
    const c = (seen.get(n) ?? 0) + 1;
    seen.set(n, c);
    return c > 1 ? `${n}#${c}` : n;
  });
}
const fnv = (s: string, seed: number) => {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
};
/** מזהה קבוע לשורה מהשיטס (שני סנכרונים במקביל = אותו מזהה) */
export const sheetRowId = (leadId: string, key: string) => `gs_${fnv(leadId + "|" + key, 2166136261)}${fnv(key, 3735928559)}`;

/** "ע״י הזוג" בעמודת ע״י / אחראי או בהערות */
export const COUPLE_WHO = /הזוג|זוג|couple/i;
const sheetSeen = (it: GanttItem): GanttSeen => {
  const s: GanttSeen = { title: line(it.title, 200), status: statusOf(it.status) };
  if (it.due) s.due = it.due;
  else if (it.dueText) s.dueText = line(it.dueText, 60);
  if (it.note) s.note = txt(it.note, 1000);
  if (it.who) s.who = line(it.who, 60);
  if (it.couple === true) s.couple = true;
  return s;
};

/**
 * השורות לתצוגה לפני שיש גאנט ברבר (gantt_rows ריק): מהעותק של השיטס (event_plans.gantt.items).
 * העריכה הראשונה שומרת את כולן ב-gantt_rows. אותם מזהים כמו בסנכרון (sheetRowId)
 */
export function rowsFromSheetItems(items: GanttItem[] | undefined, leadId: string): GanttRow[] {
  const list = (items ?? []).filter((x) => isObj(x) && typeof x.title === "string" && x.title.trim());
  const keys = ganttKeys(list);
  return list.map((it, i) => {
    const key = it.key || keys[i];
    const seen = it.seen ? { ...cleanSeen(it.seen)!, ...(it.couple === true ? { couple: true } : {}) } : sheetSeen(it);
    return cleanRow({ ...seen, ...(it.kind === "header" ? { kind: "section", status: "none" } : {}), id: sheetRowId(leadId, key), key, si: i, seen })!;
  });
}

/** השורות של האירוע: מרבר (gantt_rows), ואם עוד אין, מהעותק של השיטס. fromRever = יש גאנט ברבר */
export function eventRows(plan: { gantt_rows?: unknown; gantt?: unknown } | undefined, leadId: string): { rows: GanttRow[]; fromRever: boolean } {
  const r = cleanRows(plan?.gantt_rows);
  if (r) return { rows: r, fromRever: true };
  let items: GanttItem[] | undefined;
  try {
    const g = typeof plan?.gantt === "string" ? JSON.parse(plan.gantt) : plan?.gantt;
    items = isObj(g) && Array.isArray(g.items) ? (g.items as GanttItem[]) : undefined;
  } catch {
    items = undefined;
  }
  return { rows: rowsFromSheetItems(items, leadId), fromRever: false };
}

/* ───────────── הסנכרון מהשיטס (שרת) ───────────── */

type Field = "title" | "status" | "when" | "note" | "who" | "couple";
const FIELDS: Field[] = ["title", "status", "when", "note", "who", "couple"];
const get = (o: Partial<GanttRow & GanttSeen> | undefined, f: Field): string => {
  if (!o) return "";
  if (f === "when") return o.due ? "d:" + o.due : o.dueText ? "t:" + o.dueText : typeof (o as GanttRow).offset === "number" ? "o:" + (o as GanttRow).offset : "";
  if (f === "couple") return o.couple === true ? "1" : "";
  if (f === "status") return String(o.status ?? "");
  return String((o as Record<string, unknown>)[f] ?? "").trim();
};
function put(r: GanttRow, f: Field, s: GanttSeen) {
  if (f === "when") {
    delete r.due;
    delete r.offset;
    delete r.dueText;
    if (s.due) r.due = s.due;
    else if (s.dueText) r.dueText = s.dueText;
  } else if (f === "couple") {
    if (s.couple) r.couple = true;
    else delete r.couple;
  } else if (f === "status") r.status = s.status;
  else if (f === "title") r.title = s.title;
  else {
    const v = s[f];
    if (v) r[f] = v;
    else delete r[f];
  }
}

/**
 * מיזוג השיטס לגאנט ברבר (פונקציה טהורה). rows = הגאנט ברבר (או rowsFromSheetItems כשעוד אין), items = מה שנקרא עכשיו.
 * מחזיר את הרשימה החדשה ו-changed. מה שנערך ברבר לא נדרס; שורה שנמחקה לא חוזרת; אין כפילויות.
 */
export function mergeSheet(rows: GanttRow[], items: GanttItem[], leadId: string): { rows: GanttRow[]; changed: boolean; added: number; updated: number } {
  const out = rows.map((r) => ({ ...r, ...(r.seen ? { seen: { ...r.seen } } : {}) }));
  const keys = ganttKeys(items);
  const newKeys = new Set(keys);
  const byKey = new Map(out.filter((r) => r.key).map((r) => [r.key!, r]));
  let added = 0, updated = 0;
  let lastPos = -1;
  items.forEach((it, i) => {
    const k = keys[i];
    const sheet = sheetSeen(it);
    const head = it.kind === "header";
    const sameKind = (x: GanttRow) => (x.kind === "section") === head;
    let r = byKey.get(k);
    if (!r && head) {
      // כותרת שנקראה בעבר כמשימה (לפני שזיהינו כותרות): אותה שורה, אם אף אחד לא ערך אותה ברבר = הופכת לכותרת
      const old = byKey.get(k.slice(1));
      if (old && old.kind !== "section" && old.si === i && old.seen && FIELDS.every((f) => get(old, f) === get(old.seen, f))) {
        old.kind = "section";
        old.status = "none";
        byKey.delete(k.slice(1));
        byKey.set(k, old);
        r = old;
      }
    }
    if (!r) {
      // שם שונה בשיטס: אותו מקום בשיטס (si) ושורה שהמפתח שלה נעלם = אותה שורה
      r = out.find((x) => x.key && !newKeys.has(x.key) && x.si === i && sameKind(x));
      if (r) byKey.set(k, r);
    }
    let fillOnly = false;
    if (!r) {
      // שורה ברבר בלי קישור לשיטס (גאנט ידני) באותו שם: מקשרים, השיטס רק ממלא שדות ריקים
      const n = ganttNorm(it.title);
      r = out.find((x) => !x.key && sameKind(x) && ganttNorm(x.title) === n);
      if (r) fillOnly = true;
    }
    if (r) {
      const before = JSON.stringify(r);
      if (r.kind === "section") {
        // כותרת: רק השם מתעדכן (אם לא נערך ברבר)
        if (!fillOnly && r.seen && r.title === r.seen.title && sheet.title !== r.seen.title) r.title = sheet.title;
      } else if (!r.deleted_at) {
        for (const f of FIELDS) {
          if (fillOnly || !r.seen) {
            if (!get(r, f) && get(sheet, f) && f !== "status") put(r, f, sheet);
          } else if (get(r, f) === get(r.seen, f) && get(sheet, f) !== get(r.seen, f)) put(r, f, sheet);
        }
        if ((fillOnly || !r.seen) && r.status === "todo" && sheet.status !== "todo" && sheet.status !== "none") r.status = sheet.status; // השיטס רק מקדם
      }
      r.key = k;
      r.si = i;
      r.seen = sheet;
      const fixed = cleanRow(r)!;
      Object.keys(r).forEach((x) => delete (r as unknown as Record<string, unknown>)[x]);
      Object.assign(r, fixed);
      if (JSON.stringify(r) !== before) updated++;
      lastPos = out.indexOf(r);
      return;
    }
    const nr = cleanRow({ ...sheet, ...(head ? { kind: "section", status: "none" } : {}), id: sheetRowId(leadId, k), key: k, si: i, seen: sheet })!;
    let id = nr.id;
    for (let n = 2; out.some((x) => x.id === id); n++) id = sheetRowId(leadId, `${k}~${n}`);
    nr.id = id;
    const at = lastPos >= 0 ? lastPos + 1 : out.length && i === 0 ? 0 : out.length;
    out.splice(at, 0, nr);
    lastPos = at;
    byKey.set(k, nr);
    added++;
  });
  const fin = cleanRows(out)!;
  return { rows: fin, changed: JSON.stringify(fin) !== JSON.stringify(rows), added, updated };
}

/* ───────────── הזוג ───────────── */

/** שורה בדף הזוג: רשימה סגורה של שדות (חייב להתאים ל-ClientGanttItem ב-src/lib/portal.ts ול-clientGantt_ ב-Code.gs) */
export interface CoupleRow {
  title: string;
  status: "done" | "doing" | "todo" | "none";
  due?: string;
  dueText?: string;
}
const COUPLE_STATUS = ["done", "doing", "todo", "none"];
/**
 * מה שהזוג רואה ב"✅ המשימות שלנו". יש גאנט ברבר: שורות "לזוג" (couple === true), לא נמחקו, לא כותרות, בלי "לא רלוונטי".
 * אין עדיין: שורות "ע״י הזוג" מהעותק של השיטס (כמו קודם). רק שם, סטטוס, תאריך יעד (או מועד כטקסט). עד 300.
 * חייב להתאים ל-clientGantt_ ב-Code.gs
 */
export function coupleRows(ganttRaw: unknown, rowsRaw: unknown, eventDate?: string | null): CoupleRow[] {
  const out: CoupleRow[] = [];
  const rows = cleanRows(rowsRaw);
  if (rows) {
    for (const r of rows) {
      if (r.deleted_at || r.kind === "section" || r.couple !== true || !COUPLE_STATUS.includes(r.status) || !r.title) continue;
      const due = rowDue(r, eventDate);
      out.push({ title: r.title, status: r.status as CoupleRow["status"], ...(due ? { due } : r.dueText ? { dueText: r.dueText } : {}) });
      if (out.length >= 300) break;
    }
    return out;
  }
  let g: unknown = null;
  try {
    g = typeof ganttRaw === "string" && ganttRaw ? JSON.parse(ganttRaw) : null;
  } catch {
    g = null;
  }
  const items = isObj(g) && Array.isArray(g.items) ? g.items : [];
  for (const x of items) {
    if (!isObj(x)) continue;
    if (x.couple !== true || !COUPLE_STATUS.includes(String(x.status))) continue;
    const title = line(x.title, 200);
    if (!title) continue;
    const due = typeof x.due === "string" && DAY_RE.test(x.due) ? x.due : undefined;
    const dueText = !due && typeof x.dueText === "string" ? line(x.dueText, 60) : "";
    out.push({ title, status: x.status as CoupleRow["status"], ...(due ? { due } : {}), ...(dueText ? { dueText } : {}) });
    if (out.length >= 300) break;
  }
  return out;
}

/* ───────────── "📊 יצירת גאנט ידני" ───────────── */

export interface TemplateLike {
  id: string;
  label: string;
  anchor?: "close";
  days_before?: number;
  days?: number;
  who: "couple" | "production";
  note?: string;
}
/**
 * הגאנט הקבוע של רבר (הגדרות ← "תבנית משימות לאירוע") → שורות. לפני האירוע: offset (זז עם תאריך האירוע).
 * "מיד / אחרי הסגירה": תאריך קבוע מהיום. "ע״י": הזוג / הפקה. couple: לסמן "לזוג" את שורות הזוג (פרטיות קודם: ברירת המחדל לא)
 */
export function rowsFromTemplate(tpl: TemplateLike[], o: { today: string; couple: boolean; newId: () => string }): GanttRow[] {
  return tpl.map((t) => {
    const r: GanttRow = { id: o.newId(), title: line(t.label, 200), status: "todo", who: t.who === "couple" ? "ע״י הזוג" : "הפקה" };
    if (t.anchor === "close") r.due = addDays(o.today, Math.max(0, Math.round(Number(t.days) || 0)));
    else r.offset = Math.round(Number(t.days_before) || 0);
    if (t.note) r.note = line(t.note, 1000);
    if (o.couple && t.who === "couple") r.couple = true;
    return cleanRow(r)!;
  });
}
/**
 * העתקה מגאנט של אירוע אחר (אלמוג: "להעתיק את כל התוכן"): שם, סטטוס, ע״י, "לזוג", הערות, כותרות, ומועד יחסית לתאריך האירוע
 * (אותו מרחק מהאירוע; בלי תאריך אירוע במקור = אותו תאריך). בלי קישור לשיטס של האירוע האחר. שורות שנמחקו לא מועתקות
 */
export function copyRows(src: GanttRow[], srcEventDate: string | null | undefined, o: { newId: () => string }): GanttRow[] {
  const ev = typeof srcEventDate === "string" && DAY_RE.test(srcEventDate.slice(0, 10)) ? srcEventDate.slice(0, 10) : "";
  return liveRows(src).map((s) => {
    const r: GanttRow = { id: o.newId(), title: s.title, status: s.kind === "section" ? "none" : s.status };
    if (s.kind === "section") r.kind = "section";
    const due = rowDue(s, ev);
    if (typeof s.offset === "number" && !s.due) r.offset = s.offset;
    else if (due && ev) r.offset = Math.round((Date.parse(ev + "T00:00:00Z") - Date.parse(due + "T00:00:00Z")) / 864e5);
    else if (due) r.due = due;
    else if (s.dueText) r.dueText = s.dueText;
    if (s.dueText && !r.due && r.offset === undefined) r.dueText = s.dueText;
    if (s.who) r.who = s.who;
    if (s.couple === true) r.couple = true;
    if (s.note) r.note = s.note;
    return cleanRow(r)!;
  });
}
/** "ע״י הזוג" כטקסט (לשורות מהשיטס): עמודת ע״י או הערות */
export const coupleFrom = (who?: string, note?: string) => (!!who && COUPLE_WHO.test(who)) || (!!note && COUPLE_NOTE.test(note));
/** "x ימים לפני" לתצוגה */
export const offsetLabel = (n: number) => (n === 0 ? "ביום האירוע" : n > 0 ? `${n} ימים לפני האירוע` : `${-n} ימים אחרי האירוע`);
