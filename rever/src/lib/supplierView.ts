/**
 * ספקים בדף הזוג: 4 תצוגות לבחירה (כרטיסים / רשימה / ציר זמן / תחומים).
 * מנהל (גל / ליאל) בוחר לכל אירוע (event_plans.supplier_layout), עם ברירת מחדל בהגדרות (settings.supplier_layout).
 * השרת מקבל שינוי רק ממנהל (Code.gs upsert_, ובמקביל src/lib/server/access.ts).
 * פונקציות טהורות: הדף, התצוגה המקדימה בכרטיס והבדיקות משתמשים באותו קוד.
 */
import type { ClientSupplier, ClientView } from "./portal";
import { SUPPLIER_CATEGORIES } from "./types";

export type SupplierLayout = "cards" | "list" | "timeline" | "domains";
export const SUPPLIER_LAYOUTS: { id: SupplierLayout; label: string; hint: string }[] = [
  { id: "cards", label: "כרטיסים", hint: "רשת של 2 בשורה, לחיצה פותחת פרטים" },
  { id: "list", label: "רשימה", hint: "כמו אנשי קשר, לחיצה פותחת חלונית" },
  { id: "timeline", label: "ציר זמן", hint: "מי מגיע מתי ביום האירוע" },
  { id: "domains", label: "לפי תחומים", hint: "מקובץ לפי תחום, עם \"X מתוך Y סגורים\"" },
];
/** בלי בחירה לאירוע ובלי ברירת מחדל בהגדרות. חייב להתאים ל-SUP_LAYOUT_DEFAULT ב-Code.gs */
export const DEFAULT_SUPPLIER_LAYOUT: SupplierLayout = "cards";

export const isSupplierLayout = (x: unknown): x is SupplierLayout => SUPPLIER_LAYOUTS.some((l) => l.id === x);
/** האירוע קובע; אחרת ברירת המחדל בהגדרות; אחרת "כרטיסים". חייב להתאים ל-supplierLayout_ ב-Code.gs */
export const resolveLayout = (plan: unknown, settings: unknown): SupplierLayout =>
  isSupplierLayout(plan) ? plan : isSupplierLayout(settings) ? settings : DEFAULT_SUPPLIER_LAYOUT;

/** "9:5" / "09:30" → "09:05" / "09:30". לא שעה תקינה = undefined. חייב להתאים ל-hhmm_ ב-Code.gs */
export function hhmm(raw: unknown): string | undefined {
  const m = String(raw ?? "").trim().match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (!m) return undefined;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}

/* ───── תחומים ───── */

export type Area = "music" | "photo" | "design" | "food" | "look" | "logistics" | "other";
export const AREAS: { id: Area; label: string; icon: string }[] = [
  { id: "music", label: "מוזיקה ובידור", icon: "🎶" },
  { id: "photo", label: "צילום", icon: "📸" },
  { id: "design", label: "עיצוב", icon: "💐" },
  { id: "food", label: "אוכל ושתייה", icon: "🍽️" },
  { id: "look", label: "מראה", icon: "💄" },
  { id: "logistics", label: "לוגיסטיקה", icon: "🚐" },
  { id: "other", label: "אחר", icon: "🤝" },
];
/** קטגוריית ספק → תחום. "אחר": לפי מילים בשם / במה שכולל */
const BY_CAT: Record<string, Area> = { dj: "music", attraction: "music", light: "music", photo: "photo", video: "photo", design: "design", flowers: "design", catering: "food", makeup: "look", venue: "logistics", transport: "logistics" };
const WORDS: [Area, RegExp][] = [
  ["look", /איפור|מאפר|שיער|תסרוק|שמל|חליפ|כלות|סטייל|ציפורני|makeup|hair/i],
  ["food", /בר |ברמן|אלכוהול|קינוח|עוגה|עוגות|קייטר|שף|יין|קפה|מתוק/i],
  ["music", /להקה|זמר|נגן|כנר|סקסופון|מתופף|תופים|קוסם|רקדנ|מוזיק|dj|די ג'י/i],
  ["photo", /צלם|צילום|וידאו|מגנט|רחפן|סטילס/i],
  ["design", /עיצוב|מעצב|פרחים|זר |זרי|הדפס|הזמנות|שלט/i],
  ["logistics", /הסע|אוטובוס|שאטל|חניה|אבטח|שירותים|גנרטור|השכר|ציוד|רב |רבנות|הפקה|מקום|אולם|גן אירועים/i],
];
export function supplierArea(s: Pick<ClientSupplier, "cat" | "name" | "includes">): Area {
  const byCat = BY_CAT[s.cat ?? ""];
  if (byCat) return byCat;
  // קודם לפי השם ("מירב איפור"), ורק אחר כך לפי מה שכולל
  return WORDS.find(([, re]) => re.test(s.name))?.[0] ?? WORDS.find(([, re]) => re.test(s.includes ?? ""))?.[0] ?? "other";
}

/** ספק בדף הזוג, עם האייקון של הקטגוריה שלו */
export type FlatSupplier = ClientSupplier & { icon: string; catLabel: string };

/** הרשימה השטוחה (לפי סדר הקטגוריות, סגורים קודם בכל קטגוריה) */
export function flatSuppliers(groups: ClientView["suppliers"]): FlatSupplier[] {
  // "אחר" עם תחום מזוהה (איפור, הסעות…): האייקון של התחום
  return (groups ?? []).flatMap((g) =>
    g.items.map((it) => {
      const area = it.cat === "other" ? AREAS.find((a) => a.id === supplierArea(it)) : undefined;
      return { ...it, icon: area?.icon ?? SUPPLIER_CATEGORIES.find((c) => c.id === it.cat)?.icon ?? g.icon, catLabel: area && area.id !== "other" ? area.label : g.category };
    }),
  );
}

export function groupByArea(items: FlatSupplier[]) {
  return AREAS.map((a) => {
    const list = items.filter((i) => supplierArea(i) === a.id);
    return { ...a, items: list, closed: list.filter((i) => i.closed).length, total: list.length };
  }).filter((g) => g.total);
}

/** דקות מתחילת היום של האירוע: לפני 06:00 = אחרי חצות (כמו timeKey_ בלו"ז) */
const dayMinutes = (t: string) => {
  const h = Number(t.slice(0, 2)), m = Number(t.slice(3, 5));
  return (h < 6 ? h + 24 : h) * 60 + m;
};
/** ציר זמן: לפי שעת הגעה (אחרי חצות בסוף; באותה שעה לפי הסדר), ובלי שעה בסוף */
export function timelineOrder(items: FlatSupplier[]) {
  const timed = items.map((it, i) => ({ it, i, t: hhmm(it.time) })).filter((x) => x.t);
  timed.sort((a, b) => dayMinutes(a.t!) - dayMinutes(b.t!) || a.i - b.i);
  return { timed: timed.map((x) => ({ ...x.it, time: x.t })), untimed: items.filter((it) => !hhmm(it.time)) };
}

/** תיאור קצר: השורה הראשונה של "מה כולל" */
export function shortDesc(includes?: string, max = 60) {
  const first = String(includes ?? "").split(/\r?\n|[•·|]|\. /)[0].trim();
  return first.length > max ? first.slice(0, max - 1).trimEnd() + "…" : first;
}
