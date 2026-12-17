/**
 * גאנט האירוע מתוך "תיק אירוע" ב-Google Sheets (אפיון ג, החלטת אלמוג 14.12: קריאה בלבד, עורכים רק בשיטס).
 * לשונית "גאנט": משימה · סטטוס (הושלמה / בעבודה / לא התחילה / לא רלוונטי) · תאריך יעד · הערות.
 * פורמט ישן (קובץ גנט נפרד, "גיליון1"): תאריך ביצוע · פירוט · הערות, בלי סטטוס. מועד שאינו תאריך ("שבוע לפני") נשמר כטקסט (dueText).
 * בלי עמודת סטטוס: status = "none" (מוצג "—", לא נספר במוכנות ולא "באיחור").
 * משימה ש"ע"י הזוג" כתוב בהערות שלה = משימה של הזוג (ג7). אין כאן כתיבה לשום מקום.
 * נשמר ב-event_plans.gantt (JSON, מיגרציה 044) ו-gantt_at: עותק לתצוגה, שמתעדכן מהשיטס בלבד.
 */
import { parseDay } from "./leadSheet.ts";

export type GanttStatus = "done" | "doing" | "todo" | "na" | "none";
export interface GanttItem {
  title: string;
  status: GanttStatus;
  /** YYYY-MM-DD */
  due?: string;
  /** מועד שאינו תאריך ("עד 3 חודשים לפני", "יום האירוע"): מוצג כמו שהוא */
  dueText?: string;
  note?: string;
  /** "header" = כותרת קבוצה בגאנט ("ספקים", "לפני האירוע", "יום האירוע:"): לא משימה, לא נספרת (status "none") */
  kind?: "header";
  /** עמודת "ע״י" / "אחראי" (אם יש בשיטס) */
  who?: string;
  /** "ע"י הזוג" בהערות או בעמודת ע״י */
  couple?: boolean;
  /** זהות השורה בשיטס (ganttTasks.ts: השם המנורמל + מספר מופע). נקבע בסנכרון */
  key?: string;
  /** משימת הצוות שמקושרת לשורה (tasks.id). נקבע בסנכרון */
  task?: string;
  /** מה שהשיטס אמר בפעם האחרונה (לפני המיזוג עם המערכת): כך יודעים מה נערך במערכת ומה רק בשיטס */
  seen?: { title: string; status: GanttStatus; due?: string; dueText?: string; note?: string };
}
export interface GanttData {
  /** מתי נקרא מהשיטס (ISO) */
  at: string;
  items: GanttItem[];
  /** שם הלשונית שנקראה */
  tab?: string;
  /** מאיפה נקרא: "event" = תיק האירוע, "drive" = קובץ גנט נפרד (drive_files). לצוות בלבד */
  src?: "event" | "drive";
  /** קישור לקובץ שנקרא (לצוות בלבד, "פתח בשיטס") */
  url?: string;
  /** לא נקרא (אין לשונית "גאנט" / אין הרשאה / הקובץ לא נמצא): ההודעה למסך, והפריטים הקודמים נשארים */
  error?: string;
  /** סוג השגיאה (מה עושים: "לא נמצא" = להדביק קישור נכון / גאנט ידני). נשמר לפני שהיה: לפי הטקסט (ganttErrorKind) */
  code?: GanttErrorKind;
  /** שורות שהמשימה שלהן הועברה לארכיון במערכת: לא מוצגות (גם לא לזוג), אבל הקישור נשמר (שחזור / לא נוצרות מחדש) */
  archived?: GanttItem[];
  /** שורות שהמשימה שלהן נמחקה במערכת: לא נוצרות מחדש לעולם */
  gone?: string[];
}

export const GANTT_MAX = 300;

/** הודעות השגיאה של הקריאה מהשיטס (נשמרות ב-gantt.error ומוצגות לצוות). rever-gcal/ganttSync.ts כותב אותן */
export const GANTT_ERRORS = {
  no_link: "אין גאנט מקושר: חסר קישור לתיק האירוע או לקובץ גנט מהדרייב",
  no_access: "אין הרשאה לקרוא את תיק האירוע (צריך שיהיה בחשבון של רבר או משותף איתו)",
  not_found: "תיק האירוע לא נמצא (הקישור שגוי או שהקובץ נמחק)",
  no_tab: 'בתיק האירוע אין לשונית "גאנט"',
  no_columns: 'בלשונית הגאנט לא נמצאו הכותרות "משימה" (או "פירוט") ו"סטטוס" (או "תאריך יעד" / "תאריך ביצוע")',
  other: "לא הצלחנו לקרוא את הגאנט כרגע. ננסה שוב בעוד כמה דקות",
} as const;
export type GanttErrorKind = keyof typeof GANTT_ERRORS;
/** שגיאה בקובץ הגנט הנפרד (drive_files): אותן שגיאות, בשם של הקובץ הנכון */
export const GANTT_DRIVE_ERRORS: Partial<Record<GanttErrorKind, string>> = {
  no_access: "אין הרשאה לקרוא את קובץ הגנט מהדרייב (צריך שיהיה בחשבון של רבר או משותף איתו)",
  not_found: "קובץ הגנט מהדרייב לא נמצא (הקישור שגוי או שהקובץ נמחק)",
};
/** סוג השגיאה של הגאנט השמור: code, ואם אין (נשמר לפני שהיה code), לפי הטקסט. בלי שגיאה = undefined */
export function ganttErrorKind(g: Pick<GanttData, "error" | "code"> | null | undefined): GanttErrorKind | undefined {
  if (!g?.error) return undefined;
  if (g.code && g.code in GANTT_ERRORS) return g.code;
  for (const k of Object.keys(GANTT_ERRORS) as GanttErrorKind[]) if (g.error === GANTT_ERRORS[k] || g.error === GANTT_DRIVE_ERRORS[k]) return k;
  return "other";
}
export const GANTT_TAB = /גאנט|גנט|gantt/i;
/** לשונית בקובץ גנט נפרד (drive_files): לפי השם, ואם אין, הראשונה */
export const GANTT_DRIVE_TAB = /ג[א]?נט|צ.?ק ?ליסט|משימות|gantt/i;
const norm = (s: unknown) => String(s ?? "").replace(/[\s"'״׳?!.:()\-–_/\\]/g, "");
const COLS = {
  title: ["משימה", "משימות", "שםהמשימה", "פירוט", "מה", "שלב"],
  status: ["סטטוס", "סטאטוס", "מצב"],
  due: ["תאריךיעד", "תאריךביצוע", "תאריך", "דדליין", "עדתאריך", "מתי", "מועד"],
  note: ["הערות", "הערה"],
  who: ["עי", "עלידי", "אחראי", "באחריות", "אחריות", "מבצע"],
};

/** סטטוס מהשיטס → מצב. ריק / לא מוכר = "לא התחילה" */
export function ganttStatus(raw: unknown): GanttStatus {
  const s = String(raw ?? "").trim();
  if (!s) return "none"; // תא ריק בשיטס: "—", לא "לא התחילה" (גיליון 23 / סעיף 30)
  if (/הושלמ|בוצע|done/i.test(s)) return "done";
  if (/לא\s*רלוונט|n\/?a/i.test(s)) return "na";
  if (/בעבודה|בתהליך|בטיפול/.test(s)) return "doing";
  return "todo";
}
export const COUPLE_NOTE = /ע["״׳']?\s*י\s*הזוג|על\s*ידי\s*הזוג/;
/** מועד כטקסט: רק אם יש בו אות / ספרה (לא "x" / "-") */
const dueTextOf = (s: string) => (/[\u0590-\u05FF\d]/.test(s) && s.replace(/\s+/g, " ").trim().length >= 2 ? s.replace(/\s+/g, " ").trim().slice(0, 60) : undefined);

/**
 * השורות של לשונית הגאנט → משימות. כותרות: "משימה" (או "פירוט" / "מה" / "שלב") ועוד "סטטוס" או "תאריך יעד" / "תאריך ביצוע" / "מתי".
 * בלי כותרות כאלה = null
 */
export function parseGantt(rows: string[][]): GanttItem[] | null {
  let at = -1;
  const map: Partial<Record<keyof typeof COLS, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 10) && at < 0; i++) {
    const r = rows[i] ?? [];
    const m: typeof map = {};
    const rank: Partial<Record<keyof typeof COLS, number>> = {};
    r.forEach((c, j) => {
      const k = norm(c);
      // כמה כותרות מתאימות לאותו שדה ("משימה" וגם "פירוט"): הכינוי הראשון ברשימה קובע
      for (const [f, keys] of Object.entries(COLS) as [keyof typeof COLS, string[]][]) {
        const pos = keys.indexOf(k);
        if (pos >= 0 && (rank[f] === undefined || pos < rank[f]!)) (rank[f] = pos), (m[f] = j);
      }
    });
    if (m.title !== undefined && (m.status !== undefined || m.due !== undefined)) (at = i), Object.assign(map, m);
  }
  if (at < 0) return null;
  const hasStatus = map.status !== undefined;
  const cell = (r: string[], k: keyof typeof COLS) => (map[k] === undefined ? "" : String(r[map[k]!] ?? "").trim());
  const out: GanttItem[] = [];
  // לכל שורה: האם יש בה רק את השם (שאר התאים ריקים, גם עמודות שלא מוכרות) = אולי כותרת קבוצה
  const parsed: { it: GanttItem; onlyTitle: boolean; task: boolean }[] = [];
  for (const r of rows.slice(at + 1)) {
    const title = cell(r, "title").replace(/\s+/g, " ");
    if (!title) continue;
    const it: GanttItem = { title: title.slice(0, 200), status: hasStatus ? ganttStatus(cell(r, "status")) : "none" };
    const raw = cell(r, "due");
    const due = parseDay(raw);
    if (due) it.due = due;
    else if (raw) {
      const t = dueTextOf(raw);
      if (t) it.dueText = t;
    }
    const note = cell(r, "note");
    if (note) it.note = note.slice(0, 500);
    const who = cell(r, "who").replace(/\s+/g, " ").slice(0, 60);
    if (who) it.who = who;
    if (COUPLE_NOTE.test(note) || /הזוג|couple/i.test(who)) it.couple = true;
    const onlyTitle = (r ?? []).every((c, j) => j === map.title || !String(c ?? "").trim());
    const task = !!(cell(r, "status") || raw || note || who);
    parsed.push({ it, onlyTitle, task });
    if (parsed.length >= GANTT_MAX) break;
  }
  parsed.forEach((x, i) => {
    // כותרת קבוצה: רק שם בשורה (בלי סטטוס, תאריך, ע״י, הערה), שם קצר (עד 3 מילים) או שנגמר ב-":",
    // ואחריה שורות משימה (מותר כותרת נוספת אחת באמצע: "לפני האירוע" ← "ספקים" ← משימות)
    const t = x.it.title.trim();
    const headerish = (y: (typeof parsed)[number]) => y.onlyTitle && (/[:：]$/.test(y.it.title.trim()) || y.it.title.trim().split(/\s+/).length <= 3);
    const next = parsed[i + 1], next2 = parsed[i + 2];
    const before = !!next && (next.task || (headerish(next) && !!next2?.task));
    if (headerish(x) && before) {
      const h: GanttItem = { title: t.replace(/\s*[:：]$/, "").slice(0, 200) || t, status: "none", kind: "header" };
      out.push(h);
    } else out.push(x.it);
  });
  return out;
}

/** משימה שנספרת במוכנות: לא "לא רלוונטי" ולא "בלי סטטוס" */
export const ganttCounted = (i: Pick<GanttItem, "status">) => i.status !== "na" && i.status !== "none";
/** באיחור: נספרת, לא הושלמה, ותאריך יעד (אמיתי) שעבר. "בלי סטטוס" אף פעם לא באיחור */
export const ganttLate = (i: Pick<GanttItem, "status" | "due">, today: string) => ganttCounted(i) && i.status !== "done" && !!i.due && i.due < today;

export function ganttProgress(items: GanttItem[], today: string) {
  const rel = items.filter(ganttCounted);
  const done = rel.filter((i) => i.status === "done").length;
  const late = rel.filter((i) => ganttLate(i, today)).length;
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
