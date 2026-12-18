/**
 * קטלוג הספקים (/suppliers): סינון, מיון, ספירת אירועים לכל ספק, "פנוי בתאריך", כפולים ואיחוד.
 * פונקציות טהורות: הדף, הדמו (LocalRepo) והבדיקות (tests/suppliers-catalog.test.ts) משתמשים באותו קוד.
 * האיחוד בשרת רץ ב-Code.gs (supplierMerge_ / supplierUnmerge_) ו-mergeSuppliers כאן חייב להחזיר אותה תוצאה (בדיקת השוואה).
 */
import type { CatalogSupplier, DB, EventPlan, Lead, MoneyItem, Supplier } from "./types";
import { SUPPLIER_CATEGORIES } from "./types";
import { categoryId, instagramHandle, isSame } from "./catalog";
import { applyFilters, type FilterDef, type FilterState } from "./filters";

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
/** טלפון להשוואה: 9 הספרות האחרונות (050-1234567 = +972501234567) */
export const phoneKey = (p?: string) => {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : "";
};

/** הצ'יפים בראש הקטלוג, בסדר שאלמוג ביקש. סוג שלא ברשימה (ישן) מופיע לפני "אחר" */
export const CATALOG_TYPE_ORDER = ["dj", "photo", "video", "design", "flowers", "catering", "venue", "makeup", "transport", "light", "attraction", "other"];
export const catalogTypes = () => CATALOG_TYPE_ORDER.map((id) => SUPPLIER_CATEGORIES.find((c) => c.id === id)!).filter(Boolean);
export const typeOf = (id?: string) => SUPPLIER_CATEGORIES.find((c) => c.id === id) ?? SUPPLIER_CATEGORIES.find((c) => c.id === "other")!;

/** ספק שאוחד לתוך אחר: לא מופיע בקטלוג (רק ב"אוחדו", לביטול) */
export const isMerged = (s: Pick<CatalogSupplier, "merged_into">) => !!s.merged_into;

/* ───── אירועים לכל ספק ───── */

export interface SupplierStats {
  /** אירועים בעונה (השנה הנוכחית) */
  season: number;
  total: number;
  /** תאריכי האירועים שהספק משובץ בהם */
  dates: Set<string>;
  last?: string;
}
const EMPTY: SupplierStats = { season: 0, total: 0, dates: new Set() };
export const seasonOf = (today: string) => ({ from: today.slice(0, 4) + "-01-01", to: today.slice(0, 4) + "-12-31" });
const parseList = <X>(s: unknown): X[] => {
  try {
    const v = typeof s === "string" ? JSON.parse(s || "[]") : s;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
/** ליד שהאירוע שלו "חי": לא בוטל, לא בארכיון / בסל */
const liveLead = (l: Lead) => l.status !== "lost" && !l.archived_at && !(l as { deleted_at?: string }).deleted_at;

/**
 * מכל כרטיסי האירוע: לכל ספק בקטלוג, באילו אירועים הוא ברשימת הספקים (event_plans.suppliers).
 * חיבור לפי supplier_id, ובשורות ישנות בלי מזהה לפי שם וקטגוריה (כמו isSame). פעם אחת לכל הקטלוג: O(אירועים × ספקים באירוע).
 */
export function eventStats(db: Pick<DB, "leads" | "event_plans">, catalog: CatalogSupplier[], today: string): Map<string, SupplierStats> {
  const out = new Map<string, SupplierStats>();
  const byId = new Map(catalog.map((s) => [s.id, s]));
  const byName = new Map<string, CatalogSupplier>();
  for (const s of catalog) if (!isMerged(s)) byName.set(norm(s.name) + "|" + s.category, s);
  const leads = new Map(db.leads.map((l) => [l.id, l]));
  const { from, to } = seasonOf(today);
  for (const plan of db.event_plans) {
    const lead = leads.get(plan.id);
    if (!lead || !liveLead(lead)) continue;
    const seen = new Set<string>();
    for (const x of parseList<Supplier>(plan.suppliers)) {
      if (!x || typeof x !== "object") continue;
      const s = x.supplier_id ? byId.get(x.supplier_id) : byName.get(norm(x.name) + "|" + (x.category ?? "other"));
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      const st = out.get(s.id) ?? { season: 0, total: 0, dates: new Set<string>() };
      st.total++;
      const d = lead.event_date;
      if (d) {
        st.dates.add(d);
        if (d >= from && d <= to) st.season++;
        if (!st.last || d > st.last) st.last = d;
      }
      out.set(s.id, st);
    }
  }
  return out;
}
export const statsOf = (m: Map<string, SupplierStats>, id: string) => m.get(id) ?? EMPTY;
/** פנוי בתאריך: לא משובץ לאירוע (שלא בוטל) באותו יום */
export const availableOn = (m: Map<string, SupplierStats>, id: string, date: string) => !statsOf(m, id).dates.has(date);

/* ───── מחיר ───── */

const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
/** "₪5,000–8,000" / "מ-₪5,000" / "עד ₪8,000" / "₪6,000". בלי מחיר = "" */
export function priceText(s: Pick<CatalogSupplier, "price_min" | "price_max">): string {
  const a = num(s.price_min), b = num(s.price_max);
  const f = (n: number) => n.toLocaleString("he-IL");
  if (a !== undefined && b !== undefined) return a === b ? `₪${f(a)}` : `₪${f(Math.min(a, b))}–${f(Math.max(a, b))}`;
  if (a !== undefined) return `מ-₪${f(a)}`;
  if (b !== undefined) return `עד ₪${f(b)}`;
  return "";
}
/** למיון ולסינון: הנמוך מהשניים (אין = undefined) */
export const priceLow = (s: Pick<CatalogSupplier, "price_min" | "price_max">) => num(s.price_min) ?? num(s.price_max);
/** אולם: פרטים נוספים מהגיליון ("אולמות"). שמור כ-JSON בעמודה venue_info */
export interface VenueInfo { sound_light?: string; bar?: string; extras?: string; free_dates?: string; sales_link?: string }
export const VENUE_INFO_FIELDS: { k: keyof VenueInfo; label: string }[] = [
  { k: "sound_light", label: "הגברה ותאורה" },
  { k: "bar", label: "בר מזיגה" },
  { k: "extras", label: "מה כלול בנוסף" },
  { k: "free_dates", label: "תאריכים פנויים" },
  { k: "sales_link", label: "לינק למנהל מכירות" },
];
/** רשימות הבחירה בגיליון האולמות */
export const VENUE_REGIONS = ["צפון", "דרום", "מרכז (רחובות עד הרצליה)", "צפון השרון", "השרון", "ירושלים\\מזרח"];
export const VENUE_TYPES = ["אולם", "אולם וגן", "לוקיישן פתוח", "לוקיישן", "אחר"];
export function parseVenueInfo(v: unknown): VenueInfo {
  if (!v) return {};
  try {
    const o = typeof v === "string" ? JSON.parse(v) : v;
    return o && typeof o === "object" ? (o as VenueInfo) : {};
  } catch {
    return {};
  }
}
export function sanitizeVenueInfo(o: VenueInfo): VenueInfo {
  const out: VenueInfo = {};
  for (const { k } of VENUE_INFO_FIELDS) {
    const s = String(o[k] ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (s) out[k] = s;
  }
  return out;
}
/** רווח לרבר (לשונית "ספקים" בתבנית: מחירון לקוח פחות מחירון REVER). מהמחיר הנמוך ללקוח. בלי שני המספרים = "" */
export function profitText(s: Pick<CatalogSupplier, "price_min" | "price_max" | "rever_price">): string {
  const c = priceLow(s), r = num(s.rever_price);
  if (c === undefined || r === undefined) return "";
  const p = c - r;
  return (p < 0 ? "-" : "") + "₪" + Math.abs(Math.round(p)).toLocaleString("en-US");
}
const priceHigh = (s: Pick<CatalogSupplier, "price_min" | "price_max">) => num(s.price_max) ?? num(s.price_min);

/* ───── סינון ומיון ───── */

export type CatalogSort = "name" | "events" | "price" | "recent";
export const SORTS: { id: CatalogSort; label: string }[] = [
  { id: "name", label: "שם (א–ת)" },
  { id: "events", label: "הכי הרבה אירועים" },
  { id: "price", label: "מחיר (נמוך ← גבוה)" },
  { id: "recent", label: "נוספו לאחרונה" },
];
/* ───── סינון: על בסיס FilterBar המשותף (src/lib/filters.ts) ─────
 * שדות (כמה ערכים באותו שדה = או, בין שדות = וגם): סוג (צ'יפים מהירים), אזור, טווח מחיר (רצועות; רק עם הרשאת מחירים),
 * "עבדנו השנה", "גם לא עובדים איתם". "פנוי בתאריך" (avail) נשמר באותו מצב, כדי שייספר וינוקה ב"נקה הכל", אבל מוחל כאן (catalogBase).
 */
export const AVAIL_KEY = "avail";
export const OFF_KEY = "off";
/** רצועות מחיר: ספק עובר כשהטווח שלו (מ–עד) נוגע ברצועה */
export const PRICE_BANDS: { value: string; label: string; from: number; to: number }[] = [
  { value: "p0", label: "עד ₪3,000", from: 0, to: 3000 },
  { value: "p3", label: "₪3,000–6,000", from: 3000, to: 6000 },
  { value: "p6", label: "₪6,000–10,000", from: 6000, to: 10000 },
  { value: "p10", label: "מעל ₪10,000", from: 10000, to: Infinity },
];
export function priceBands(s: Pick<CatalogSupplier, "price_min" | "price_max">): string[] {
  const lo = priceLow(s), hi = priceHigh(s);
  if (lo === undefined || hi === undefined) return [];
  const a = Math.min(lo, hi), b = Math.max(lo, hi);
  return PRICE_BANDS.filter((x) => a < x.to && b >= x.from).map((x) => x.value);
}

/** השדות של הקטלוג ל-FilterBar. מחיר: רק למי שרואה מחירים */
export function supplierFilterDefs(stats: Map<string, SupplierStats>, opts: { prices: boolean; regions: string[] }): FilterDef<CatalogSupplier>[] {
  const defs: FilterDef<CatalogSupplier>[] = [
    { key: "type", label: "סוג", kind: "multi", get: (s) => (CATALOG_TYPE_ORDER.includes(s.category) ? s.category : "other"), options: catalogTypes().map((t) => ({ value: t.id, label: `${t.icon} ${t.label}` })) },
    { key: "region", label: "📍 אזור", kind: "multi", get: (s) => String(s.region ?? "").trim(), options: opts.regions.map((r) => ({ value: r, label: r })) },
  ];
  if (opts.prices) defs.push({ key: "price", label: "💰 טווח מחיר", kind: "multi", get: priceBands, options: PRICE_BANDS.map(({ value, label }) => ({ value, label })) });
  defs.push({ key: "year", label: "עבדנו איתו השנה", kind: "bool", get: (s) => statsOf(stats, s.id).season > 0 });
  // "גם לא עובדים איתם": מרחיב את הרשימה (catalogBase), לא מצמצם. כאן רק כדי שיופיע בלוח ובתגיות
  defs.push({ key: OFF_KEY, label: "גם ספקים שלא עובדים איתם", kind: "bool", get: () => true });
  return defs;
}
/** "פנוי": טווח (from..to; יום אחד = from בלבד). ספק פנוי כשאין לו אירוע (שלא בוטל) באף יום בטווח */
export interface AvailRange { from: string; to: string; preset?: "week" | "month" }
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** today: לזיהוי "השבוע" / "החודש" (נשמר רק from / to במצב הסינון) */
export const availOf = (s: FilterState, today?: string): AvailRange | undefined => {
  const v = s[AVAIL_KEY] as { from?: unknown; to?: unknown } | undefined;
  if (!v || typeof v !== "object" || Array.isArray(v) || typeof v.from !== "string" || !ISO.test(v.from)) return undefined;
  const to = typeof v.to === "string" && ISO.test(v.to) && v.to >= v.from ? v.to : v.from;
  const r: AvailRange = { from: v.from, to };
  if (today) for (const p of ["week", "month"] as const) { const x = availPreset(p, today); if (x.from === r.from && x.to === r.to && r.from !== r.to) return { ...r, preset: p }; }
  return r;
};
/** צ'יפים: השבוע (היום + 6 ימים), החודש (מהיום עד סוף החודש) */
export function availPreset(preset: "week" | "month", today: string): AvailRange {
  const d = new Date(today + "T12:00:00Z");
  const end = preset === "week" ? new Date(d.getTime() + 6 * 864e5) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12));
  return { from: today, to: end.toISOString().slice(0, 10), preset };
}
export const availableIn = (m: Map<string, SupplierStats>, id: string, r: AvailRange) => {
  if (r.from === r.to) return availableOn(m, id, r.from);
  for (const d of statsOf(m, id).dates) if (d >= r.from && d <= r.to) return false;
  return true;
};
/** תווית: "השבוע" / "החודש" / "29.12" / "29.12–31.12" */
export const availLabel = (r: AvailRange) => {
  const dm = (x: string) => `${Number(x.slice(8, 10))}.${Number(x.slice(5, 7))}`;
  return r.preset === "week" ? "השבוע" : r.preset === "month" ? "החודש" : r.from === r.to ? `ב-${dm(r.from)}` : `${dm(r.from)}–${dm(r.to)}`;
};

/** הבסיס לפני שדות ה-FilterBar: בלי מאוחדים, פעילים (או גם לא פעילים), חיפוש, ופנוי בתאריך */
export function catalogBase(list: CatalogSupplier[], q: string, s: FilterState, stats: Map<string, SupplierStats>): CatalogSupplier[] {
  const date = availOf(s), off = s[OFF_KEY] === true;
  return list.filter((x) => !isMerged(x) && (off || x.active) && (!date || availableIn(stats, x.id, date)) && (!q.trim() || matchesQuery(x, q)));
}

/** כל הסינון (בסיס + שדות). הדף והבדיקות משתמשים באותה פונקציה */
export function filterSuppliers(list: CatalogSupplier[], q: string, s: FilterState, stats: Map<string, SupplierStats>, opts: { prices: boolean }): CatalogSupplier[] {
  const defs = supplierFilterDefs(stats, { prices: opts.prices, regions: regionsOf(list) });
  return applyFilters(catalogBase(list, q, s, stats), defs, s);
}

/** טקסט לחיפוש: שם, איש קשר, טלפון (ספרות בלבד, גם בלי מקפים), אינסטגרם, הערות, אזור */
export const searchText = (s: CatalogSupplier) =>
  norm([s.name, s.contact_name, s.instagram, s.notes, s.region, s.includes].filter(Boolean).join(" ")) + " " + String(s.phone ?? "").replace(/\D/g, "");

export function matchesQuery(s: CatalogSupplier, q: string, text = searchText(s)) {
  const words = norm(q).replace(/^@/, "").split(" ").filter(Boolean);
  return words.every((w) => {
    const digits = w.replace(/\D/g, "");
    // מספר טלפון עם מקפים / רווחים: לפי הספרות
    if (digits.length >= 3 && digits.length >= w.replace(/[-\s()+]/g, "").length) return text.includes(digits.replace(/^972/, "").replace(/^0/, "")) || text.includes(digits);
    return text.includes(w.replace(/^@/, ""));
  });
}

export function sortSuppliers(list: CatalogSupplier[], sort: CatalogSort, stats: Map<string, SupplierStats>, opts: { prices: boolean }): CatalogSupplier[] {
  const byName = (a: CatalogSupplier, b: CatalogSupplier) => a.name.localeCompare(b.name, "he");
  const out = [...list];
  if (sort === "events") return out.sort((a, b) => statsOf(stats, b.id).season - statsOf(stats, a.id).season || statsOf(stats, b.id).total - statsOf(stats, a.id).total || byName(a, b));
  if (sort === "price" && opts.prices)
    return out.sort((a, b) => {
      const x = priceLow(a), y = priceLow(b);
      if (x === undefined || y === undefined) return x === y ? byName(a, b) : x === undefined ? 1 : -1; // בלי מחיר בסוף
      return x - y || byName(a, b);
    });
  // נוספו לאחרונה: לפי created_at; ספק ישן בלי תאריך בסוף
  if (sort === "recent") return out.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "") || byName(a, b));
  return out.sort(byName);
}

/** ספירה לכל סוג (לצ'יפים), אחרי כל הסינונים חוץ מהסוג */
export function countByType(list: CatalogSupplier[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of list) out[s.category] = (out[s.category] ?? 0) + 1;
  return out;
}
/** האזורים שמופיעים בקטלוג (לסינון), לפי שכיחות */
export function regionsOf(list: CatalogSupplier[]): string[] {
  const c = new Map<string, { label: string; n: number }>();
  for (const s of list) {
    const r = String(s.region ?? "").trim();
    if (!r || isMerged(s)) continue;
    const k = norm(r);
    const cur = c.get(k);
    c.set(k, { label: cur?.label ?? r, n: (cur?.n ?? 0) + 1 });
  }
  return [...c.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, "he")).map((x) => x.label);
}
/** קיבוץ לפי סוג (בסדר הצ'יפים). סוג לא מוכר = "אחר" */
export function groupByType(list: CatalogSupplier[]) {
  const known = new Set(CATALOG_TYPE_ORDER);
  return catalogTypes()
    .map((t) => ({ ...t, items: list.filter((s) => (known.has(s.category) ? s.category : "other") === t.id) }))
    .filter((g) => g.items.length);
}

/* ───── העדפות תצוגה (לכל עובד, במכשיר) ───── */

export type CatalogView = "cards" | "table";
export interface CatalogPrefs {
  view: CatalogView;
  /** העובד בחר תצוגה בעצמו (אחרת: טבלה ב-1440+ כשיש יותר מ-20 ספקים) */
  viewSet: boolean;
  group: boolean;
  sort: CatalogSort;
  /** מיון בטבלה לפי עמודה (גובר על sort כשמוגדר) */
  col: { key: string; dir: 1 | -1 } | null;
  widths: Record<string, number>;
}
export const DEFAULT_PREFS: CatalogPrefs = { view: "cards", viewSet: false, group: true, sort: "name", col: null, widths: {} };
export const TABLE_COLS = ["name", "category", "contact", "phone", "instagram", "region", "price", "events", "status", "notes"] as const;
export function sanitizeCatalogPrefs(raw: unknown): CatalogPrefs {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const col = o.col as { key?: unknown; dir?: unknown } | null | undefined;
  const widths: Record<string, number> = {};
  if (o.widths && typeof o.widths === "object")
    for (const [k, v] of Object.entries(o.widths as Record<string, unknown>)) if ((TABLE_COLS as readonly string[]).includes(k) && Number.isFinite(Number(v))) widths[k] = Math.round(Math.min(600, Math.max(70, Number(v))));
  return {
    view: o.view === "table" ? "table" : "cards",
    viewSet: o.viewSet === true,
    group: o.group !== false,
    sort: SORTS.some((s) => s.id === o.sort) ? (o.sort as CatalogSort) : "name",
    col: col && typeof col.key === "string" && (TABLE_COLS as readonly string[]).includes(col.key) && (col.dir === 1 || col.dir === -1) ? { key: col.key, dir: col.dir } : null,
    widths,
  };
}

/** מיון לפי עמודה בטבלה (לחיצה על כותרת): ריקים בסוף */
export function sortByColumn(list: CatalogSupplier[], key: string, dir: 1 | -1, stats: Map<string, SupplierStats>): CatalogSupplier[] {
  const label = (s: CatalogSupplier) => typeOf(s.category).label;
  const val = (s: CatalogSupplier): string | number | undefined => {
    switch (key) {
      case "category": return label(s);
      case "contact": return s.contact_name || undefined;
      case "includes": return s.includes || undefined;
      case "link": return s.social_url || s.instagram || undefined;
      case "phone": return phoneKey(s.phone) || undefined;
      case "instagram": return s.instagram || undefined;
      case "region": return s.region || undefined;
      case "price": return priceLow(s);
      case "events": return statsOf(stats, s.id).season;
      case "status": return s.active ? 0 : 1;
      case "notes": return s.notes || undefined;
      default: return s.name;
    }
  };
  return [...list].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x === undefined || y === undefined) return x === y ? a.name.localeCompare(b.name, "he") : x === undefined ? 1 : -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "he");
    return c * dir || a.name.localeCompare(b.name, "he");
  });
}

/* ───── כפולים ───── */

/** "קיים כבר: X": אותו טלפון או אותו אינסטגרם (בלי הספק עצמו ובלי מאוחדים) */
export function findDuplicates(draft: Pick<CatalogSupplier, "id" | "phone" | "instagram">, list: CatalogSupplier[]): { s: CatalogSupplier; by: "phone" | "instagram" }[] {
  const pk = phoneKey(draft.phone), ig = instagramHandle(draft.instagram)?.toLowerCase();
  if (!pk && !ig) return [];
  const out: { s: CatalogSupplier; by: "phone" | "instagram" }[] = [];
  for (const s of list) {
    if (s.id === draft.id || isMerged(s)) continue;
    if (pk && phoneKey(s.phone) === pk) out.push({ s, by: "phone" });
    else if (ig && s.instagram && s.instagram.toLowerCase() === ig) out.push({ s, by: "instagram" });
  }
  return out;
}
/** כל הזוגות הכפולים בקטלוג (למנהל: "איחוד ספקים") */
export function duplicatePairs(list: CatalogSupplier[]): [CatalogSupplier, CatalogSupplier, "phone" | "instagram"][] {
  const out: [CatalogSupplier, CatalogSupplier, "phone" | "instagram"][] = [];
  const live = list.filter((s) => !isMerged(s));
  const seen = new Set<string>();
  const add = (key: (s: CatalogSupplier) => string, by: "phone" | "instagram") => {
    const m = new Map<string, CatalogSupplier>();
    for (const s of live) {
      const k = key(s);
      if (!k) continue;
      const a = m.get(k);
      if (!a) m.set(k, s);
      else {
        const pair = [a.id, s.id].sort().join("|");
        if (!seen.has(pair)) seen.add(pair), out.push([a, s, by]);
      }
    }
  };
  add((s) => phoneKey(s.phone), "phone");
  add((s) => s.instagram?.toLowerCase() ?? "", "instagram");
  return out;
}

/* ───── הוספה לאירוע ───── */

/** "הוסף לאירוע" מהקטלוג: נכנס לספקי האירוע, "הזוג רואה" כבוי. כבר ברשימה = בלי שינוי */
export function addToEventSuppliers(list: Supplier[], s: CatalogSupplier, newId: string): { list: Supplier[]; added: boolean } {
  if (list.some((x) => isSame(x, s))) return { list, added: false };
  const role = typeOf(s.category).label;
  return { list: [...list, { id: newId, supplier_id: s.id, category: s.category, role, name: s.name, ...(s.phone ? { phone: s.phone } : {}), show_client: false }], added: true };
}

/* ───── טופס קצר ───── */

/** ספק חדש מהטופס הקצר: סוג, שם, טלפון (חובה: סוג ושם). אינסטגרם נקי, מחיר מספר */
export function cleanSupplier(f: CatalogSupplier): CatalogSupplier {
  const n = (v: unknown) => {
    const x = Number(String(v ?? "").replace(/[,₪\s]/g, ""));
    return String(v ?? "").trim() === "" || !Number.isFinite(x) || x < 0 ? undefined : Math.round(x);
  };
  const t = (v?: string, max = 500) => v?.trim().slice(0, max) || undefined;
  return {
    ...f,
    category: f.category || "other",
    name: f.name.trim().slice(0, 80),
    instagram: instagramHandle(f.instagram),
    phone: t(f.phone, 30),
    contact_name: t(f.contact_name, 80),
    region: t(f.region, 60),
    notes: t(f.notes),
    includes: t(f.includes, 300),
    price_min: n(f.price_min),
    price_max: n(f.price_max),
    rever_price: n(f.rever_price),
    location: t(f.location, 120),
    location_type: t(f.location_type, 40),
    capacity: t(f.capacity, 60),
    venue_info: f.venue_info ? JSON.stringify(sanitizeVenueInfo(parseVenueInfo(f.venue_info))) : undefined,
    price_per_head: n(f.price_per_head),
    commission: t(f.commission, 120),
    click_producer: t(f.click_producer, 120),
  };
}
export { categoryId };

/* ───── איחוד (דמו; בשרת: supplier_merge ב-Code.gs, אותה תוצאה) ───── */

/** שדות שממולאים בספק שנשאר מהספק שאוחד, אם ריקים אצלו */
export const MERGE_FILL = ["instagram", "phone", "contact_name", "region", "includes", "price_min", "price_max", "rever_price", "location", "location_type", "capacity", "venue_info", "price_per_head", "commission", "click_producer", "contract_url", "contract_note", "contract_until"] as const;
export interface MergeMoved {
  /** הספק שנשאר לפני האיחוד: רק השדות שהשתנו (ו-after: מה שנכתב, לביטול רק אם לא נערך מאז) */
  keep: Record<string, unknown>;
  after: Record<string, unknown>;
  /** ספקי אירוע: כרטיס → מזהי שורות → supplier_id הקודם ("" = לא היה) */
  plans: Record<string, Record<string, string>>;
  /** ספקים מוצעים: כרטיס → "r" (הוחלף) / "d" (הוסר, כי זה שנשאר כבר הוצע) */
  sug: Record<string, "r" | "d">;
  /** שורות כסף: ליד → מזהי שורות */
  money: Record<string, string[]>;
  files: string[];
  active: boolean;
}
const empty = (v: unknown) => v === undefined || v === null || v === "";

export interface MergeChanges {
  suppliers: Partial<CatalogSupplier>[];
  event_plans: { id: string; suppliers?: string; suggested_suppliers?: string }[];
  leads: { id: string; money_items: string }[];
  files: { id: string; supplier_id: string }[];
}

/**
 * איחוד: other נבלע ב-keep. ממלא שדות ריקים ב-keep (הערות של שניהם), מעביר את כל ההפניות (ספקי אירוע, מוצעים, שורות כסף, מסמכים),
 * ו-other נשאר כלא פעיל עם merged_into (אפשר לבטל עם unmergeSuppliers). מחזיר את השינויים (לכתיבה) או שגיאה.
 */
export function mergeSuppliers(db: Pick<DB, "suppliers" | "event_plans" | "leads" | "files">, keepId: string, otherId: string): { error: string } | { changes: MergeChanges } {
  const keep = db.suppliers.find((s) => s.id === keepId), other = db.suppliers.find((s) => s.id === otherId);
  if (!keep || !other || keepId === otherId) return { error: "הספק לא נמצא" };
  if (keep.merged_into || other.merged_into) return { error: "הספק כבר אוחד" };
  const moved: MergeMoved = { keep: {}, after: {}, plans: {}, sug: {}, money: {}, files: [], active: !!other.active };
  const k = keep as unknown as Record<string, unknown>, o = other as unknown as Record<string, unknown>;
  const upd: Record<string, unknown> = { id: keepId };
  for (const f of MERGE_FILL) if (empty(k[f]) && !empty(o[f])) (moved.keep[f] = k[f] ?? ""), (upd[f] = o[f]);
  if (!empty(o.notes) && norm(o.notes) !== norm(k.notes)) (moved.keep.notes = k.notes ?? ""), (upd.notes = empty(k.notes) ? o.notes : `${k.notes}\n---\n${o.notes}`);
  for (const f of Object.keys(moved.keep)) moved.after[f] = upd[f];
  const changes: MergeChanges = { suppliers: [], event_plans: [], leads: [], files: [] };
  for (const p of db.event_plans) {
    const row: { id: string; suppliers?: string; suggested_suppliers?: string } = { id: p.id };
    const list = parseList<Supplier>(p.suppliers);
    let hit = false;
    const next = list.map((x) => {
      if (!x || typeof x !== "object" || !isSame(x, other)) return x;
      hit = true;
      (moved.plans[p.id] ??= {})[x.id] = x.supplier_id ?? "";
      return { ...x, supplier_id: keepId };
    });
    if (hit) row.suppliers = JSON.stringify(next);
    const sug = parseList<unknown>(p.suggested_suppliers).filter((x): x is string => typeof x === "string");
    if (sug.includes(otherId)) {
      const had = sug.includes(keepId);
      moved.sug[p.id] = had ? "d" : "r";
      row.suggested_suppliers = JSON.stringify(had ? sug.filter((x) => x !== otherId) : sug.map((x) => (x === otherId ? keepId : x)));
    }
    if (row.suppliers !== undefined || row.suggested_suppliers !== undefined) changes.event_plans.push(row);
  }
  for (const l of db.leads) {
    const items = parseList<MoneyItem>(l.money_items);
    const ids = items.filter((i) => i && i.supplier_id === otherId).map((i) => i.id);
    if (!ids.length) continue;
    moved.money[l.id] = ids;
    changes.leads.push({ id: l.id, money_items: JSON.stringify(items.map((i) => (i && i.supplier_id === otherId ? { ...i, supplier_id: keepId } : i))) });
  }
  for (const f of db.files ?? []) if (f.supplier_id === otherId) moved.files.push(f.id), changes.files.push({ id: f.id, supplier_id: keepId });
  if (Object.keys(upd).length > 1) changes.suppliers.push(upd as Partial<CatalogSupplier>);
  changes.suppliers.push({ id: otherId, active: false, merged_into: keepId, merge_moved: JSON.stringify(moved) });
  return { changes };
}

/** ביטול איחוד: מחזיר רק מה שעדיין כמו שהאיחוד השאיר (מה שנערך אחר כך נשאר) */
export function unmergeSuppliers(db: Pick<DB, "suppliers" | "event_plans" | "leads" | "files">, otherId: string): { error: string } | { changes: MergeChanges } {
  const other = db.suppliers.find((s) => s.id === otherId);
  if (!other || !other.merged_into) return { error: "הספק לא אוחד" };
  const keepId = other.merged_into;
  let m: MergeMoved;
  try {
    m = JSON.parse(other.merge_moved || "");
  } catch {
    return { error: "אין פרטים לביטול האיחוד" };
  }
  const changes: MergeChanges = { suppliers: [], event_plans: [], leads: [], files: [] };
  const keep = db.suppliers.find((s) => s.id === keepId) as unknown as Record<string, unknown> | undefined;
  if (keep) {
    const upd: Record<string, unknown> = { id: keepId };
    for (const [f, prev] of Object.entries(m.keep ?? {})) if (String(keep[f] ?? "") === String(m.after?.[f] ?? "")) upd[f] = empty(prev) ? undefined : prev;
    if (Object.keys(upd).length > 1) changes.suppliers.push(upd as Partial<CatalogSupplier>);
  }
  for (const p of db.event_plans) {
    const row: { id: string; suppliers?: string; suggested_suppliers?: string } = { id: p.id };
    const back = m.plans?.[p.id];
    if (back) {
      const list = parseList<Supplier>(p.suppliers);
      let hit = false;
      const next = list.map((x) => {
        if (!x || typeof x !== "object" || !(x.id in back) || x.supplier_id !== keepId) return x;
        hit = true;
        const { supplier_id: _drop, ...rest } = x;
        void _drop;
        return back[x.id] ? { ...rest, supplier_id: back[x.id] } : rest;
      });
      if (hit) row.suppliers = JSON.stringify(next);
    }
    const how = m.sug?.[p.id];
    if (how) {
      const sug = parseList<unknown>(p.suggested_suppliers).filter((x): x is string => typeof x === "string");
      if (!sug.includes(otherId)) {
        const next = how === "r" && sug.includes(keepId) ? sug.map((x) => (x === keepId ? otherId : x)) : [...sug, otherId];
        row.suggested_suppliers = JSON.stringify(next);
      }
    }
    if (row.suppliers !== undefined || row.suggested_suppliers !== undefined) changes.event_plans.push(row);
  }
  for (const l of db.leads) {
    const ids = m.money?.[l.id];
    if (!ids) continue;
    const items = parseList<MoneyItem>(l.money_items);
    if (!items.some((i) => i && ids.includes(i.id) && i.supplier_id === keepId)) continue;
    changes.leads.push({ id: l.id, money_items: JSON.stringify(items.map((i) => (i && ids.includes(i.id) && i.supplier_id === keepId ? { ...i, supplier_id: otherId } : i))) });
  }
  for (const f of db.files ?? []) if ((m.files ?? []).includes(f.id) && f.supplier_id === keepId) changes.files.push({ id: f.id, supplier_id: otherId });
  changes.suppliers.push({ id: otherId, active: !!m.active, merged_into: undefined, merge_moved: undefined });
  return { changes };
}

/** החלת שינויי איחוד על db מקומי (דמו) */
export function applyMergeChanges(db: DB, c: MergeChanges) {
  const put = <T extends { id: string }>(rows: T[], patch: Partial<T> & { id: string }) => {
    const r = rows.find((x) => x.id === patch.id);
    if (!r) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete (r as Record<string, unknown>)[k];
      else (r as Record<string, unknown>)[k] = v;
    }
  };
  c.suppliers.forEach((p) => put(db.suppliers, p as CatalogSupplier));
  c.event_plans.forEach((p) => put(db.event_plans, p));
  c.leads.forEach((p) => put(db.leads, p));
  c.files.forEach((p) => put(db.files ?? [], p));
}

/* ───── כרטיס ספק: פגישות ביומן (קריאה בלבד) ───── */

/**
 * פריטי יומן שהכותרת שלהם מזכירה את הספק: השם כמילה שלמה (לא חלק ממילה), רק לשם של 4 תווים ומעלה.
 * 3 הבאות (מהקרובה) ו-3 האחרונות (מהחדשה). מבוטל / לפי שם קצר מדי = אין התאמה (פחות טעויות)
 */
export function supplierMeetings<T extends { title: string; start: string }>(items: T[], name: string, nowIso: string): { next: T[]; last: T[] } {
  const n = norm(name);
  if (n.replace(/\s/g, "").length < 4) return { next: [], last: [] };
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "u");
  const hits = items.filter((i) => i.start && re.test(norm(i.title)));
  const next = hits.filter((i) => i.start >= nowIso).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 3);
  const last = hits.filter((i) => i.start < nowIso).sort((a, b) => b.start.localeCompare(a.start)).slice(0, 3);
  return { next, last };
}

/* ───── מילוי הקטלוג: ספקים מתיקי האירוע שעוד לא בקטלוג, והדבקה של רשימה ───── */

/** שם להשוואה: רישיות, רווחים, וגרש / גרשיים בכל צורה (' ׳ ` ״ ") */
export const nameKey = (s: unknown) => norm(s).replace(/[׳'`´’]/g, "'").replace(/[״"“”]/g, '"');
/** סוג לשורה של ספק באירוע: הקטגוריה שלה, ואם "אחר" / חסר: לפי התפקיד (למשל "איפור ושיער") */
export const catOf = (x: Pick<Supplier, "category" | "role">) => (x.category && x.category !== "other" ? x.category : x.role ? categoryId(x.role) : x.category || "other");

export interface OrphanGroup {
  key: string;
  name: string;
  category: string;
  phone?: string;
  /** מספר האירועים שהספק מופיע בהם */
  events: number;
  /** השורות בספקי האירוע (לחיבור: supplier_id) */
  refs: { planId: string; itemId: string }[];
  /** ספק בקטלוג עם אותו שם (גם אם בסוג אחר): מחברים אליו במקום ליצור כפול */
  match?: CatalogSupplier;
}

/**
 * ספקים ברשימות הספקים של האירועים (event_plans.suppliers) בלי supplier_id ובלי ספק תואם בקטלוג (שם + סוג, כמו isSame).
 * מקובצים לפי השם (nameKey): הסוג והטלפון הנפוצים ביותר, ובכמה אירועים הופיע. ספק שהשם שלו כבר בקטלוג: match (לחיבור בלבד).
 * אירועים של לידים שבוטלו / בארכיון לא נספרים.
 */
export function orphanEventSuppliers(db: Pick<DB, "leads" | "event_plans" | "suppliers">): OrphanGroup[] {
  const live = new Set(db.leads.filter((l) => !(l as { deleted_at?: string }).deleted_at && !l.archived_at && l.status !== "lost").map((l) => l.id));
  const catalog = db.suppliers.filter((s) => !isMerged(s));
  const byName = new Map<string, CatalogSupplier[]>();
  for (const s of catalog) byName.set(nameKey(s.name), [...(byName.get(nameKey(s.name)) ?? []), s]);
  const groups = new Map<string, { names: Map<string, number>; cats: Map<string, number>; phones: Map<string, number>; plans: Set<string>; refs: { planId: string; itemId: string }[] }>();
  const bump = (m: Map<string, number>, k?: string) => k && m.set(k, (m.get(k) ?? 0) + 1);
  for (const p of db.event_plans) {
    if (!live.has(p.id)) continue;
    for (const x of parseList<Supplier>(p.suppliers)) {
      if (!x || typeof x !== "object" || x.supplier_id || !String(x.name ?? "").trim()) continue;
      const k = nameKey(x.name);
      // כבר בקטלוג באותו שם ואותו סוג: זה "אותו ספק" (isSame), לא חסר
      if ((byName.get(k) ?? []).some((s) => s.category === (x.category ?? "other") || s.category === catOf(x))) continue;
      const g = groups.get(k) ?? { names: new Map<string, number>(), cats: new Map<string, number>(), phones: new Map<string, number>(), plans: new Set<string>(), refs: [] as { planId: string; itemId: string }[] };
      bump(g.names, String(x.name).trim());
      bump(g.cats, catOf(x));
      bump(g.phones, x.phone?.trim());
      g.plans.add(p.id);
      g.refs.push({ planId: p.id, itemId: x.id });
      groups.set(k, g);
    }
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return [...groups.entries()]
    .map(([key, g]) => {
      const category = top(g.cats) ?? "other";
      const match = (byName.get(key) ?? [])[0];
      return { key, name: top(g.names)!, category, phone: top(g.phones), events: g.plans.size, refs: g.refs, ...(match ? { match } : {}) };
    })
    .sort((a, b) => b.events - a.events || a.name.localeCompare(b.name, "he"));
}

/** חיבור השורות בספקי האירוע לספק בקטלוג (supplier_id; וסוג אם חסר). מחזיר רק כרטיסים שהשתנו */
export function backfillSupplierId(plans: Pick<EventPlan, "id" | "suppliers">[], refs: { planId: string; itemId: string }[], s: Pick<CatalogSupplier, "id" | "category">): { id: string; suppliers: string }[] {
  const by = new Map<string, Set<string>>();
  for (const r of refs) by.set(r.planId, (by.get(r.planId) ?? new Set()).add(r.itemId));
  const out: { id: string; suppliers: string }[] = [];
  for (const p of plans) {
    const ids = by.get(p.id);
    if (!ids) continue;
    let hit = false;
    const next = parseList<Supplier>(p.suppliers).map((x) => {
      if (!x || !ids.has(x.id) || x.supplier_id) return x;
      hit = true;
      return { ...x, supplier_id: s.id, ...(x.category && x.category !== "other" ? {} : { category: s.category }) };
    });
    if (hit) out.push({ id: p.id, suppliers: JSON.stringify(next) });
  }
  return out;
}

/**
 * הדבקה: ספק בכל שורה, "שם · טלפון · קטגוריה" (מפרידים: · | ; טאב, פסיק או " - "). הסדר לא משנה:
 * שדה עם 7 ספרות ומעלה = טלפון, שדה שמזוהה כסוג = קטגוריה (אם הוא לא השם), הראשון שנשאר = שם.
 * כפול (אותו שם + סוג כבר בקטלוג / בהדבקה) = מדלגים; אותו טלפון = מסומן "קיים כבר".
 */
export function parsePastedSuppliers(text: string, existing: CatalogSupplier[], newId: () => string) {
  const add: (CatalogSupplier & { dupOf?: string })[] = [];
  const skipped: string[] = [];
  const live = existing.filter((s) => !isMerged(s));
  const seen = new Set(live.map((s) => nameKey(s.name) + "|" + s.category));
  const names = new Set(live.map((s) => nameKey(s.name)));
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\s*[·|;\t,]\s*|\s+[-–]\s+/).map((x) => x.trim()).filter(Boolean);
    let phone: string | undefined, cat: string | undefined;
    const rest: string[] = [];
    for (const f of parts) {
      if (!phone && f.replace(/\D/g, "").length >= 7 && /^[\d\s()+\-.]+$/.test(f)) phone = f;
      else if (!cat && rest.length && categoryId(f) !== "other") cat = categoryId(f);
      else if (!cat && rest.length && /^(אחר|other)$/i.test(f)) cat = "other";
      else rest.push(f);
    }
    const name = rest.join(" ").slice(0, 80);
    if (!name) {
      skipped.push(line);
      continue;
    }
    const category = cat ?? categoryId(name);
    const k = nameKey(name) + "|" + category;
    // בלי קטגוריה בשורה ושם שכבר בקטלוג (בכל סוג): אותו ספק
    if (seen.has(k) || (!cat && names.has(nameKey(name)))) {
      skipped.push(line);
      continue;
    }
    seen.add(k);
    names.add(nameKey(name));
    const s: CatalogSupplier & { dupOf?: string } = { id: newId(), category, name, ...(phone ? { phone } : {}), active: true };
    const d = findDuplicates(s, existing)[0];
    if (d) s.dupOf = d.s.name;
    add.push(s);
  }
  return { add, skipped };
}
