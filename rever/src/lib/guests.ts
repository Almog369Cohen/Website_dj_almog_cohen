import type { Guest, GuestRsvp, GuestSide } from "./types";
import { safeCell } from "./xlsx";

/**
 * רשימת מוזמנים: ולידציה, ייבוא מקובץ, סיכום וייצוא.
 * הולידציה ו-applyGuestBatch ממומשות גם ב-apps-script/Code.gs (sanitizeGuest_, applyGuestBatch_), והבדיקות משוות.
 */
export const MAX_GUESTS = 1500;
export const GUEST_CONFLICT = "המוזמן עודכן בינתיים על ידי מישהו אחר. טענו את הגרסה החדשה, בדקו ונסו שוב";
export class GuestConflict extends Error {
  constructor() {
    super(GUEST_CONFLICT);
  }
}
/** בדיקת גרסה: מי ששומר שולח את הגרסה שראה +1. מוזמן חדש = 1 */
export function nextGuestRev(prev: { rev?: unknown } | null | undefined, sent: unknown) {
  if (!prev) return 1;
  const cur = Number(prev.rev) || 0;
  if (Number(sent) !== cur + 1) throw new GuestConflict();
  return cur + 1;
}
export const SIDES: Record<GuestSide, string> = { groom: "חתן", bride: "כלה", both: "משותף" };
export const RSVP: Record<GuestRsvp, string> = { pending: "ממתין", yes: "מגיע", no: "לא מגיע", maybe: "אולי" };
const LIM = { name: 80, phone: 20, group_name: 40, table_no: 10, notes: 200 };

const str = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** שורת מוזמן נקייה, או שגיאה בעברית */
export function sanitizeGuest(x: unknown): Omit<Guest, "lead_id" | "added_by" | "created_at"> {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const id = String(o.id ?? "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("מזהה מוזמן לא תקין");
  const name = str(o.name, LIM.name);
  if (!name) throw new Error("חסר שם למוזמן");
  const count = Math.round(Number(o.count ?? 1));
  const g: Omit<Guest, "lead_id" | "added_by" | "created_at"> = {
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

/**
 * שמירה של הזוג (או ייבוא): הוספות/עדכונים ומחיקות, רק באירוע שלהם.
 * מזהה שקיים באירוע אחר = נדחה. lead_id ו-added_by נקבעים כאן, לא ממה שנשלח. עד MAX_GUESTS שורות לאירוע.
 */
export function applyGuestBatch(existing: Guest[], all: { id: string; lead_id?: string }[], leadId: string, input: { upserts?: unknown; deletes?: unknown }, now: string, addedBy = "couple") {
  const ups = Array.isArray(input.upserts) ? input.upserts : [];
  const dels = Array.isArray(input.deletes) ? input.deletes.map(String) : [];
  if (ups.length > MAX_GUESTS || dels.length > MAX_GUESTS) throw new Error(`עד ${MAX_GUESTS} מוזמנים לאירוע`);
  const mine = new Map(existing.map((g) => [g.id, g]));
  for (const id of dels) if (!mine.has(id)) throw new Error("מוזמן לא נמצא");
  const rows: Guest[] = [];
  for (const u of ups) {
    const g = sanitizeGuest(u);
    const other = all.find((x) => x.id === g.id && x.lead_id !== leadId);
    if (other) throw new Error("מוזמן לא נמצא");
    const prev = mine.get(g.id);
    const rev = nextGuestRev(prev, (u as { rev?: unknown })?.rev);
    rows.push({ ...g, lead_id: leadId, added_by: prev?.added_by ?? addedBy, created_at: prev?.created_at ?? now, rev });
  }
  const after = new Set([...existing.map((g) => g.id), ...rows.map((g) => g.id)]);
  dels.forEach((id) => after.delete(id));
  if (after.size > MAX_GUESTS) throw new Error(`עד ${MAX_GUESTS} מוזמנים לאירוע`);
  return { upserts: rows, deletes: dels };
}

/** מה שהזוג מקבל: רשימה סגורה של שדות (עמודה חדשה בטבלה לא מגיעה לזוג אוטומטית). added_by רק "couple" / "staff" */
export const GUEST_VIEW_FIELDS = ["id", "name", "phone", "side", "group_name", "count", "rsvp", "table_no", "arrived", "kids", "notes", "rev"] as const;
export function viewGuest(g: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const k of GUEST_VIEW_FIELDS) if (g[k] !== undefined && g[k] !== null && g[k] !== "") o[k] = g[k];
  o.added_by = !g.added_by || g.added_by === "couple" ? "couple" : "staff";
  return o as unknown as Guest;
}

/* ───── ייבוא מקובץ ───── */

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
  if (/^(לא|no)\b|לא מגיע|לא יגיע|declin/.test(t)) return "no";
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
export function buildGuests(rows: string[][], existing: Pick<Guest, "name" | "phone">[], newId: () => string) {
  const res = { add: [] as Omit<Guest, "lead_id" | "added_by" | "created_at">[], empty: 0, dup: 0, over: 0, clamped: 0, missingName: false };
  if (!rows.length) return { ...res, missingName: true };
  // שורת הכותרות: הראשונה עם עמודת שם (בחלק מהקבצים של רבר הכותרת בשורה 2, מתחת לכותרת של הטבלה)
  const headAt = rows.slice(0, 5).findIndex((r) => guessGuestColumns(r).name !== undefined);
  if (headAt < 0) return { ...res, missingName: true };
  const map = guessGuestColumns(rows[headAt]);
  rows = rows.slice(headAt);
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
    const g = { id: newId(), name, phone: get("phone") || undefined, side: sideFrom(get("side")), group_name: get("group_name") || undefined, count: Number(get("count")) || 1, rsvp: rsvpFrom(get("rsvp")), table_no: get("table_no") || undefined, arrived: get("arrived") || undefined, kids: get("kids") || undefined, notes: get("notes") || undefined };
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
export function importMessage(r: { add: unknown[]; empty: number; dup: number; over: number; clamped?: number }) {
  const parts = [];
  if (r.dup) parts.push(`${r.dup} כפולים (אותו טלפון או שם)`);
  if (r.empty) parts.push(`${r.empty} שורות בלי שם`);
  if (r.over) parts.push(`${r.over} מעבר למגבלה של ${MAX_GUESTS}`);
  const msg = parts.length ? `דילגנו על ${parts.join(", ")}` : "";
  const clamp = r.clamped ? `ב-${r.clamped} שורות כמות / ילדים / הגיעו מעל 30: נשמר 30 (אפשר לפצל לכמה שורות)` : "";
  return [msg, clamp].filter(Boolean).join(". ");
}

/* ───── סיכום וייצוא ───── */

export function guestSummary(list: Guest[]) {
  const people = (f: (g: Guest) => boolean) => list.filter(f).reduce((s, g) => s + (Number(g.count) || 1), 0);
  return {
    arrived: list.reduce((s, g) => s + (Number(g.arrived) || 0), 0),
    kids: list.reduce((s, g) => s + (Number(g.kids) || 0), 0),
    rows: list.length,
    people: people(() => true),
    yes: people((g) => g.rsvp === "yes"),
    no: people((g) => g.rsvp === "no"),
    pending: people((g) => g.rsvp === "pending" || !g.rsvp),
    maybe: people((g) => g.rsvp === "maybe"),
    bySide: { groom: people((g) => g.side === "groom"), bride: people((g) => g.side === "bride"), both: people((g) => g.side === "both"), none: people((g) => !g.side) },
  };
}

/** "פורמט מוזמנים" של רבר: אותן עמודות ואותו סדר */
export const EXPORT_HEADER = ["שם מלא", "צד", "טלפון", "כמות", "סוג קבוצה", "שולחן", "אישורי הגעה", "הגיעו בפועל", "ילדים", "הערות"];
export const GUEST_SHEET = "Rever_Guest_Listt_Manager";
export const SUMMARY_SHEET = "טבלת_סיכום";
export function exportRows(list: Guest[]): (string | number)[][] {
  return [EXPORT_HEADER, ...[...list].sort((a, b) => a.name.localeCompare(b.name, "he")).map((g) => [g.name, g.side ? SIDES[g.side] : "", g.phone ?? "", Number(g.count) || 1, g.group_name ?? "", g.table_no ?? "", RSVP[g.rsvp ?? "pending"], g.arrived ?? "", g.kids ?? "", g.notes ?? ""])];
}
/** הלשונית השנייה בקובץ: סיכום */
export function summaryRows(list: Guest[]): (string | number)[][] {
  const s = guestSummary(list);
  return [
    ["סיכום", "כמות"],
    ["סה״כ מוזמנים (אנשים)", s.people],
    ["שורות", s.rows],
    ["מגיעים", s.yes],
    ["לא מגיעים", s.no],
    ["ממתינים", s.pending],
    ["אולי", s.maybe],
    ["הגיעו בפועל", s.arrived],
    ["ילדים", s.kids],
    ["צד חתן", s.bySide.groom],
    ["צד כלה", s.bySide.bride],
    ["משותף", s.bySide.both],
  ];
}
/** מהקובץ: הלשונית של רשימת המוזמנים (Rever_Guest_Listt_Manager), אחרת הראשונה שאינה הסיכום */
export function pickGuestSheet(sheets: { name: string; rows: string[][] }[]) {
  return (sheets.find((s) => s.name.trim() === GUEST_SHEET) ?? sheets.find((s) => s.name.trim() !== SUMMARY_SHEET) ?? sheets[0])?.rows ?? [];
}
/** CSV עם BOM (עברית נפתחת נכון באקסל), עם אותה הגנה מנוסחאות */
export function toCsv(rows: (string | number)[][]) {
  const q = (v: string | number) => {
    const s = typeof v === "number" ? String(v) : safeCell(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(q).join(",")).join("\r\n");
}
export const exportName = (eventName: string) => `מוזמנים - ${eventName.replace(/[\\/:*?"<>|]/g, "").trim() || "אירוע"}.xlsx`;
