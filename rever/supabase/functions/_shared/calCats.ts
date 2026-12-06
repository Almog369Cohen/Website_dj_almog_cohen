/**
 * קטגוריות היומן ↔ צבעי Google Calendar. משותף: מסך היומן (src/lib/agenda.ts) והסנכרון (rever-gcal).
 * gcal_color_id: מזהה הצבע של אירוע בגוגל ("1".."11"), או "default" = אירוע בלי צבע (צבע ברירת המחדל של היומן).
 */
export const GCAL_COLORS: { id: string; name: string; hex: string }[] = [
  { id: "1", name: "לבנדר", hex: "#7986cb" },
  { id: "2", name: "מרווה", hex: "#33b679" },
  { id: "3", name: "ענבים", hex: "#8e24aa" },
  { id: "4", name: "פלמינגו", hex: "#e67c73" },
  { id: "5", name: "בננה", hex: "#f6bf26" },
  { id: "6", name: "מנדרינה", hex: "#f4511e" },
  { id: "7", name: "טווס", hex: "#039be5" },
  { id: "8", name: "גרפיט", hex: "#616161" },
  { id: "9", name: "אוכמניות", hex: "#3f51b5" },
  { id: "10", name: "בזיליקום", hex: "#0b8043" },
  { id: "11", name: "עגבנייה", hex: "#d50000" },
];
export const validGcalColor = (v: unknown) => (typeof v === "string" && (v === "default" || GCAL_COLORS.some((c) => c.id === v)) ? v : undefined);

/** הקטגוריות של רבר (כמו הצבעים שהם כבר משתמשים בהם בגוגל). מתווספות כשעוד לא נשמרו קטגוריות. המיפוי לצבע: בהגדרות */
export const DEFAULT_EXTRA_CATS = [
  { id: "tasks", label: "משימות", color: "teal" },
  { id: "new_client", label: "פגישה עם לקוח חדש", color: "violet" },
  { id: "supplier_client", label: "פגישה של ספק עם לקוח", color: "blue" },
  { id: "existing_client", label: "פגישה שלנו עם לקוח קיים / סבב לוקיישנים", color: "gold" },
];

/** מהגדרות: מזהה קטגוריה ← צבע בגוגל, ולהפך (לסנכרון) */
export function gcalColorMap(calendarCatsJson?: string) {
  let list: { id?: unknown; gcal_color_id?: unknown }[] = [];
  try {
    const x = JSON.parse(calendarCatsJson || "[]");
    if (Array.isArray(x)) list = x;
  } catch {
    /* ריק */
  }
  const toColor = new Map<string, string>();
  const toCat = new Map<string, string>();
  for (const c of list) {
    const id = typeof c?.id === "string" ? c.id : "";
    const color = validGcalColor(c?.gcal_color_id);
    if (!id || !color) continue;
    toColor.set(id, color);
    if (!toCat.has(color)) toCat.set(color, id);
  }
  return {
    /** צבע אירוע בגוגל לקטגוריה (undefined = בלי צבע) */
    colorOf: (cat: string) => (toColor.get(cat) && toColor.get(cat) !== "default" ? toColor.get(cat) : undefined),
    /** קטגוריה לצבע אירוע מגוגל. בלי צבע = הקטגוריה שסומנה "ברירת מחדל", אחרת "פגישה" */
    catOf: (colorId?: string) => (colorId && toCat.get(colorId)) || toCat.get("default") || "meeting",
  };
}
