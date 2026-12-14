/**
 * גאנט האירוע מתוך "תיק אירוע" ב-Google Sheets (אפיון ג, החלטת אלמוג 14.12: קריאה בלבד, עורכים רק בשיטס).
 * לשונית "גאנט": משימה · סטטוס (הושלמה / בעבודה / לא התחילה / לא רלוונטי) · תאריך יעד · הערות.
 * משימה ש"ע"י הזוג" כתוב בהערות שלה = משימה של הזוג (ג7). אין כאן כתיבה לשום מקום.
 * נשמר ב-event_plans.gantt (JSON, מיגרציה 044) ו-gantt_at: עותק לתצוגה, שמתעדכן מהשיטס בלבד.
 */
import { parseDay } from "./leadSheet.ts";

export type GanttStatus = "done" | "doing" | "todo" | "na";
export interface GanttItem {
  title: string;
  status: GanttStatus;
  /** YYYY-MM-DD */
  due?: string;
  note?: string;
  /** "ע"י הזוג" בהערות */
  couple?: boolean;
}
export interface GanttData {
  /** מתי נקרא מהשיטס (ISO) */
  at: string;
  items: GanttItem[];
  /** שם הלשונית שנקראה */
  tab?: string;
  /** לא נקרא (אין לשונית "גאנט" / אין הרשאה / הקובץ לא נמצא): ההודעה למסך, והפריטים הקודמים נשארים */
  error?: string;
}

export const GANTT_MAX = 300;
export const GANTT_TAB = /גאנט|גנט|gantt/i;
const norm = (s: unknown) => String(s ?? "").replace(/[\s"'״׳?!.:()\-–_/\\]/g, "");
const COLS = { title: ["משימה", "משימות", "שםהמשימה"], status: ["סטטוס", "סטאטוס", "מצב"], due: ["תאריךיעד", "תאריך", "דדליין", "עדתאריך"], note: ["הערות", "הערה"] };

/** סטטוס מהשיטס → מצב. ריק / לא מוכר = "לא התחילה" */
export function ganttStatus(raw: unknown): GanttStatus {
  const s = String(raw ?? "").trim();
  if (/הושלמ|בוצע|done/i.test(s)) return "done";
  if (/לא\s*רלוונט|n\/?a/i.test(s)) return "na";
  if (/בעבודה|בתהליך|בטיפול/.test(s)) return "doing";
  return "todo";
}
export const COUPLE_NOTE = /ע["״׳']?\s*י\s*הזוג|על\s*ידי\s*הזוג/;

/** השורות של לשונית הגאנט → משימות. בלי כותרות "משימה" (ו"סטטוס") = null */
export function parseGantt(rows: string[][]): GanttItem[] | null {
  let at = -1;
  const map: Partial<Record<keyof typeof COLS, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 10) && at < 0; i++) {
    const r = rows[i] ?? [];
    const m: typeof map = {};
    r.forEach((c, j) => {
      const k = norm(c);
      for (const [f, keys] of Object.entries(COLS) as [keyof typeof COLS, string[]][]) if (m[f] === undefined && keys.includes(k)) m[f] = j;
    });
    if (m.title !== undefined && m.status !== undefined) (at = i), Object.assign(map, m);
  }
  if (at < 0) return null;
  const cell = (r: string[], k: keyof typeof COLS) => (map[k] === undefined ? "" : String(r[map[k]!] ?? "").trim());
  const out: GanttItem[] = [];
  for (const r of rows.slice(at + 1)) {
    const title = cell(r, "title").replace(/\s+/g, " ");
    if (!title) continue;
    const it: GanttItem = { title: title.slice(0, 200), status: ganttStatus(cell(r, "status")) };
    const due = parseDay(cell(r, "due"));
    if (due) it.due = due;
    const note = cell(r, "note");
    if (note) it.note = note.slice(0, 500);
    if (COUPLE_NOTE.test(note)) it.couple = true;
    out.push(it);
    if (out.length >= GANTT_MAX) break;
  }
  return out;
}

/** מה מוצג ומה נספר: "לא רלוונטי" לא נספר. מוכנות = הושלמו מתוך הרלוונטיות */
export function ganttProgress(items: GanttItem[], today: string) {
  const rel = items.filter((i) => i.status !== "na");
  const done = rel.filter((i) => i.status === "done").length;
  const late = rel.filter((i) => i.status !== "done" && i.due && i.due < today).length;
  return { total: rel.length, done, late, pct: rel.length ? Math.round((done / rel.length) * 100) : 0 };
}

export function parseGanttData(raw: unknown): GanttData | null {
  if (!raw) return null;
  try {
    const x = typeof raw === "string" ? JSON.parse(raw) : raw;
    return x && Array.isArray(x.items) ? (x as GanttData) : null;
  } catch {
    return null;
  }
}
