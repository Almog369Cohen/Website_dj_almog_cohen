import type { CatalogSupplier, DB, EventPlan, Lead, MoneyItem, Supplier } from "./types";
import { SUPPLIER_CATEGORIES } from "./types";
import { uid } from "./format";

/**
 * קטלוג הספקים של רבר: ייבוא מגוגל שיטס / CSV, הצעה לזוג בכל אירוע, ו"נסגר".
 * הטלפון וההערות פנימיים. מה שהזוג רואה מהספקים המוצעים נקבע בדף הלקוח (clientView), לא כאן.
 */

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** שמות ישנים של קטגוריות (לפני 12.26) */
const ALIASES: Record<string, string> = { "עיצוב ופרחים": "design", "צילום ווידאו": "photo", "צילום וידאו": "photo" };

/** קטגוריה מטקסט חופשי ("צילום", "photo", "📸 צילום") → מזהה. לא מוכר = "other" */
export function categoryId(raw: unknown): string {
  const t = norm(raw).replace(/[^\p{L}\p{N} /]/gu, "").trim();
  if (!t) return "other";
  if (ALIASES[t]) return ALIASES[t];
  const hit = SUPPLIER_CATEGORIES.find((c) => c.id === t || norm(c.label) === t || norm(c.label).split(" / ").includes(t) || norm(c.label).includes(t) || t.includes(norm(c.label)));
  if (hit) return hit.id;
  const words: Record<string, string> = { אולם: "venue", גן: "venue", מקום: "venue", קייטרינג: "catering", אוכל: "catering", עיצוב: "design", הפקה: "design", פרחים: "flowers", פרח: "flowers", זרים: "flowers", וידאו: "video", קליפ: "video", צלם: "photo", מגנטים: "photo", דיגיי: "dj", "דיג'יי": "dj", תקליטן: "dj", הגברה: "light", תאורה: "light", אטרקציה: "attraction", אטרקציות: "attraction", איפור: "makeup", מאפרת: "makeup", שיער: "makeup", תסרוקת: "makeup", הסעות: "transport", הסעה: "transport", אוטובוס: "transport", שאטל: "transport" };
  for (const [w, id] of Object.entries(words)) if (t.includes(w)) return id;
  return "other";
}

/** "@name" / "instagram.com/name/" / "https://www.instagram.com/name?igsh=.." → "name" */
export function instagramHandle(raw: unknown): string | undefined {
  const s = String(raw ?? "").trim();
  if (!s) return undefined;
  const m = s.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  const h = (m ? m[1] : s.replace(/^@/, "")).replace(/\/+$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(h) ? h : undefined;
}
export const instagramUrl = (h?: string) => (h ? `https://instagram.com/${h}` : undefined);

export const IMPORT_FIELDS = [
  { id: "name", keys: ["שם", "שם הספק", "ספק", "name", "supplier"] },
  { id: "category", keys: ["קטגוריה", "תחום", "סוג", "category", "type"] },
  { id: "instagram", keys: ["אינסטגרם", "instagram", "insta", "ig"] },
  { id: "phone", keys: ["טלפון", "נייד", "phone", "mobile"] },
  { id: "notes", keys: ["הערות", "הערה", "פירוט", "notes", "note", "details"] },
] as const;
type ImportField = (typeof IMPORT_FIELDS)[number]["id"];

/** ממפה כותרות לשדות (לפי שם העמודה, בעברית או באנגלית) */
export function guessSupplierColumns(headers: string[]): Partial<Record<ImportField, number>> {
  const out: Partial<Record<ImportField, number>> = {};
  headers.forEach((h, i) => {
    const t = norm(h);
    for (const f of IMPORT_FIELDS) if (out[f.id] === undefined && (f.keys as readonly string[]).some((k) => t === k || t.includes(k))) out[f.id] = i;
  });
  return out;
}

/**
 * שורות מגיליון → ספקים חדשים. שורה ראשונה = כותרות.
 * בלי שם = מדלגים. ספק שכבר קיים (אותו שם ואותה קטגוריה) = מדלגים, לא דורסים.
 */
export function buildSuppliers(rows: string[][], existing: CatalogSupplier[]) {
  if (!rows.length) return { add: [] as CatalogSupplier[], skipped: 0, missing: ["name"] as string[] };
  const map = guessSupplierColumns(rows[0]);
  if (map.name === undefined) return { add: [], skipped: rows.length - 1, missing: ["name"] };
  const seen = new Set(existing.map((s) => norm(s.name) + "|" + s.category));
  const add: CatalogSupplier[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const get = (f: ImportField) => (map[f] === undefined ? "" : String(r[map[f]!] ?? "").trim());
    const name = get("name").slice(0, 80);
    const category = categoryId(get("category"));
    const key = norm(name) + "|" + category;
    if (!name || seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    add.push({
      id: "sp_" + uid(),
      category,
      name,
      instagram: instagramHandle(get("instagram")),
      phone: get("phone").slice(0, 30) || undefined,
      notes: get("notes").slice(0, 500) || undefined,
      active: true,
    });
  }
  return { add, skipped, missing: [] as string[] };
}

/* ───── בכרטיס האירוע ───── */

export function suggestedIds(plan: Pick<EventPlan, "suggested_suppliers">): string[] {
  try {
    const v = JSON.parse(plan.suggested_suppliers || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export const toggleSuggested = (plan: Pick<EventPlan, "suggested_suppliers">, id: string, on: boolean): Partial<EventPlan> => {
  const cur = suggestedIds(plan).filter((x) => x !== id);
  return { suggested_suppliers: JSON.stringify(on ? [...cur, id] : cur) };
};

/** קטלוג לפי קטגוריה (לפי סדר הקטגוריות), רק פעילים. ספק שכבר מוצע נשאר גם אם הושבת */
export function byCategory(list: CatalogSupplier[], keep: string[] = []) {
  return SUPPLIER_CATEGORIES.map((c) => ({ ...c, items: list.filter((s) => s.category === c.id && (s.active || keep.includes(s.id))).sort((a, b) => a.name.localeCompare(b.name, "he")) })).filter((g) => g.items.length);
}

/**
 * "נסגר": הספק נכנס לרשימת הספקים של האירוע (מאושר), ומנהל גם מקבל שורה בכסף של הלקוח (מחיר + עלות).
 * עובד תפעול לא כותב כסף, אז אצלו נוצרת רק השורה ברשימת הספקים.
 */
export function closeSupplier(
  s: CatalogSupplier,
  input: { service: string; price?: number; cost?: number; showClient: boolean },
  cur: { suppliers: Supplier[]; items: MoneyItem[] },
  admin: boolean,
) {
  const label = SUPPLIER_CATEGORIES.find((c) => c.id === s.category)?.label ?? "";
  const service = input.service.trim() || label || s.name;
  const exists = cur.suppliers.find((x) => isSame(x, s));
  const suppliers = exists
    ? cur.suppliers.map((x) => (x === exists ? { ...x, confirmed: true, phone: x.phone || s.phone, supplier_id: s.id } : x))
    : [...cur.suppliers, { id: uid(), supplier_id: s.id, category: s.category, role: service, name: s.name, phone: s.phone, confirmed: true, show_client: input.showClient }];
  const items = admin ? [...cur.items, { id: uid(), service, supplier: s.name, supplier_id: s.id, price: Number(input.price) || 0, show_client: input.showClient, ...(Number(input.cost) > 0 ? { cost: Number(input.cost) } : {}) }] : cur.items;
  return { suppliers, items, moneyAdded: admin };
}

/* ───── כרטיס ספק: חיבור לקטלוג והיסטוריה ───── */

/** ספק באירוע ↔ ספק בקטלוג: לפי supplier_id, ואם אין (שורות ישנות או ידניות) לפי שם וקטגוריה */
export function isSame(ev: Pick<Supplier, "supplier_id" | "name" | "category">, s: Pick<CatalogSupplier, "id" | "name" | "category">) {
  if (ev.supplier_id) return ev.supplier_id === s.id;
  return norm(ev.name) === norm(s.name) && !!ev.name && (ev.category ?? "other") === s.category;
}
export const findInCatalog = (ev: Supplier, catalog: CatalogSupplier[]) => catalog.find((s) => isSame(ev, s));

/** "הוסף לקטלוג": ספק שנוסף ידנית רק לאירוע → ספק בקטלוג (טלפון ושם עוברים; חוזה של האירוע נשאר באירוע) */
export function catalogFromEvent(ev: Supplier): CatalogSupplier {
  return { id: "sp_" + uid(), category: ev.category || categoryId(ev.role), name: ev.name.trim(), phone: ev.phone || undefined, active: true };
}

/** ספק פעיל בקטלוג לפי שם מדויק (בלי רווחים / אותיות גדולות). לבחירה מהרשימה בשדה השם */
export function catalogByName(name: unknown, catalog: CatalogSupplier[]): CatalogSupplier | undefined {
  const k = String(name ?? "").trim().toLowerCase();
  return k ? catalog.find((c) => c.active !== false && !c.merged_into && c.name.trim().toLowerCase() === k) : undefined;
}
/**
 * ספק אירוע שנבחר מהקטלוג: קישור (supplier_id) + מילוי של מה שעוד ריק: קטגוריה, פירוט (מה כולל), לינק (עמוד לרשתות, אחרת אינסטגרם)
 * ומחיר ללקוח (מהקטלוג, רק למי שרואה מחירים). לא דורס מה שכבר הוזן לאירוע
 */
export function fillFromCatalog(s: Supplier, c: CatalogSupplier, prices: boolean): Partial<Supplier> {
  const link = /^https:\/\/\S+$/i.test(String(c.social_url ?? "").trim()) ? String(c.social_url).trim() : instagramUrl(instagramHandle(c.instagram));
  const cat = SUPPLIER_CATEGORIES.find((x) => x.id === c.category);
  const p: Partial<Supplier> = { name: c.name, supplier_id: c.id };
  if (!s.category && c.category) p.category = c.category;
  if (!s.role && cat) p.role = cat.label;
  if (!s.details && c.includes) p.details = c.includes;
  if (!s.link && link) p.link = link;
  if (!s.client_price && prices && Number(c.price_min) > 0) p.client_price = "₪" + Number(c.price_min).toLocaleString("he-IL");
  return p;
}

export type HistoryStatus = "הוצע" | "נסגר" | "בוטל";
/** margin: רווח רבר מהספק = מחיר פחות עלות, רק בשורות שיש בהן גם מחיר וגם עלות (שורה בלי עלות = כסף של הזוג לספק, לא רווח) */
export interface HistoryRow { lead: Lead; status: HistoryStatus; date?: string; price: number; cost: number; margin: number; contract_url?: string }

const parseList = <X>(s: string | undefined): X[] => {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/**
 * כל האירועים שהספק הוצע בהם או נסגר בהם, מהחדש לישן.
 * סטטוס: ליד שבוטל (lost) = "בוטל"; ספק מאושר באירוע = "נסגר"; אחרת "הוצע".
 * price/cost: משורות הכסף של הלקוח שמשויכות לספק (לפי supplier_id, או לפי שם בשורות ישנות). מנהלים בלבד מציגים אותם.
 */
export function supplierHistory(db: Pick<DB, "leads" | "event_plans">, s: CatalogSupplier) {
  const rows: HistoryRow[] = [];
  for (const lead of db.leads) {
    const plan = db.event_plans.find((p) => p.id === lead.id);
    const suggested = plan ? suggestedIds(plan).includes(s.id) : false;
    const ev = plan ? parseList<Supplier>(plan.suppliers).find((x) => isSame(x, s)) : undefined;
    if (!suggested && !ev) continue;
    const items = parseList<MoneyItem>(lead.money_items).filter((i) => (i.supplier_id ? i.supplier_id === s.id : !!i.supplier && norm(i.supplier) === norm(s.name)));
    rows.push({
      lead,
      status: lead.status === "lost" ? "בוטל" : ev?.confirmed ? "נסגר" : "הוצע",
      date: lead.event_date,
      price: items.reduce((t, i) => t + (Number(i.price) || 0), 0),
      cost: items.reduce((t, i) => t + (Number(i.cost) || 0), 0),
      margin: items.reduce((t, i) => (Number(i.cost) > 0 && Number(i.price) > 0 ? t + Number(i.price) - Number(i.cost) : t), 0),
      contract_url: ev?.contract_url,
    });
  }
  rows.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const closed = rows.filter((r) => r.status === "נסגר");
  return { rows, closed: closed.length, suggested: rows.filter((r) => r.status === "הוצע").length, price: closed.reduce((t, r) => t + r.price, 0), cost: closed.reduce((t, r) => t + r.cost, 0), margin: closed.reduce((t, r) => t + r.margin, 0) };
}

/** חוזה שתוקפו עבר (או עומד לפוג תוך 30 יום) */
export function contractState(until: string | undefined, today: string) {
  if (!until) return null;
  if (until < today) return "expired" as const;
  const days = Math.round((+new Date(until + "T12:00:00") - +new Date(today + "T12:00:00")) / 86400000);
  return days <= 30 ? ("soon" as const) : ("ok" as const);
}

/**
 * שורה בטבלת ספקי האירוע (אפיון ב20): סוג שירות, שם ספק, פירוט, לינק לתמונות / אתר, לינק לוואטסאפ.
 * מה שהוזן לאירוע גובר; ריק = מהקטלוג של רבר (social_url / אינסטגרם, includes, טלפון).
 * וואטסאפ = קישור wa.me בלבד (פותח שיחה, לא שולח כלום). לצוות בלבד: לא נשלח לזוג.
 */
export function eventSupplierRow(ev: Supplier, c?: Pick<CatalogSupplier, "phone" | "social_url" | "instagram" | "includes" | "contact_name">) {
  const https = (u?: string) => (u && /^https:\/\/\S+$/i.test(u.trim()) ? u.trim() : undefined);
  const phone = (ev.phone || c?.phone || "").trim();
  const digits = phone.replace(/\D/g, "");
  const intl = digits.startsWith("0") ? "972" + digits.slice(1) : digits;
  return {
    link: https(ev.link) || https(c?.social_url) || instagramUrl(instagramHandle(c?.instagram)),
    detailsHint: c?.includes?.trim() || undefined,
    wa: intl.length >= 9 && intl.length <= 15 ? `https://wa.me/${intl}` : undefined,
    contact: c?.contact_name?.trim() || undefined,
  };
}
