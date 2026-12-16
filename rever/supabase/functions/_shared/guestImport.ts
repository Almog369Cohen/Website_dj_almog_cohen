/**
 * מוזמנים: ולידציה של שורה וייבוא מקובץ (שורות → מוזמנים). משותף לאתר (src/lib/guests.ts מייצא מחדש),
 * לסקריפט ייבוא תיקי האירוע ולייבוא בשרת (rever-gcal). בלי תלויות, כדי שירוץ גם ב-Deno.
 * הולידציה ממומשת גם ב-apps-script/Code.gs (sanitizeGuest_), והבדיקות משוות.
 */
export type GuestSide = "groom" | "bride" | "both";
export type GuestRsvp = "pending" | "yes" | "no" | "maybe";
export type GuestCore = { id: string; name: string; phone?: string; side?: GuestSide; group_name?: string; count: number; rsvp: GuestRsvp; table_no?: string; arrived?: number; kids?: number; notes?: string; rev?: number };

export const MAX_GUESTS = 1500;

const LIM = { name: 80, phone: 20, group_name: 40, table_no: 10, notes: 200 };

const str = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** שורת מוזמן נקייה, או שגיאה בעברית */
export function sanitizeGuest(x: unknown): GuestCore {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const id = String(o.id ?? "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("מזהה מוזמן לא תקין");
  const name = str(o.name, LIM.name);
  if (!name) throw new Error("חסר שם למוזמן");
  const count = Math.round(Number(o.count ?? 1));
  const g: GuestCore = {
    id,
    name,
    count: Number.isFinite(count) && count >= 1 ? Math.min(count, 30) : 1,
    rsvp: (["pending", "yes", "no", "maybe"] as const).includes(o.rsvp as GuestRsvp) ? (o.rsvp as GuestRsvp) : "pending",
  };
  const phone = str(o.phone, LIM.phone).replace(/[^\d+\- ]/g, "");
  if (phone) g.phone = phone;
  if (["groom", "bride", "both"].includes(String(o.side))) g.side = o.side as GuestSide;
  const group = str(o.group_name, LIM.group_name);
  if (group) g.group_name = group;
  const table = str(o.table_no, LIM.table_no);
  if (table) g.table_no = table;
  const notes = str(o.notes, LIM.notes);
  if (notes) g.notes = notes;
  // הגיעו בפועל / ילדים (כמו ב"פורמט מוזמנים" של רבר): מספר שלם 0-30
  for (const k of ["arrived", "kids"] as const) {
    if (o[k] === undefined || o[k] === null || o[k] === "") continue;
    const n = Math.round(Number(o[k]));
    if (Number.isFinite(n) && n >= 0) g[k] = Math.min(n, 30);
  }
  return g;
}


/** עמודות הייבוא (כולל "פורמט מוזמנים" של רבר: שם מלא, צד, טלפון, כמות, סוג קבוצה, שולחן, אישורי הגעה, הגיעו בפועל, ילדים, הערות) */
export const GUEST_COLUMNS = [
  { id: "name", keys: ["שם", "שם מלא", "שם המוזמן", "מוזמן", "name", "full name"] },
  { id: "phone", keys: ["טלפון", "נייד", "פלאפון", "מספר טלפון", "phone", "mobile"] },
  { id: "side", keys: ["צד", "side"] },
  { id: "group_name", keys: ["סוג קבוצה", "קבוצה", "קטגוריה", "שייכות", "group", "category"] },
  { id: "count", keys: ["כמות", "מספר מוזמנים", "מספר אנשים", "כמה", "אנשים", "count", "qty", "guests"] },
  { id: "table_no", keys: ["שולחן", "מספר שולחן", "table"] },
  { id: "rsvp", keys: ["אישורי הגעה", "אישור הגעה", "אישור", "rsvp"] },
  { id: "arrived", keys: ["הגיעו בפועל", "הגיעו", "arrived"] },
  { id: "kids", keys: ["ילדים", "kids", "children"] },
  { id: "notes", keys: ["הערות", "הערה", "notes"] },
] as const;
type Col = (typeof GUEST_COLUMNS)[number]["id"];
/** כותרת שהיא צד ולא "שם": "חתן", "כלה", "צד החתן"… */
const SIDE_HEAD = /^(צד )?(ה)?(חתן|כלה)$/;
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

export function guessGuestColumns(headers: string[]) {
  const out: Partial<Record<Col, number>> = {};
  const used = new Set<number>();
  // קודם התאמה מדויקת ("סוג קבוצה" לא נתפס כ"קבוצה" של עמודה אחרת), אחר כך "מכיל"
  for (const exact of [true, false])
    headers.forEach((h, i) => {
      const t = norm(h);
      if (!t || used.has(i)) return;
      for (const c of GUEST_COLUMNS)
        if (out[c.id] === undefined && (c.keys as readonly string[]).some((k) => (exact ? t === k : k.length > 2 && t.includes(k)))) {
          out[c.id] = i;
          used.add(i);
          return;
        }
    });
  return out;
}
/** אישור הגעה מטקסט ("מגיע", "כן", "לא מגיע", "אולי") */
export function rsvpFrom(raw: unknown): GuestRsvp {
  const t = norm(raw);
  if (!t) return "pending";
  // "לא" לבד (בלי \b: בעברית \b לא עובד, ו"לא" נקלט כממתין. גיליון 7, 16.12)
  if (/^(לא|no)(\s|$|[.,!])|לא מגיע|לא יגיע|declin/.test(t)) return "no";
  if (/אולי|maybe/.test(t)) return "maybe";
  if (/מגיע|כן|מאשר|אישר|yes|✓|✔/.test(t)) return "yes";
  return "pending";
}
export function sideFrom(raw: unknown): GuestSide | undefined {
  const t = norm(raw);
  if (!t) return undefined;
  if (/חתן|groom/.test(t)) return "groom";
  if (/כלה|bride/.test(t)) return "bride";
  if (/משותף|שניהם|both|common/.test(t)) return "both";
  return undefined;
}
export const phoneKey = (p?: string) => {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.startsWith("972") ? "0" + d.slice(3) : d;
};
/** מפתח כפילות: טלפון, ואם אין, שם */
export const dupKey = (g: { name: string; phone?: string }) => (phoneKey(g.phone).length >= 9 ? "p:" + phoneKey(g.phone) : "n:" + norm(g.name));

/** שורות מקובץ → מוזמנים חדשים. שורה ראשונה = כותרות. בלי ריקות, בלי כפולים (גם מול הקיימים), עד המגבלה */
export function buildGuests(rows: string[][], existing: Pick<GuestCore, "name" | "phone">[], newId: () => string) {
  const res = { add: [] as GuestCore[], empty: 0, dup: 0, over: 0, clamped: 0, missingName: false };
  if (!rows.length) return { ...res, missingName: true };
  // שורת הכותרות: הראשונה עם עמודת שם (בחלק מהקבצים של רבר הכותרת בשורה 2, מתחת לכותרת של הטבלה)
  let headAt = rows.slice(0, 5).findIndex((r) => guessGuestColumns(r).name !== undefined);
  // קבצים שבהם הכותרת מעל השמות היא הצד ("חתן" / "כלה", גיליון 6: 8 מתוך 76 קבצים לא יובאו): העמודה היא השם, והצד ממנה
  let sideCols: { i: number; side: GuestSide }[] = [];
  if (headAt < 0) {
    headAt = rows.slice(0, 5).findIndex((r) => r.some((h) => SIDE_HEAD.test(norm(h))));
    if (headAt < 0) return { ...res, missingName: true };
    sideCols = rows[headAt].map((h, i) => ({ i, side: sideFrom(h) })).filter((x): x is { i: number; side: GuestSide } => SIDE_HEAD.test(norm(rows[headAt][x.i])) && !!x.side);
  }
  const map = guessGuestColumns(rows[headAt]);
  if (sideCols.length === 1) map.name = sideCols[0].i;
  rows = rows.slice(headAt);
  if (sideCols.length > 1) {
    // שתי רשימות זו ליד זו (חתן | כלה): כל שם הוא מוזמן, הצד לפי העמודה. שאר העמודות לא שייכות לאף אחד
    const out = { ...res };
    const seen2 = new Set(existing.map(dupKey));
    for (const r of rows.slice(1))
      for (const c of sideCols) {
        const name = String(r[c.i] ?? "").trim().replace(/^'/, "");
        if (!name) continue;
        const g = { id: newId(), name, side: c.side, count: 1, rsvp: "pending" as GuestRsvp };
        if (seen2.has(dupKey(g))) { out.dup++; continue; }
        if (out.add.length >= MAX_GUESTS - existing.length) { out.over++; continue; }
        seen2.add(dupKey(g));
        out.add.push(sanitizeGuest(g));
      }
    return out;
  }
  const seen = new Set(existing.map(dupKey));
  const room = MAX_GUESTS - existing.length;
  for (const r of rows.slice(1)) {
    const get = (c: Col) => (map[c] === undefined ? "" : String(r[map[c]!] ?? "").trim());
    if (!r.some((x) => String(x ?? "").trim())) continue; // שורה ריקה לגמרי: לא נספרת
    const name = get("name").replace(/^'/, "");
    if (!name) {
      res.empty++;
      continue;
    }
    const g = { id: newId(), name, phone: get("phone") || undefined, side: sideFrom(get("side")) ?? (sideCols.length === 1 ? sideCols[0].side : undefined), group_name: get("group_name") || undefined, count: Number(get("count")) || 1, rsvp: rsvpFrom(get("rsvp")), table_no: get("table_no") || undefined, arrived: get("arrived") || undefined, kids: get("kids") || undefined, notes: get("notes") || undefined };
    const k = dupKey(g);
    if (seen.has(k)) {
      res.dup++;
      continue;
    }
    if (res.add.length >= room) {
      res.over++;
      continue;
    }
    seen.add(k);
    // כמות / הגיעו / ילדים מעל 30: נשמר 30, אבל מדווח (לא בשקט)
    if ([g.count, g.arrived, g.kids].some((v) => Number(v) > 30)) res.clamped++;
    res.add.push(sanitizeGuest(g));
  }
  return res;
}
