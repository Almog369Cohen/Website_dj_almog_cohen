/**
 * "📥 ייבוא אירועים סגורים": גיליון האירועים הסגורים של רבר (קריאה בלבד) → אירועים במערכת. כל התוכן, לא רק תאריכים.
 * טהור (בלי מסד ובלי רשת): זיהוי עמודות, מיפוי (אפשר לשנות במסך), ותוכנית לכל שורה:
 *   🔗 link    אירוע קיים (won) לפי טלפון / שם: ממלאים רק שדות ריקים. תאריך שונה = הצעה (מסמנים בנפרד)
 *   ➕ new     אירוע חדש: wonPatch (_shared/wonPatch.ts, מקור אחד), מקור "גיליון אירועים סגורים". הטריגר (מיגרציה 023) יוצר משימות
 *   🔄 convert ליד קיים שעוד לא נסגר: "להפוך לאירוע", רק בסימון ידני
 *   ⚠️ review  לא חד-משמעי / תאריך לא תקין / שורה כפולה / בלי שם: לא מיובא
 * עמודה שלא זוהתה → sheet_notes (הערות פנימיות, לא יוצאות לזוג לעולם). כסף (מחיר / שכר הפקה) רק במצב מנהל.
 * שרת: rever-gcal/closedEvents.ts. דמו: src/components/ClosedEvents.tsx. נבדק ב-tests/closed-events.test.ts
 */
import { nameTokens, parseDay, phoneKey } from "./leadSheet.ts";

export const CE_SOURCE = "גיליון אירועים סגורים";
export const CE_MAP_KEY = "closed_events_map";
export const CE_MAX_ROWS = 300;
export const CE_FIELDS = ["name", "phone", "email", "event_date", "event_type", "venue", "guests", "assigned_to", "price", "fee", "event_file_url", "sheet_notes", "ignore"] as const;
export type CeField = (typeof CE_FIELDS)[number];
export const CE_FIELD_LABEL: Record<CeField, string> = {
  name: "שם הזוג", phone: "טלפון", email: "מייל", event_date: "תאריך האירוע", event_type: "סוג אירוע", venue: "מקום", guests: "מוזמנים",
  assigned_to: "מטפל", price: "מחיר (מנהל)", fee: "שכר הפקה (מנהל)", event_file_url: "קישור לתיק אירוע", sheet_notes: "להערות הפנימיות", ignore: "לא לייבא",
};
export const MONEY: CeField[] = ["price", "fee"];

const hk = (h: unknown) => String(h ?? "").toLowerCase().replace(/[\s"'״׳?!.:()\-–_/\\]/g, "");
const SYN: [CeField, RegExp][] = [
  ["fee", /^(שכרהפקה|דמיהפקה|שכרמפיק|עמלה|fee)/],
  ["price", /^(מחיר|סכום|מחירללקוח|עלותללקוח|הכנסה|price|total)/],
  ["event_file_url", /(תיקאירוע|לינקלתיק|^תיק$|^קישור|^לינק|drive)/],
  ["email", /(מייל|אימייל|דואל|email|mail)/],
  ["phone", /(טלפון|נייד|פלאפון|phone|mobile)/],
  ["event_type", /^(סוגאירוע|סוגהאירוע|סוג|type)$/],
  ["event_date", /(תאריך|date)/],
  ["venue", /(אולם|מקום|לוקיישן|venue)/],
  ["guests", /(מוזמנים|אורחים|guests)/],
  ["assigned_to", /(מטפל|אחראי|מפיק|בטיפולשל|מנהלאירוע|owner)/],
  ["name", /(שם|זוג|לקוח|name|couple)/],
  ["sheet_notes", /(הערות|הערה|notes)/],
];
const AVOID_DATE = /(פניה|פנייה|יצירה|תשלום|חוזה|עדכון|נוצר)/;
const isPhone = (v: string) => /^(972|0)?5\d{8}$/.test(String(v ?? "").replace(/\D/g, "")) || /^(972|0)?[2-9]\d{7}$/.test(String(v ?? "").replace(/\D/g, ""));

export interface CeColumn { index: number; header: string; sample: string; field: CeField; auto: boolean }
export interface CeMapping { header: number; columns: CeColumn[] }

/**
 * מיפוי אוטומטי: שורת הכותרת (מבין 10 הראשונות, הכי הרבה כותרות מוכרות), כל עמודה לשדה לפי הכותרת,
 * ואם אין: לפי הערכים (תאריך / טלפון / מייל). שדה שכבר נלקח (חוץ מטלפון / הערות) = לעמודה הראשונה בלבד.
 * saved: מיפוי ששמרו במסך (כותרת → שדה) גובר
 */
export function detectMapping(rows: string[][], saved: Record<string, string> = {}): CeMapping {
  let header = -1, best = 0;
  rows.slice(0, 10).forEach((r, i) => {
    const hits = (r ?? []).filter((c) => SYN.some(([, re]) => re.test(hk(c)))).length;
    if (hits > best) (best = hits), (header = i);
  });
  const width = Math.max(0, ...rows.map((r) => (r ?? []).length));
  const data = rows.slice(header + 1).filter((r) => (r ?? []).some((c) => String(c ?? "").trim()));
  const share = (c: number, t: (v: string) => boolean) => {
    const vals = data.map((r) => String(r[c] ?? "").trim()).filter(Boolean);
    return vals.length ? vals.filter(t).length / vals.length : 0;
  };
  const taken = new Set<CeField>();
  const multi = (f: CeField) => f === "phone" || f === "sheet_notes" || f === "ignore";
  const cols: CeColumn[] = [];
  // שלב 1: מיפוי שמור, ואז לפי הכותרת (קודם לכל הניחושים לפי ערכים)
  for (let c = 0; c < width; c++) {
    const head = header >= 0 ? String(rows[header][c] ?? "").trim() : "";
    const sample = String(data.find((r) => String(r[c] ?? "").trim())?.[c] ?? "").trim().slice(0, 60);
    let field: CeField | undefined, auto = true;
    const s = saved[head || `#${c + 1}`];
    if (s && (CE_FIELDS as readonly string[]).includes(s)) (field = s as CeField), (auto = false);
    else {
      const h = hk(head);
      if (h) field = SYN.find(([f, re]) => re.test(h) && !(f === "event_date" && AVOID_DATE.test(h)))?.[0];
      if (field && !multi(field) && taken.has(field)) field = "sheet_notes"; // שדה אחד לעמודה אחת
    }
    if (field && !multi(field)) taken.add(field);
    cols.push({ index: c, header: head || `עמודה ${c + 1}`, sample, field: field as CeField, auto });
  }
  // שלב 2: עמודות בלי כותרת מוכרת: לפי הערכים (רק שדה שעוד לא נלקח, ולא עמודה שהכותרת שלה "תאריך פנייה" וכו')
  for (const col of cols) {
    if (col.field) continue;
    const h = hk(col.header);
    if (data.length && !taken.has("event_date") && !AVOID_DATE.test(h) && share(col.index, (v) => !!parseDay(v) && !isPhone(v)) > 0.6) col.field = "event_date";
    else if (data.length && share(col.index, isPhone) > 0.6) col.field = "phone";
    else if (data.length && !taken.has("email") && share(col.index, (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) > 0.6) col.field = "email";
    else col.field = col.sample || header >= 0 ? "sheet_notes" : "ignore";
    if (!multi(col.field)) taken.add(col.field);
  }
  // בלי כותרת שם: העמודה הראשונה עם טקסט בלי ספרות
  if (!cols.some((c) => c.field === "name")) {
    const c = cols.find((x) => x.field === "sheet_notes" && share(x.index, (v) => nameTokens(v).length >= 1 && !/\d/.test(v)) > 0.6);
    if (c) c.field = "name";
  }
  return { header, columns: cols };
}
/** המיפוי לשמירה (כותרת → שדה), רק מה שנבחר ידנית */
export const mappingToSave = (m: CeMapping) => Object.fromEntries(m.columns.filter((c) => !c.auto).map((c) => [c.header, c.field]));

/* ───────── ערכים ───────── */
export const nameKey = (s: unknown) => [...nameTokens(String(s ?? ""))].sort().join(" ");
const txt = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const num = (v: unknown) => {
  const m = String(v ?? "").replace(/,/g, "").match(/\d+(\.\d+)?/);
  return m ? Math.round(Number(m[0])) : undefined;
};
const EVENT_TYPES = ["חתונה", "בר מצווה", "בת מצווה", "חינה", "ברית", "אירוע חברה"];
const eventTypeOf = (v: string) => EVENT_TYPES.find((t) => v.includes(t)) ?? (/מצווה/.test(v) ? "בר מצווה" : /חברה|כנס/.test(v) ? "אירוע חברה" : v ? txt(v, 40) : "");
const safeUrl = (v: string) => (/^https:\/\/\S+$/i.test(v.trim()) ? v.trim().slice(0, 500) : "");

export interface CeLead {
  id: string; name?: string | null; phone?: string | null; email?: string | null; status?: string | null; event_date?: string | Date | null; event_type?: string | null; venue?: string | null;
  guests?: number | string | null; assigned_to?: string | null; price?: number | string | null; fee_value?: number | string | null; event_file_url?: string | null; sheet_notes?: string | null; deleted_at?: string | null; row_rev?: number | null;
}
export interface CeMember { id: string; name?: string | null; active?: boolean | null }
export type CeStatus = "link" | "new" | "convert" | "review";
export type CeReason = "ambiguous" | "bad_date" | "duplicate" | "no_name";
/** שדה במסד ← ערך מהגיליון (רק לשדות ריקים בליד קיים) */
export type CeValues = Partial<Record<"name" | "phone" | "email" | "event_date" | "event_type" | "venue" | "guests" | "assigned_to" | "price" | "fee_value" | "fee_type" | "event_file_url" | "sheet_notes", string | number>>;
export interface CeRow {
  row: number;
  key: string;
  /** חתימה של מה שהוצג (סטטוס, ליד, ערכים, ערכים קודמים, הצעת תאריך). האישור נעצר אם השורה השתנתה מאז */
  sig?: string;
  status: CeStatus;
  reason?: CeReason;
  name: string;
  lead_id?: string;
  lead_name?: string;
  /** הותאם לפי שמות פרטיים (לא שם זהה) */
  fuzzy?: boolean;
  /** link / convert: מה יתמלא (רק ריקים). new: כל הערכים */
  values: CeValues;
  /** link / convert: הערך הנוכחי של כל שדה שיתמלא (להגנה מדריסה) */
  before: Partial<Record<keyof CeValues, string | number | null>>;
  /** תאריך שונה מהקיים: הצעה בלבד */
  date?: { current: string; proposed: string };
  /** מה דילגנו כי אין מצב מנהל */
  money_skipped?: string[];
}
export interface CePlan {
  mapping: CeMapping;
  rows: CeRow[];
  counts: Record<CeStatus, number> & { skipped: number; over_limit: number; money_skipped: number };
  /** עמודות שנראות כמו כסף (מקדמה / יתרה / ₪ / סכומים) ולא נכנסו להערות כי מצב מנהל סגור */
  money_columns: string[];
}

/** עמודה שנראית כמו כסף: לפי הכותרת, או שרוב הערכים בה סכומים (₪ / מספר גדול, לא טלפון ולא תאריך) */
const MONEY_HEADER = /מקדמ|יתרה|תשלום|תשלומים|שולם|מחיר|עלות|סכום|כסף|תקציב|חשבונית|צ'ק|₪|ש"ח|ש״ח|מע"מ|\b(price|cost|paid|deposit|balance|amount)\b/i;
const moneyValue = (v: string) => {
  const t = v.trim();
  if (!t) return false;
  if (/₪|ש"ח|ש״ח|nis/i.test(t)) return true;
  if (!/^[\d,.\s-]+$/.test(t) || /^\d{1,2}[./-]\d{1,2}([./-]\d{2,4})?$/.test(t)) return false;
  const digits = t.replace(/\D/g, "");
  if (/^0\d{8,9}$/.test(digits) || /^972\d{8,9}$/.test(digits)) return false; // טלפון
  return Number(t.replace(/[,\s]/g, "")) >= 1000;
};
export function looksLikeMoney(header: string, values: string[]): boolean {
  if (MONEY_HEADER.test(header)) return true;
  const vals = values.map((x) => String(x ?? "").trim()).filter(Boolean);
  return vals.length > 0 && vals.filter(moneyValue).length * 2 >= vals.length;
}

const empty = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
const dayOf = (v: unknown): string | null => {
  if (!v) return null;
  if (v instanceof Date) return isNaN(+v) ? null : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

/** התוכנית לכל שורה. admin = מצב מנהל פתוח (שדות כסף) */
export function planClosedEvents(rows: string[][], mapping: CeMapping, leads: CeLead[], members: CeMember[], o: { admin: boolean; today?: string }): CePlan {
  // ליאל 14.12: "האירועים שעוד לא התקיימו… שהתקיימו בעבר לא צריך": אירוע עבר שאין לו כרטיס לא נוצר (כרטיס קיים עדיין מתעדכן)
  const today = o.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  const counts = { link: 0, new: 0, convert: 0, review: 0, skipped: 0, over_limit: 0, money_skipped: 0 } as Record<string, number> & { link: number; new: number; convert: number; review: number; skipped: number; over_limit: number; money_skipped: number; past?: number };
  const cols = mapping.columns;
  const live = leads.filter((l) => !l.deleted_at);
  const byPhone = new Map<string, CeLead[]>(), byName = new Map<string, CeLead[]>();
  for (const l of live) {
    const p = phoneKey(l.phone ?? "");
    if (p.length === 9) byPhone.set(p, [...(byPhone.get(p) ?? []), l]);
    const n = nameKey(l.name);
    if (n) byName.set(n, [...(byName.get(n) ?? []), l]);
  }
  const memberOf = (v: string) => {
    const t = nameTokens(v);
    if (!t.length) return undefined;
    const hits = members.filter((m) => m.active !== false && nameTokens(m.name ?? "").some((x) => t.includes(x)));
    return hits.length === 1 ? hits[0].id : undefined;
  };
  // עמודות הערות שנראות כמו כסף: רק במצב מנהל
  const data = rows.slice(mapping.header + 1);
  const moneyNotes = new Set(cols.filter((c) => c.field === "sheet_notes" && looksLikeMoney(c.header, data.map((r) => String((r ?? [])[c.index] ?? "")))).map((c) => c.index));
  const money_columns = o.admin ? [] : cols.filter((c) => moneyNotes.has(c.index)).map((c) => c.header || `עמודה ${c.index + 1}`);
  // שלב 1: קריאת השורות
  type Parsed = { row: number; name: string; phones: string[]; rawDate: string; day: string | null; v: CeValues; money: string[] };
  const parsed: Parsed[] = [];
  rows.forEach((r, i) => {
    if (i <= mapping.header) return;
    if (!(r ?? []).some((c) => String(c ?? "").trim())) return;
    if (parsed.length >= CE_MAX_ROWS) return void counts.over_limit++;
    const cell = (c: CeColumn) => String(r[c.index] ?? "").trim();
    const of = (f: CeField) => cols.filter((c) => c.field === f).map(cell).filter(Boolean);
    const name = txt(of("name")[0], 200);
    const phones = of("phone").flatMap((p) => p.split(/[,;/|]| ו /)).map((p) => p.trim()).filter((p) => phoneKey(p).length === 9);
    const rawDate = of("event_date")[0] ?? "";
    const day = rawDate ? parseDay(rawDate) : null;
    const v: CeValues = {};
    const money: string[] = [];
    if (name) v.name = name;
    if (phones[0]) v.phone = txt(phones[0], 30);
    const email = of("email").find((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    if (email) v.email = txt(email, 200).toLowerCase();
    if (day) v.event_date = day;
    const et = eventTypeOf(of("event_type")[0] ?? "");
    if (et) v.event_type = et;
    const venue = txt(of("venue")[0], 200);
    if (venue) v.venue = venue;
    const g = num(of("guests")[0]);
    if (g && g > 0 && g < 100000) v.guests = g;
    const notes: string[] = [];
    const owner = of("assigned_to")[0];
    if (owner) {
      const id = memberOf(owner);
      if (id) v.assigned_to = id;
      else notes.push(`מטפל: ${txt(owner, 60)}`);
    }
    const url = safeUrl(of("event_file_url")[0] ?? "");
    if (url) v.event_file_url = url;
    for (const [f, k] of [["price", "price"], ["fee", "fee_value"]] as const) {
      const val = num(of(f)[0]);
      if (val === undefined) continue;
      if (!o.admin) money.push(CE_FIELD_LABEL[f]);
      else if (k === "fee_value") (v.fee_value = val), (v.fee_type = "fixed");
      else v.price = val;
    }
    if (phones.length > 1) notes.push(`טלפון נוסף: ${phones.slice(1).join(", ")}`);
    for (const c of cols) if (c.field === "sheet_notes" && cell(c) && (o.admin || !moneyNotes.has(c.index))) notes.push(`${c.header}: ${txt(cell(c), 300)}`);
    if (notes.length) v.sheet_notes = notes.join("\n").slice(0, 2000);
    parsed.push({ row: i + 1, name, phones, rawDate, day, v, money });
  });
  // כפולים בתוך הגיליון (אותו טלפון / אותו שם)
  const seen = new Map<string, number>();
  for (const p of parsed) for (const k of [...p.phones.map((x) => "p" + phoneKey(x)), p.name ? "n" + nameKey(p.name) : ""].filter((x) => x && x !== "n")) seen.set(k, (seen.get(k) ?? 0) + 1);
  const out: CeRow[] = [];
  for (const p of parsed) {
    const keys = [...p.phones.map((x) => "p" + phoneKey(x)), p.name ? "n" + nameKey(p.name) : ""].filter((x) => x && x !== "n");
    const base = { row: p.row, key: keys[0] ?? "r" + p.row, name: p.name, values: p.v, before: {}, ...(p.money.length ? { money_skipped: p.money } : {}) };
    if (p.money.length) counts.money_skipped++;
    // שורת כותרת של שנה ("2026") או שם בלי אף אות = לא זוג (14.12)
    if ((!p.name && !p.phones.length) || (p.name && !/\p{L}/u.test(p.name))) {
      counts.skipped++;
      continue;
    }
    const review = (reason: CeReason) => (out.push({ ...base, status: "review", reason }), counts.review++);
    if (keys.some((k) => (seen.get(k) ?? 0) > 1)) review("duplicate");
    else if (p.rawDate && !p.day) review("bad_date");
    else {
      const ids = new Set<string>();
      for (const ph of p.phones) for (const l of byPhone.get(phoneKey(ph)) ?? []) ids.add(l.id);
      if (!ids.size && p.name) for (const l of byName.get(nameKey(p.name)) ?? []) ids.add(l.id);
      let fuzzy = false, many = false;
      if (!ids.size && p.name) {
        // 14.12: בגיליון "שירן ועומר", במערכת "שירן כהן ועומר לוי". כל השמות מהגיליון נמצאים בשם הליד (או להפך), ותאריך לא סותר
        const fz = fuzzyLeads(p.name, p.day, live);
        if (fz.length === 1) (ids.add(fz[0].id), (fuzzy = true));
        else many = fz.length > 1;
      }
      if (ids.size > 1 || many) review("ambiguous");
      else if (!ids.size) {
        if (!p.name) review("no_name");
        else if (p.day && p.day < today) counts.past = (counts.past ?? 0) + 1;
        else {
          out.push({ ...base, status: "new" });
          counts.new++;
        }
      } else {
        const l = live.find((x) => ids.has(x.id))!;
        const fill: CeValues = {}, before: CeRow["before"] = {};
        for (const [k, val] of Object.entries(p.v) as [keyof CeValues, string | number][]) {
          if (k === "name" || k === "phone" || k === "event_date" || k === "fee_type") continue;
          const cur = (l as unknown as Record<string, unknown>)[k];
          if (empty(cur)) (fill[k] = val), (before[k] = null);
        }
        if (fill.fee_value !== undefined) (fill.fee_type = "fixed"), (before.fee_type = null);
        const cur = dayOf(l.event_date);
        let date: CeRow["date"];
        if (p.day && !cur) (fill.event_date = p.day), (before.event_date = null);
        else if (p.day && cur !== p.day) date = { current: cur!, proposed: p.day };
        const status: CeStatus = l.status === "won" ? "link" : "convert";
        out.push({ ...base, status, lead_id: l.id, lead_name: String(l.name ?? ""), values: fill, before, ...(date ? { date } : {}), ...(fuzzy ? { fuzzy: true } : {}) });
        counts[status]++;
      }
    }
  }
  for (const r of out) r.sig = rowSig(r);
  return { mapping, rows: out, counts, money_columns };
}

/**
 * התאמת שם חלקית (14.12): שמות פרטיים בגיליון מול שם מלא במערכת. לפחות 2 שמות בצד הקצר, כולם בצד הארוך.
 * תאריך שסותר (שני הצדדים עם תאריך שונה) = לא אותו אירוע. כמה מועמדים: עדיפות לאירוע סגור, ואז לתאריך זהה.
 */
export function fuzzyLeads(name: string, day: string | null, leads: CeLead[]): CeLead[] {
  const t = nameTokens(name);
  if (t.length < 2) return [];
  let hits = leads.filter((l) => {
    const lt = nameTokens(String(l.name ?? ""));
    if (lt.length < 2) return false;
    const [a, b] = t.length <= lt.length ? [t, lt] : [lt, t];
    if (!a.every((x) => b.includes(x))) return false;
    const cur = dayOf(l.event_date);
    return !(day && cur && cur !== day);
  });
  if (hits.length > 1 && hits.some((l) => l.status === "won")) hits = hits.filter((l) => l.status === "won");
  if (hits.length > 1 && day && hits.some((l) => dayOf(l.event_date) === day)) hits = hits.filter((l) => dayOf(l.event_date) === day);
  return hits;
}

/** חתימה קצרה (FNV-1a) של מה שהמשתמש ראה בשורה */
export function rowSig(r: Pick<CeRow, "status" | "lead_id" | "values" | "before" | "date">): string {
  const s = JSON.stringify([r.status, r.lead_id ?? "", r.values, r.before, r.date ?? null]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36) + "." + s.length.toString(36);
}

/** שדות רגישים: ביומן (activities) ובהודעות נכתב רק שהם עודכנו, אף פעם לא הערך */
export const CE_SENSITIVE = ["price", "fee_value", "fee_type", "sheet_notes"] as const;
const SENSITIVE_LABEL: Record<string, string> = { price: "מחיר", fee_value: "שכר הפקה", sheet_notes: "הערות פנימיות" };
/** טקסט ליומן: ערכים רגילים "שדה: ערך"; כסף והערות פנימיות רק בשם ("עודכנו: מחיר, שכר הפקה") */
export const valuesText = (v: CeValues) => {
  const plain = (Object.entries(v) as [keyof CeValues, unknown][])
    .filter(([k]) => !(CE_SENSITIVE as readonly string[]).includes(k))
    .map(([k, x]) => `${CE_FIELD_LABEL[k as CeField] ?? k}: ${x}`);
  const hidden = (Object.keys(v) as string[]).filter((k) => SENSITIVE_LABEL[k]).map((k) => SENSITIVE_LABEL[k]);
  return [...plain, ...(hidden.length ? [`עודכנו: ${hidden.join(", ")}`] : [])].join(" · ");
};
