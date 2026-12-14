/**
 * קבצים נוספים מהדרייב לאירוע (event_plans.drive_files, מיגרציה 045). אירועים ישנים: גיליון נפרד לכל סוג
 * ("גנט משימות חתונה…", "טבלת הוצאות…", "רשימת מוזמנים…", "טבלת ספקים…", "השוואת אולמות…").
 * JSON: [{ kind, url, title? }]. הצוות עורך. לעולם לא יוצא לדף הזוג (לא ב-VIEW_PLAN_COLS ולא ב-clientView).
 * gantt: מקור לגאנט כשאין לשונית "גאנט" בתיק האירוע (ganttSync.ts). expenses / guests / suppliers: מיובאים (eventImport.ts).
 * venues / other: רק קישור.
 */
export type DriveKind = "gantt" | "expenses" | "guests" | "suppliers" | "venues" | "other";
export interface DriveFile {
  kind: DriveKind;
  url: string;
  title?: string;
}
export const DRIVE_KINDS: DriveKind[] = ["gantt", "expenses", "guests", "suppliers", "venues", "other"];
export const DRIVE_KIND_LABEL: Record<DriveKind, string> = {
  gantt: "גאנט / צ'ק ליסט",
  expenses: "הוצאות ותשלומים",
  guests: "מוזמנים",
  suppliers: "ספקים",
  venues: "השוואת אולמות",
  other: "אחר",
};
/** סוגים שמיובאים לכרטיס, והשם הקנוני של הלשונית ש-parseSheets מחפש */
export const DRIVE_IMPORT_TAB: Partial<Record<DriveKind, string>> = { expenses: "הוצאות ותשלומים", guests: "מוזמנים", suppliers: "רשימת ספקים" };
/** הלשונית בקובץ הנפרד: לפי השם, ואם אין, הלשונית הראשונה */
export const DRIVE_KIND_TAB: Record<DriveKind, RegExp> = {
  gantt: /ג[א]?נט|צ.?ק ?ליסט|משימות|gantt/i,
  expenses: /הוצאות|תשלומים/,
  guests: /מוזמנים|אורחים/,
  suppliers: /ספקים/,
  venues: /אולמות/,
  other: /$^/,
};
export const DRIVE_FILES_MAX = 20;

/** רק קישור https (Google Sheets / Drive או כל https אחר), עד 500 תווים */
export const driveUrlOk = (u: unknown) => /^https:\/\/[^\s<>"']+$/i.test(String(u ?? "").trim()) && String(u).trim().length <= 500;

/** JSON → רשימה תקינה (סוג מוכר, https בלבד). שבור / לא מערך = [] */
export function parseDriveFiles(raw: unknown): DriveFile[] {
  let x: unknown = raw;
  if (typeof raw === "string") {
    try {
      x = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
  }
  if (!Array.isArray(x)) return [];
  const out: DriveFile[] = [];
  for (const it of x) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const kind = (DRIVE_KINDS as string[]).includes(String(o.kind)) ? (o.kind as DriveKind) : "other";
    if (!driveUrlOk(o.url)) continue;
    const f: DriveFile = { kind, url: String(o.url).trim() };
    const title = String(o.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (title) f.title = title;
    out.push(f);
    if (out.length >= DRIVE_FILES_MAX) break;
  }
  return out;
}

/** סוג משם הקובץ ("גנט משימות…" / "טבלת הוצאות…" / "רשימת מוזמנים…"): הצעה בטופס בלבד */
export function guessDriveKind(title: string): DriveKind {
  const t = String(title ?? "");
  if (/ג[א]?נט|צ.?ק ?ליסט|משימות/.test(t)) return "gantt";
  if (/הוצאות|תשלומים/.test(t)) return "expenses";
  if (/מוזמנים|אורחים/.test(t)) return "guests";
  if (/אולמות/.test(t)) return "venues";
  if (/ספקים/.test(t)) return "suppliers";
  return "other";
}
