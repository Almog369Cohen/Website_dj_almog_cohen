import type { CatalogSupplier, EventPlan, MoneyItem, Supplier } from "./types";
import { SUPPLIER_CATEGORIES } from "./types";
import { uid } from "./format";

/**
 * קטלוג הספקים של רבר: ייבוא מגוגל שיטס / CSV, הצעה לזוג בכל אירוע, ו"נסגר".
 * הטלפון וההערות פנימיים. מה שהזוג רואה מהספקים המוצעים נקבע בדף הלקוח (clientView), לא כאן.
 */

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** קטגוריה מטקסט חופשי ("צילום", "photo", "📸 צילום") → מזהה. לא מוכר = "other" */
export function categoryId(raw: unknown): string {
  const t = norm(raw).replace(/[^\p{L}\p{N} /]/gu, "").trim();
  if (!t) return "other";
  const hit = SUPPLIER_CATEGORIES.find((c) => c.id === t || norm(c.label) === t || norm(c.label).split(" / ").includes(t) || norm(c.label).includes(t) || t.includes(norm(c.label)));
  if (hit) return hit.id;
  const words: Record<string, string> = { אולם: "venue", גן: "venue", מקום: "venue", קייטרינג: "catering", אוכל: "catering", עיצוב: "design", פרחים: "design", צלם: "photo", וידאו: "photo", מגנטים: "photo", דיגיי: "dj", "דיג'יי": "dj", תקליטן: "dj", הגברה: "light", תאורה: "light", אטרקציה: "attraction", אטרקציות: "attraction" };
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
  const exists = cur.suppliers.find((x) => x.name === s.name && (x.category ?? "other") === s.category);
  const suppliers = exists
    ? cur.suppliers.map((x) => (x === exists ? { ...x, confirmed: true, phone: x.phone || s.phone } : x))
    : [...cur.suppliers, { id: uid(), category: s.category, role: service, name: s.name, phone: s.phone, confirmed: true, show_client: input.showClient }];
  const items = admin ? [...cur.items, { id: uid(), service, supplier: s.name, price: Number(input.price) || 0, show_client: input.showClient, ...(Number(input.cost) > 0 ? { cost: Number(input.cost) } : {}) }] : cur.items;
  return { suppliers, items, moneyAdded: admin };
}
