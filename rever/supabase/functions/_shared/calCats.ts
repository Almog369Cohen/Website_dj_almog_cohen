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
  { id: "tasks", label: "משימות", color: "teal" },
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
