/**
 * שדות הליד בדיוק כמו בגיליון של רבר ("טופס שאלון" + "טופס מיידי פייסבוק").
 * משותף: כרטיס הליד ורשימת הלידים (דרך src/lib/leadSheet.ts), סקריפט הייבוא, וחיבור ה-AI (rever-mcp).
 * אין כאן כסף. בלי React ובלי תלויות: רץ ב-Next, ב-node וב-Deno.
 */
export type LeadStatus = "new" | "talk" | "meeting" | "quote" | "won" | "lost";

/** סטאטוס טיפול: ברירת המחדל (אפשר לערוך בהגדרות → settings.lead_statuses) */
export const DEFAULT_LEAD_STATUSES = [
  "לא רלוונטי",
  "פולו אפ",
  "לא זמין",
  "נקבעה פגישה",
  "נקבע פגישה ולא הגיע",
  "בוצעה פגישה",
  "בוצעה פגישה ולא נסגור",
  "נשלח תיק אירוע ללקוח",
  "אירוע נסגר",
];
/** הסטאטוס שמתנהג כמו "נסגר" (פותח כרטיס אירוע) */
export const H_WON = "אירוע נסגר";
/** הסטאטוס שמתנהג כמו "לא רלוונטי" (ירד מהפרק / ארכיון) */
export const H_LOST = "לא רלוונטי";

export const GUEST_RANGES = ["בין 100-200", "בין 200-300", "בין 300-400", "בין 500-600", "מעל 600"];
export const REGIONS = ["מרכז (רחובות עד הרצליה)", "איזור השרון", "צפון השרון (חדרה, קיסריה)", "דרום (אשדוד ודרומה)", "צפון", "ירושלים"];
export const LOCATION_TYPES = ["גן אירועים (גן + אולם)", "לוקיישן חוץ (מדבר, כרם, טבע)", "לא יודע עדיין"];
export const GUEST_LIST = ["כן", "לא", "לא - ואני רוצה שתשלחו לי פורמט ניהול מוזמנים"];
export const YES_NO = ["כן", "לא"];
export const FB_STATUSES = ["אין מענה", "בוצעה שיחה", "נקבעה פגישה", "נשלחה הודעה", "לחזור אליה"];
export const QUESTIONNAIRE = ["בוצע שאלון טלפוני", "נשלח טופס שאלון", "ענו על טופס שאלון", "לא רלוונטי"]; // כמו רשימת הבחירה בגיליון (16.12)
export const LEAD_SOURCES = ["שאלון", "פייסבוק"];

export type SheetKind = "text" | "long" | "url" | "phone" | "email" | "status" | "member" | "multi" | "choice" | "date";
export interface SheetField {
  key: string;
  /** מה שרואים במסך (בלשון הצוות) */
  label: string;
  /** כותרת העמודה בגיליון של ליאל, כשהיא שונה מ-label (הייבוא מזהה את שתיהן) */
  sheet?: string;
  kind: SheetKind;
  options?: string[];
  /** רשימה פתוחה: אפשר גם ערך חופשי */
  free?: boolean;
}

/** 20 העמודות של "טופס שאלון", בסדר של הגיליון */
export const SHEET_FIELDS: SheetField[] = [
  { key: "inquiry_at", label: "תאריך פניה", kind: "text" },
  { key: "name", label: "שם הזוג", kind: "text" },
  { key: "handling_status", label: "מצב טיפול", sheet: "סטאטוס טיפול", kind: "status" },
  { key: "assigned_to", label: "בטיפול של", kind: "member" },
  { key: "call_notes", label: "הערות שיחה", kind: "long" },
  { key: "event_file_url", label: "לינק לתיק אירוע", kind: "url" },
  { key: "phone", label: "טלפון", kind: "phone" },
  { key: "email", label: "מייל", kind: "email" },
  { key: "preferred_date", label: "תאריך מועדף", kind: "text" },
  { key: "guests_text", label: "כמות מוזמנים", kind: "choice", options: GUEST_RANGES, free: true },
  { key: "regions", label: "איזורים מועדפים לאולם", kind: "multi", options: REGIONS },
  { key: "location_types", label: "סוג לוקיישן מועדף", kind: "multi", options: LOCATION_TYPES },
  { key: "guest_list_status", label: "יש רשימת מוזמנים?", sheet: "עשו רשימת מוזמנים?", kind: "choice", options: GUEST_LIST },
  { key: "liked_locations", label: "לוקיישנים שהזוג ראה ואהב", sheet: "לוקיישנים ספציפיים שראיתי ואהבתי", kind: "long" },
  { key: "attractions", label: "אטרקציות שהזוג רוצה", sheet: "אטרקציות שאני רוצה", kind: "long" },
  { key: "notes", label: "הערות", kind: "long" },
  { key: "venue_closed", label: "סגרו אולם?", sheet: "סגרתם אולם", kind: "choice", options: YES_NO },
  { key: "venue", label: "שם האולם", kind: "text" },
  { key: "event_date", label: "תאריך חתונה", kind: "date" },
  { key: "venue_min", label: "מינימום אולם", kind: "text" },
];

/** "טופס מיידי פייסבוק": שדות נוספים על אותו ליד */
export const FB_FIELDS: SheetField[] = [
  { key: "source", label: "מקור", kind: "choice", options: LEAD_SOURCES, free: true },
  { key: "fb_status", label: "סטטוס פייסבוק", sheet: "סטאטוס פייסבוק", kind: "choice", options: FB_STATUSES, free: true },
  { key: "questionnaire_status", label: "שאלון", kind: "choice", options: QUESTIONNAIRE, free: true },
  { key: "khalif_notes", label: "הערות כליף", kind: "long" },
];

/** רשימת "סטאטוס טיפול" מההגדרות (או ברירת המחדל) */
export function leadStatuses(settings?: { lead_statuses?: string }): string[] {
  try {
    const v = settings?.lead_statuses ? JSON.parse(settings.lead_statuses) : null;
    if (Array.isArray(v)) {
      const list = v.map((x) => String(x ?? "").trim()).filter(Boolean);
      if (list.length) return [...new Set(list)];
    }
  } catch {
    /* ברירת מחדל */
  }
  return DEFAULT_LEAD_STATUSES;
}

/** סטאטוס טיפול מנורמל: בלי רווחים כפולים / בקצוות (מהגיליון מגיע גם "פולו  אפ " ו"נשלח תיק אירוע ללקוח " כערכים שונים) */
export const normHandling = (h?: string | null) => String(h ?? "").replace(/[\s\u00a0]+/g, " ").trim();

/** הסטאטוס הפנימי (לוגיקה: אירוע, פולואפים, ארכיון) לפי סטאטוס הטיפול. ריק = חדש */
export function statusFromHandling(h?: string): LeadStatus {
  const s = normHandling(h);
  if (!s) return "new";
  if (s === H_WON) return "won";
  if (s === H_LOST) return "lost";
  if (s.startsWith("נשלח תיק אירוע")) return "quote"; // כל הגרסאות ("…ללקוח", "…לזוג", "…במייל")
  if (s.includes("פגישה")) return "meeting";
  return "talk";
}

/**
 * השלב בצנרת (6 כרטיסי מסך הבית) של ליד: נגזר מסטאטוס הטיפול (הרשימה האחת שרואים בכל מקום), כדי שהכרטיס, הסינון "שלב"
 * והטבלה יראו אותו דבר גם בליד מיובא שהסטאטוס הפנימי שלו לא עודכן. בלי סטאטוס טיפול: הסטאטוס הפנימי
 */
export function stageOf(l: { handling_status?: string; status?: string }): LeadStatus {
  return l.handling_status ? statusFromHandling(l.handling_status) : ((l.status as LeadStatus) || "new");
}

/** סטאטוס הטיפול שמוצג. ליד ישן בלי סטאטוס טיפול: לפי הסטאטוס הפנימי */
export function handlingOf(l: { handling_status?: string; status?: string }): string {
  const h = normHandling(l.handling_status);
  if (h) return h;
  return ({ new: "", talk: "פולו אפ", meeting: "נקבעה פגישה", quote: "נשלח תיק אירוע ללקוח", won: H_WON, lost: H_LOST } as Record<string, string>)[l.status ?? ""] ?? "";
}

/** ערך של בחירה מרובה (JSON מערך, או טקסט ישן) → מערך */
export function listOf(v?: string): string[] {
  if (!v) return [];
  try {
    const x = JSON.parse(v);
    if (Array.isArray(x)) return x.map(String).filter(Boolean);
  } catch {
    /* טקסט */
  }
  return [String(v)];
}

/** פיצול לפי הרשימה הידועה (יש פסיקים בתוך הערכים עצמם!), ומה שנשאר: לפי פסיק */
export function splitKnown(text: string, known: string[]): { values: string[]; unknown: string[] } {
  let rest = ` ${String(text ?? "")} `;
  const found: { at: number; v: string }[] = [];
  for (const k of [...known].sort((a, b) => b.length - a.length)) {
    for (;;) {
      const at = rest.indexOf(k);
      if (at < 0) break;
      found.push({ at, v: k });
      rest = rest.slice(0, at) + ",".padEnd(k.length, " ") + rest.slice(at + k.length);
    }
  }
  const unknown = rest.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean);
  const values = [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.v))];
  return { values, unknown };
}

/** 9 הספרות האחרונות של הטלפון: אותו מספר = אותו ליד */
export const phoneKey = (p?: string) => String(p ?? "").replace(/\D/g, "").slice(-9);

/** כותרת עמודה: בלי רווחים כפולים / שורות חדשות */
export const normHeader = (h: string) => String(h ?? "").replace(/\s+/g, " ").trim();

const pad = (n: number) => String(n).padStart(2, "0");
/** תאריך+שעה בשעון ישראל, "YYYY-MM-DD HH:MM" */
function israel(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
/** מספר סידורי של אקסל (ימים מ-1899-12-30) */
const fromSerial = (n: number) => {
  const ms = Math.round((n - 25569) * 86400000);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

/** תאריך פניה מהגיליון → "YYYY-MM-DD HH:MM" (שעון ישראל). לא מזוהה = null */
export function parseInquiry(v: string): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) return fromSerial(+s);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (m) {
    if (m[6]) {
      const d = new Date(s.replace(" ", "T"));
      return isNaN(+d) ? null : israel(d);
    }
    return `${m[1]}-${m[2]}-${m[3]} ${pad(+(m[4] ?? 0))}:${m[5] ?? "00"}`;
  }
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})(?:[ ,]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    if (+m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return null;
    return `${y}-${pad(+m[2])}-${pad(+m[1])} ${pad(+(m[4] ?? 0))}:${m[5] ?? "00"}`;
  }
  return null;
}

/** תאריך חתונה → YYYY-MM-DD. לא מזוהה = null (נשאר כטקסט בייבוא, בתאריך המועדף) */
export function parseDay(v: string): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const t = parseInquiry(s);
  if (!t) return null;
  const day = t.slice(0, 10);
  const d = new Date(day + "T12:00:00Z");
  return isNaN(+d) || d.toISOString().slice(0, 10) !== day ? null : day;
}

/* ───────── כפילויות: אותה חתונה, כמה אנשי קשר ─────────
 * חתונה יכולה להגיע מכמה אנשים (כלה, חתן, הורים, חבר/ה): אותו טלפון הוא לא תמיד אותה חתונה (הורה של שני אחים),
 * וטלפונים שונים יכולים להיות אותה חתונה (הכלה מפייסבוק, החתן מהשאלון).
 */
const STOP = new Set(["משפחת", "משפחה", "חתונה", "אירוע", "זוג", "של", "את", "עם"]);
/** מילים בשם: בלי פיסוק, בלי ו' החיבור ("ועידו" = "עידו"), בלי מילים כלליות */
export function nameTokens(name?: string): string[] {
  return [
    ...new Set(
      String(name ?? "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .map((w) => (/^ו\p{L}{2,}$/u.test(w) ? w.slice(1) : w))
        .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w)), // מספר לבד הוא לא שם
    ),
  ];
}
const flat = (s?: string) => nameTokens(s).join(" ");
/** כמה מילים משותפות בשני שמות */
export const sharedTokens = (a?: string, b?: string) => {
  const B = new Set(nameTokens(b));
  return nameTokens(a).filter((w) => B.has(w)).length;
};
/** אותו טלפון → אפשר לאחד רק אם השמות מתאימים: אחד ריק, אחד בתוך השני, או מילה משותפת (שם פרטי) */
export function namesCompatible(a?: string, b?: string): boolean {
  const x = flat(a), y = flat(b);
  if (!x || !y) return true;
  if (x.includes(y) || y.includes(x)) return true;
  return sharedTokens(a, b) >= 1;
}
/** מייל מנורמל ("" אם לא נראה כמו מייל) */
export const emailKey = (e?: string) => {
  const x = String(e ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) ? x : "";
};
/** תאריך חתונה מנורמל (YYYY-MM-DD) או "" */
export const dayKey = (d?: string) => (/^\d{4}-\d{2}-\d{2}/.test(String(d ?? "")) ? String(d).slice(0, 10) : "");
/**
 * טלפונים שונים, אולי אותה חתונה. אלמוג (08.12): "שם אחד דומה או זהה לא מעיד על כלום". אחד מאלה:
 *  (א) אותו מייל;
 *  (ב) אדם שלם זהה (שם פרטי + שם משפחה, גם בסדר הפוך) בשני הלידים (namesMatch).
 *      שם משפחה משותף לבד / שם פרטי לבד / שני שמות פרטיים = לא סיבה;
 *  (ג) אותו תאריך חתונה + שני השמות של הזוג זהים (לפחות שתי מילים משותפות). מילה אחת + תאריך = לא סיבה.
 *      dateAlone: true = גם תאריך לבד (רק לספירה בבדיקה);
 * תאריכים סותרים = לא אותה חתונה. אותו טלפון + שם אחר = חשד, בנפרד (planLeads / diffLeads).
 */
export interface DupFacts { name?: string; event_date?: string; email?: string; venue?: string; guests_text?: string; regions?: string }
/**
 * פרטים נוספים שסותרים = לא אותה חתונה, גם אם השם זהה (אלמוג 08.12: "יש פרטים נוספים בליד"):
 * אולם / מקום שונה (בלי מילה משותפת), או גם כמות מוזמנים שונה וגם אזורים בלי חפיפה.
 */
export function detailsConflict(a: DupFacts, b: DupFacts): boolean {
  const va = flat(a.venue), vb = flat(b.venue);
  if (va && vb && !va.includes(vb) && !vb.includes(va) && sharedTokens(a.venue, b.venue) === 0) return true;
  const ga = String(a.guests_text ?? "").trim(), gb = String(b.guests_text ?? "").trim();
  const ra = regionList(a.regions), rb = regionList(b.regions);
  const guestsDiff = !!ga && !!gb && ga !== gb;
  const regionsDiff = ra.length > 0 && rb.length > 0 && !ra.some((x) => rb.includes(x));
  return guestsDiff && regionsDiff;
}
const regionList = (v?: string): string[] => {
  const t = String(v ?? "").trim();
  if (!t) return [];
  try { const j = JSON.parse(t); if (Array.isArray(j)) return j.map((x) => String(x).trim()).filter(Boolean); } catch { /* טקסט חופשי */ }
  return t.split(/[,،;/]+/).map((x) => x.trim()).filter(Boolean);
};
export function sameWeddingReason(a: DupFacts, b: DupFacts, o: { dateAlone?: boolean } = {}): string | null {
  const da = dayKey(a.event_date), db = dayKey(b.event_date);
  if (da && db && da !== db) return null;
  if (detailsConflict(a, b)) return null;
  const ea = emailKey(a.email), eb = emailKey(b.email);
  if (ea && ea === eb) return "אותו מייל, טלפון אחר";
  const s = sharedTokens(a.name, b.name);
  if (namesMatch(a.name, b.name)) return "אותו שם מלא, טלפון אחר";
  if (da && da === db && (s >= 2 || o.dateAlone)) return "אותו תאריך ואותם שמות, טלפון אחר";
  return null;
}
/**
 * שם זוג "X Y ו-Z W" → [[x, y], [z, w]]: כל אדם = שם פרטי ואחריו שם משפחה (אם יש).
 * מפרידים ב-ו' החיבור, "&", "+", "/", ",". "משפחת כהן" = שם משפחה בלי שם פרטי ("" במקום).
 */
export function couplePeople(name?: string): string[][] {
  const words = String(name ?? "").toLowerCase().replace(/[&+/,]/g, " ו ").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const people: string[][] = [[]];
  const cur = () => people[people.length - 1];
  for (const raw of words) {
    let w = raw;
    if (w === "ו" || w === "and") { if (cur().length) people.push([]); continue; }
    if (/^ו\p{L}{2,}$/u.test(w)) { w = w.slice(1); if (cur().length) people.push([]); }
    if (w === "משפחת" || w === "משפחה") { if (!cur().length) cur().push(""); continue; }
    if (w.length < 2 || STOP.has(w) || /^\d+$/.test(w)) continue;
    cur().push(w);
  }
  return people.filter((p) => p.some(Boolean));
}
/**
 * אדם שלם (פרטי + משפחה) זהה בשני הלידים, גם בסדר הפוך ("נועה כהן" = "כהן נועה"), ובן / בת הזוג לא סותר.
 * שם משפחה משותף לבד ("כהן"), שמות פרטיים משותפים (גם שניים) או מילה אחת = לא אותה חתונה.
 */
export function namesMatch(a?: string, b?: string): boolean {
  const A = couplePeople(a), B = couplePeople(b);
  const key = (p: string[]) => p.filter(Boolean).sort().join(" ");
  const first = (p: string[]) => p[0] || "";
  for (const pa of A) {
    if (pa.filter(Boolean).length < 2) continue;
    const pb = B.find((x) => x.filter(Boolean).length >= 2 && key(x) === key(pa));
    if (!pb) continue;
    // בן / בת הזוג: אם בשני הלידים יש עוד אדם עם שם פרטי, והשמות שונים = זוגות שונים ("שיר ודניאל" מול "דניאל ואמיר")
    const oa = A.filter((x) => x !== pa).map(first).filter(Boolean), ob = B.filter((x) => x !== pb).map(first).filter(Boolean);
    if (oa.length && ob.length && !oa.some((x) => ob.includes(x))) continue;
    return true;
  }
  return false;
}
export function maybeSameWedding(a: { name?: string; event_date?: string; email?: string; inquiry_at?: string }, b: typeof a, o: { dateAlone?: boolean } = {}): boolean {
  return sameWeddingReason(a, b, o) !== null;
}
/** תאריכי חתונה סותרים (שניהם קיימים ושונים) = לא אותה חתונה */
export const datesConflict = (a?: string, b?: string) => !!a && !!b && String(a).slice(0, 10) !== String(b).slice(0, 10);

export interface DupSuspect { id: string; reason: string }
/** dup_suspect (JSON) → רשימה */
export function dupList(v?: string): DupSuspect[] {
  try {
    const x = JSON.parse(v || "[]");
    return Array.isArray(x) ? x.filter((d) => d && typeof d.id === "string").map((d) => ({ id: d.id, reason: String(d.reason ?? "") })) : [];
  } catch {
    return [];
  }
}
/** dup_ok (JSON): לידים שסומנו "חתונות שונות" (לא לסמן שוב) */
export function okList(v?: string): string[] {
  try {
    const x = JSON.parse(v || "[]");
    return Array.isArray(x) ? x.filter((d) => typeof d === "string") : [];
  } catch {
    return [];
  }
}

/** ליד שנקלט אוטומטית מהגיליון (rever-gcal/intake.ts): updated_by. "חדש" במסך היום עד שמישהו נוגע בליד */
export const INTAKE_BY = "📥 גיליון";
