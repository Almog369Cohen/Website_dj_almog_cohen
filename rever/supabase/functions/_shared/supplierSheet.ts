/**
 * ייבוא קטלוג הספקים מגיליון "ספקים להעתקה לתוכנה" של רבר (אפיון ב20, 14.12). קריאה בלבד.
 * עמודות: סוג שירות · שם ספק · פירוט · לינק לתמונות\אתר · לינק לוואטסאפ\מספר ליצירת קשר.
 * שורת כותרת של קבוצה (סוג שירות בלי שם ספק) = מדלגים. הקישור לוואטסאפ מוטמע בטקסט: הקישור עצמו (hyperlink) → טלפון.
 * ספק שכבר קיים בקטלוג (אותו שם ואותה קטגוריה) = לא נוגעים. בלי כתיבה כאן.
 */
export interface Cell {
  text: string;
  link?: string;
}
export interface SheetSupplier {
  /** הקטגוריה במערכת (SUPPLIER_CATEGORIES) */
  category: string;
  /** סוג השירות כמו שכתוב בגיליון ("די ג'יי אפטר") */
  service: string;
  name: string;
  includes?: string;
  instagram?: string;
  social_url?: string;
  phone?: string;
  contact_name?: string;
  row: number;
}

const norm = (s: unknown) => String(s ?? "").replace(/[\s"'״׳`]/g, "").toLowerCase();
const HEAD = { service: ["סוגשירות", "שירות", "סוג"], name: ["שםספק", "ספק", "שם"], includes: ["פירוט", "פרטים"], link: ["לינקלתמונות\\אתר", "לינקלתמונותאתר", "לינקלתמונות", "אתר", "לינק"], wa: ["לינקלוואטסאפ\\מספרליצירתקשר", "לינקלוואטסאפ", "וואטסאפ", "טלפון"] };

/** סוג שירות של רבר → קטגוריה במערכת */
export function serviceCategory(service: string): string {
  const s = norm(service);
  if (/(דיגיי|דיג׳יי|dj|דיגי)/i.test(s) && !/live|נגן/i.test(s)) return "dj";
  if (/וידאו|וידיאו/.test(s) && !/סטילס/.test(s)) return "video";
  if (/צילום|סטילס|מגנטים|פולארויד|עמדותצילום|עמדתצילום|רובוט|סושיאל|צלם/.test(s)) return "photo";
  if (/הגברה|תאורה/.test(s)) return "light";
  if (/עיצוב|מעצב/.test(s)) return "design";
  if (/פרח/.test(s)) return "flowers";
  if (/קייטרינג|אוכל/.test(s)) return "catering";
  if (/איפור|שיער/.test(s)) return "makeup";
  if (/הסע/.test(s)) return "transport";
  // לפני "אולם / גן": "נגן" מכיל "גן"
  if (/נגן|להקה|מייצג|מיצג|פירוטכניקה|בר|קימונו|ראיונות|שופר|אטרקצ|מופע|live/i.test(s)) return "attraction";
  if (/אולם|לוקיישן|^גן|גןאירועים/.test(s)) return "venue";
  return "other";
}

/** wa.me/972501234567 / api.whatsapp.com/send?phone=… / "050-1234567" → "050-1234567" */
export function phoneOf(c?: Cell): string | undefined {
  const raw = `${c?.link ?? ""} ${c?.text ?? ""}`;
  const m = raw.match(/wa\.me\/\+?(\d{9,15})/) ?? raw.match(/phone=\+?(\d{9,15})/) ?? raw.match(/(?<!\d)(0\d{1,2}[-\s]?\d{3}[-\s]?\d{4})(?!\d)/);
  if (!m) return undefined;
  let d = m[1].replace(/\D/g, "");
  if (d.startsWith("972")) d = "0" + d.slice(3);
  if (!/^0\d{8,9}$/.test(d)) return undefined;
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3)}` : `${d.slice(0, 2)}-${d.slice(2)}`;
}
const urlOf = (c?: Cell) => {
  const s = (c?.link || (c?.text ?? "").match(/https?:\/\/\S+/)?.[0] || "").trim();
  return /^https:\/\/\S+$/i.test(s) ? s.slice(0, 300) : undefined;
};
const igHandle = (u?: string) => u?.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i)?.[1];

export function parseSupplierSheet(rows: Cell[][]): { items: SheetSupplier[]; header: number } {
  let header = -1;
  const map: Partial<Record<keyof typeof HEAD, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 10) && header < 0; i++) {
    const m: typeof map = {};
    (rows[i] ?? []).forEach((c, j) => {
      const k = norm(c?.text);
      for (const [f, keys] of Object.entries(HEAD) as [keyof typeof HEAD, string[]][]) if (m[f] === undefined && keys.some((x) => k === norm(x))) m[f] = j;
    });
    if (m.name !== undefined && m.service !== undefined) (header = i), Object.assign(map, m);
  }
  if (header < 0) return { items: [], header };
  const get = (r: Cell[], k: keyof typeof HEAD) => (map[k] === undefined ? undefined : r[map[k]!]);
  const items: SheetSupplier[] = [];
  rows.slice(header + 1).forEach((r, i) => {
    const name = String(get(r, "name")?.text ?? "").replace(/\s+/g, " ").trim();
    const service = String(get(r, "service")?.text ?? "").replace(/\s+/g, " ").trim();
    if (!name || name.length < 2) return; // שורת כותרת של קבוצה / שורה ריקה
    const link = urlOf(get(r, "link"));
    const wa = get(r, "wa");
    const it: SheetSupplier = { category: serviceCategory(service || name), service, name: name.slice(0, 80), row: header + 2 + i };
    const inc = String(get(r, "includes")?.text ?? "").replace(/\s+/g, " ").trim();
    if (inc) it.includes = inc.slice(0, 300);
    const ig = igHandle(link);
    if (ig) it.instagram = ig;
    else if (link) it.social_url = link;
    const ph = phoneOf(wa);
    if (ph) it.phone = ph;
    const who = String(wa?.text ?? "").split(/\s+[-–]\s+|-\s*לינק|לינק/)[0].trim();
    if (who && ph && !/^https?:/.test(who) && who.length <= 40) it.contact_name = who;
    items.push(it);
  });
  return { items, header };
}

/** מה ייכנס: רק ספקים שאין להם עדיין שם זהה באותה קטגוריה. כפול בתוך הגיליון = פעם אחת */
/**
 * מה נכנס (החלטת אלמוג 14.12):
 *  • אותו שם בסוג שירות אחר = ספק נפרד (אלמוג צלם, אלמוג די ג'יי).
 *  • אותו שם ואותו סוג: טלפון שונה = ספק אחר. נכנס עם שם מזהה (שם + איש קשר / טלפון).
 *  • אותו שם, אותו סוג ואותו טלפון (או שבאחד מהם אין טלפון) = אותו ספק. לא נכנס שוב, הקיים לא משתנה.
 */
export function planSupplierImport(items: SheetSupplier[], existing: { name?: unknown; category?: unknown; phone?: unknown; merged_into?: unknown }[]) {
  const key = (n: unknown, c: unknown) => norm(n) + "|" + String(c ?? "");
  const ph = (p: unknown) => String(p ?? "").replace(/\D/g, "").replace(/^972/, "0");
  const seen = new Map<string, string[]>(); // שם+סוג → טלפונים ("" = בלי טלפון)
  const names = new Set<string>();
  for (const e of existing) {
    if (e.merged_into) continue;
    const k = key(e.name, e.category);
    seen.set(k, [...(seen.get(k) ?? []), ph(e.phone)]);
    names.add(key(e.name, e.category));
  }
  const add: SheetSupplier[] = [];
  const skipped: SheetSupplier[] = [];
  for (const it of items) {
    const k = key(it.name, it.category);
    const p = ph(it.phone);
    const prev = seen.get(k);
    if (prev && (!p || prev.some((x) => !x || x === p))) {
      skipped.push(it);
      continue;
    }
    let out = it;
    if (prev) {
      // שם כפול עם טלפון אחר: שם מזהה, בלי לשנות את הקיים
      const extra = it.contact_name && norm(it.contact_name) !== norm(it.name) ? it.contact_name : it.phone || "";
      let name = extra ? `${it.name} (${extra})` : it.name;
      for (let i = 2; names.has(key(name, it.category)); i++) name = `${it.name} (${i})`;
      out = { ...it, name };
    }
    seen.set(k, [...(prev ?? []), p]);
    names.add(key(out.name, out.category));
    add.push(out);
  }
  return { add, skipped };
}

/* ───── אולמות (סעיף 56): לשונית "אולמות" בקובץ "פורמט קבוע - טבלת אולמות וספקים - REVER" ───── */
export interface SheetVenue {
  name: string;
  region?: string;
  location?: string;
  capacity?: string;
  contact_name?: string;
  phone?: string;
  social_url?: string;
  instagram?: string;
  price_per_head?: number;
  sound_light?: string;
  bar?: string;
  extras?: string;
  click_producer?: string;
  commission?: string;
  notes?: string;
  free_dates?: string;
  sales_link?: string;
  location_type?: string;
  row: number;
}
const VHEAD: Record<Exclude<keyof SheetVenue, "row" | "instagram">, string[]> = {
  name: ["שםהלוקיישן", "שםהאולם", "לוקיישן", "אולם", "שם"],
  region: ["איזור", "אזור"],
  location: ["מיקום", "עיר"],
  capacity: ["כמויותאנשים", "כמותאנשים", "כמויות", "קיבולת"],
  contact_name: ["אישקשראולם", "אישקשר"],
  phone: ["לינקלוואטסאפ\\טלפון", "לינקלוואטסאפטלפון", "וואטסאפ", "טלפון"],
  social_url: ["לינקלתמונות", "תמונות", "אתר"],
  price_per_head: ["מחירלראש", "מחירלמנה"],
  sound_light: ["הגברהתאורה", "הגברהותאורה"],
  bar: ["ברמזיגה"],
  extras: ["מהכלולבנוסף", "מהכלול", "כוללבנוסף"],
  click_producer: ["מפיקבקליק"],
  commission: ["עמלה"],
  notes: ["הערות"],
  free_dates: ["תאריכיםפנויים"],
  sales_link: ["לינקלמנהלמכירות", "מנהלמכירות"],
  location_type: ["סוגלוקיישן"],
};
const txt = (c?: Cell, max = 300) => String(c?.text ?? "").replace(/\s+/g, " ").trim().slice(0, max) || undefined;
/** כותרות לפי השם (לא לפי המקום): הגרסאות השונות של הלשונית (עם / בלי "סוג לוקיישן", "איש קשר", "התחייבות") */
export function parseVenueSheet(rows: Cell[][]): { items: SheetVenue[]; header: number; unknown: string[] } {
  let header = -1;
  const map: Partial<Record<keyof typeof VHEAD, number>> = {};
  let unknown: string[] = [];
  for (let i = 0; i < Math.min(rows.length, 10) && header < 0; i++) {
    const m: typeof map = {};
    const unk: string[] = [];
    (rows[i] ?? []).forEach((c, j) => {
      const k = norm(c?.text);
      if (!k) return;
      // התאמה מדויקת קודם, כדי ש"שם" לא יתפוס את "שם הלוקיישן" של עמודה אחרת
      const hit = (Object.entries(VHEAD) as [keyof typeof VHEAD, string[]][]).find(([f, keys]) => m[f] === undefined && keys.some((x) => k === norm(x)))?.[0];
      if (hit === undefined && !/^column\d+$/i.test(k)) unk.push(String(c?.text ?? "").trim());
      if (hit !== undefined) m[hit] = j;
    });
    if (m.name !== undefined && (m.region !== undefined || m.capacity !== undefined || m.location !== undefined)) (header = i), Object.assign(map, m), (unknown = unk);
  }
  if (header < 0) return { items: [], header, unknown: [] };
  const get = (r: Cell[], k: keyof typeof VHEAD) => (map[k] === undefined ? undefined : r[map[k]!]);
  const items: SheetVenue[] = [];
  rows.slice(header + 1).forEach((r, i) => {
    const name = txt(get(r, "name"), 80);
    if (!name || name.length < 2) return;
    const v: SheetVenue = { name, row: header + 2 + i };
    for (const k of ["region", "location", "capacity", "contact_name", "sound_light", "bar", "extras", "click_producer", "commission", "notes", "free_dates", "location_type"] as const) {
      const s = txt(get(r, k), k === "notes" || k === "extras" || k === "free_dates" ? 300 : 120);
      if (s) v[k] = s;
    }
    const ph = phoneOf(get(r, "phone"));
    if (ph) v.phone = ph;
    const link = urlOf(get(r, "social_url"));
    const ig = igHandle(link);
    if (ig) v.instagram = ig;
    else if (link) v.social_url = link;
    const sales = urlOf(get(r, "sales_link")) ?? txt(get(r, "sales_link"), 200);
    if (sales) v.sales_link = sales;
    const pp = Number(String(get(r, "price_per_head")?.text ?? "").replace(/[^\d.]/g, ""));
    if (pp > 0 && pp < 100000) v.price_per_head = pp;
    else if (txt(get(r, "price_per_head"))) v.notes = [v.notes, `מחיר לראש: ${txt(get(r, "price_per_head"), 80)}`].filter(Boolean).join(" · ");
    items.push(v);
  });
  return { items, header, unknown };
}
