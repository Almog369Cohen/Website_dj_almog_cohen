/**
 * קטגוריות היומן ↔ יומנים ב-Google. אצל רבר כל סוג הוא יומן נפרד בחשבון (לכל יומן צבע משלו):
 * קטגוריה מסונכרנת = gcal_calendar_id (היומן), והצבע נלקח מ-backgroundColor של היומן.
 * משותף: מסך היומן (src/lib/agenda.ts) והסנכרון (rever-gcal).
 */
export const CAL_PALETTE: Record<string, string> = { green: "#16a34a", violet: "#7c3aed", orange: "#ea580c", blue: "#2563eb", red: "#dc2626", gold: "#ca8a04", teal: "#0d9488", pink: "#db2777", gray: "#6b7280" };

/** #rrggbb → גוון (0-360), רוויה ובהירות (0-1) */
function hsl(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}
/** הצבע הקרוב ביותר בפלטה של המערכת לצבע של יומן בגוגל (#rrggbb), לפי גוון (כמו שהעין רואה) */
export function nearestCalColor(hex: unknown): string {
  const m = typeof hex === "string" ? hex.match(/^#?([0-9a-f]{6})$/i) : null;
  if (!m) return "gray";
  const c = hsl("#" + m[1]);
  if (c.s < 0.18 || c.l > 0.93 || c.l < 0.08) return "gray";
  let best = "gray", dist = Infinity;
  for (const [name, h] of Object.entries(CAL_PALETTE)) {
    if (name === "gray") continue;
    const p = hsl(h);
    const dh = Math.min(Math.abs(c.h - p.h), 360 - Math.abs(c.h - p.h));
    const d = dh + Math.abs(c.l - p.l) * 40;
    if (d < dist) (dist = d), (best = name);
  }
  return best;
}

/** הקטגוריות של רבר (כמו היומנים שלהם בגוגל). מתווספות כשעוד לא נשמרו קטגוריות */
export const DEFAULT_EXTRA_CATS = [
  { id: "new_client", label: "פגישה עם לקוח חדש", color: "violet" },
  { id: "supplier_client", label: "פגישת לקוח & ספק", color: "blue" },
  { id: "existing_client", label: "סבב אולמות\\פגישת לקוח", color: "gold" },
  { id: "tasks", label: "משימות", color: "teal" }, // גם קבועה ב-BUILTIN_CATS (src/lib/agenda.ts): לא נמחקת
];

/** ברירת המחדל אחרי החיבור: ארבעת היומנים של רבר לפי השם. יומנים אחרים (אישיים, ימי הולדת) = לא לסנכרן */
export function suggestCat(summary: unknown): string | null {
  const s = String(summary ?? "");
  if (/רבר\s*הפק/.test(s)) return "event"; // תאריכי חתונה נכתבים ליומן של "אירוע"
  if (/לקוח\s*חדש/.test(s)) return "new_client";
  if (/ספק/.test(s)) return "supplier_client";
  if (/סבב|אולמות/.test(s)) return "existing_client";
  return null;
}

export interface CatCal { id: string; gcal_calendar_id?: string; gcal_calendar_name?: string; gcal_default?: boolean }
/** מההגדרות: יומן ← קטגוריה, וקטגוריה ← יומן לכתיבה (בלי יומן משלה: יומן ברירת המחדל לפגישות, אם נבחר) */
export function gcalCalMap(calendarCatsJson?: string) {
  let list: CatCal[] = [];
  try {
    const x = JSON.parse(calendarCatsJson || "[]");
    if (Array.isArray(x)) list = x.filter((c) => c && typeof c.id === "string");
  } catch {
    /* ריק */
  }
  const calToCat = new Map<string, string>();
  const catToCal = new Map<string, string>();
  for (const c of list) {
    const cal = typeof c.gcal_calendar_id === "string" && c.gcal_calendar_id ? c.gcal_calendar_id : "";
    if (!cal || calToCat.has(cal)) continue;
    calToCat.set(cal, c.id);
    catToCal.set(c.id, cal);
  }
  const def = list.find((c) => c.gcal_default && catToCal.has(c.id));
  return {
    /** היומנים שמסונכרנים (וכל השאר: לא נוגעים) */
    calendars: [...calToCat.keys()],
    catOfCal: (cal: string) => calToCat.get(cal),
    /** לאיזה יומן נכתב פריט בקטגוריה הזו. undefined = לא נכתב לגוגל */
    calOfCat: (cat: string) => catToCal.get(cat) ?? (def ? catToCal.get(def.id) : undefined),
  };
}

/**
 * ברירת המחדל אחרי החיבור: יומן ← קטגוריה.
 * "רבר הפקה" = היומן הראשי של החשבון (שם רשומים משימות, שיחות וימי החתונות "אירוע X ו-Y"). בגוגל השם שלו הוא בדרך כלל כתובת המייל,
 * לכן: יומן בשם "רבר הפקה" אם יש (עדיפות לראשי), ואחרת היומן הראשי. שלושת יומני הפגישות לפי השם. כל השאר (אישי, ימי הולדת, חגים): לא נוגעים.
 */
export function defaultCalMapping(cals: { id: string; summary: string; access: string; primary?: boolean }[]): Record<string, string> {
  const writable = cals.filter((c) => c.access === "owner"); // ההרשאה events.owned: רק יומנים בבעלות החשבון
  const mapping: Record<string, string> = {};
  const byName = writable.filter((c) => suggestCat(c.summary) === "event").sort((a, b) => Number(!!b.primary) - Number(!!a.primary))[0];
  const eventCal = byName ?? writable.find((c) => c.primary);
  if (eventCal) mapping[eventCal.id] = "event";
  const taken = new Set(["event"]);
  for (const c of writable) {
    if (mapping[c.id]) continue;
    const cat = suggestCat(c.summary);
    if (cat && !taken.has(cat)) (mapping[c.id] = cat), taken.add(cat);
  }
  return mapping;
}

/** ביומן "רבר הפקה": כותרת שמתחילה ב"אירוע " = יום חתונה שנרשם ידנית (המערכת לא דורסת אותו) */
export const isEventTitle = (t: unknown) => /^\s*אירוע\s/.test(String(t ?? ""));

/** ✅ / ❌ בסוף הכותרת = בוצע / בוטל. לתצוגה בלבד: הכותרת עצמה נשמרת כמו שהיא */
export function titleStatus(t: unknown): { title: string; status?: "done" | "cancelled" } {
  const s = String(t ?? "");
  const m = s.match(/^([\s\S]*?)\s*(✅|✔️|✔|❌|✖️)\s*$/u);
  if (!m) return { title: s };
  return { title: m[1] || s, status: m[2] === "❌" || m[2] === "✖️" ? "cancelled" : "done" };
}

/** "אירוע שירה ו-עידו" ↔ ליד "שירה ועידו": אותו יום + שם משותף (בלי ו' החיבור, מקפים ותווים) */
const nameTokens = (s: string) =>
  String(s ?? "")
    .replace(/^\s*אירוע\s+/, "")
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^ו(?=\p{L}{2,})/u, ""))
    .filter((w) => w.length >= 2 && !["חתונה", "אירוע", "בר", "בת", "מצווה"].includes(w));
export function sameWedding(title: unknown, leadName: unknown): boolean {
  if (!isEventTitle(title)) return false;
  const a = new Set(nameTokens(String(title)));
  return nameTokens(String(leadName ?? "")).some((w) => a.has(w));
}

/**
 * משימת צוות עם תאריך יעד ביומן (החלטת אלמוג): קטגוריה "משימות", יום שלם בתאריך היעד.
 * משימה שבוצעה לא מוצגת ביומן, ובגוגל נמחקת: היומן מראה רק מה שעוד צריך לעשות.
 * אותו כלל במסך (src/lib/agenda.ts) ובסנכרון (rever-gcal)
 */
export const TASKS_CAT = "tasks";
/**
 * פגישות (נספרות ב"X פגישות" / "פגישות היום" במסך היום, ובמקרא היומן): כל קטגוריית פגישה —
 * לקוח חדש, לקוח קיים (סבב אולמות), לקוח & ספק, ופגישה כללית. מקום אחד לכל המערכת.
 * לא נספרים: משימות, פולואפ, ימי אירוע, ופריט "משימה: …" (משימת צוות ביומן).
 */
export const MEETING_CATS = ["new_client", "existing_client", "supplier_client", "meeting"];
/** שם קצר לצ'יפ (השם המלא / הצבע: מהקטגוריה בהגדרות) */
export const MEETING_SHORT: Record<string, string> = { new_client: "לקוח חדש", existing_client: "לקוח קיים", supplier_client: "לקוח & ספק", meeting: "כללית" };
/**
 * מה נספר ב"X פגישות" במסך היום (אפיון ב1, 14.12): רק פגישה עם לקוח חדש ("new_client", וב-Rever היומן "meeting" = "פגישה עם לקוח חדש")
 * ופגישה שלנו עם לקוח קיים / סבב לוקיישנים. לא "פגישת לקוח & ספק", לא משימות, פולואפ וימי אירוע. המקרא והיומן: עדיין MEETING_CATS
 */
export const COUNTED_MEETING_CATS = ["new_client", "meeting", "existing_client"];
/** כמה פגישות: סה"כ ולפי קטגוריה (לפי הסדר של COUNTED_MEETING_CATS, רק מה שיש) */
export function countMeetings(items: { cat?: string; title?: string }[]): { total: number; by: { id: string; n: number }[] } {
  const list = items.filter((a) => !/^\s*משימה\s*:/.test(a.title ?? ""));
  const by = COUNTED_MEETING_CATS.map((id) => ({ id, n: list.filter((a) => a.cat === id).length })).filter((x) => x.n > 0);
  return { total: by.reduce((s, x) => s + x.n, 0), by };
}
/** @deprecated השם הישן (11.12): עכשיו סופר כל קטגוריית פגישה */
export const countClientMeetings = countMeetings;
export const CLIENT_MEETING_SHORT = MEETING_SHORT;
/** משימה פתוחה עם תאריך יעד. משימת זוג (who = couple, מתבנית האירוע) לא ביומן: הזוג עושה, ההפקה עוקבת בכרטיס */
export const taskOnCalendar = (t: { due?: unknown; status?: unknown; title?: unknown; who?: unknown }) =>
  typeof t.due === "string" && /^\d{4}-\d{2}-\d{2}/.test(t.due) && t.status !== "done" && t.who !== "couple" && !!String(t.title ?? "").trim();
export const taskCalTitle = (title: unknown) => "משימה: " + String(title ?? "").trim().slice(0, 200);
