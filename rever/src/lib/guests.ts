import type { Guest, GuestRsvp, GuestSide } from "./types";
import { safeCell } from "./xlsx";
import { MAX_GUESTS, dupKey, sanitizeGuest } from "../../supabase/functions/_shared/guestImport";
// ולידציה וייבוא מקובץ: משותף עם השרת (supabase/functions/_shared/guestImport.ts)
export { MAX_GUESTS, sanitizeGuest, GUEST_COLUMNS, guessGuestColumns, rsvpFrom, sideFrom, phoneKey, dupKey, buildGuests } from "../../supabase/functions/_shared/guestImport";

/**
 * רשימת מוזמנים: ולידציה, ייבוא מקובץ, סיכום וייצוא.
 * הולידציה ו-applyGuestBatch ממומשות גם ב-apps-script/Code.gs (sanitizeGuest_, applyGuestBatch_), והבדיקות משוות.
 */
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
/**
 * שמירה של הזוג (או ייבוא): הוספות/עדכונים ומחיקות, רק באירוע שלהם.
 * מזהה שקיים באירוע אחר = נדחה. lead_id ו-added_by נקבעים כאן, לא ממה שנשלח. עד MAX_GUESTS שורות לאירוע.
 */
/** מוזמן שהצוות הוסיף: הזוג לא עורך ולא מוחק (חייב להתאים ל-staffGuest_ ב-Code.gs) */
export const STAFF_GUEST_MSG = "את המוזמן הזה הוסיף הצוות. לשינוי פנו אלינו";
export const staffGuest = (g: { added_by?: unknown } | undefined) => !!g?.added_by && g.added_by !== "couple";
// הערות על מוזמן של הצוות לא תמיד מגיעות לזוג (מתג guest_notes), ולכן לא משוות אותן: הזוג ממילא לא משנה שורה של הצוות
const sameGuest = (g: Record<string, unknown>, prev: Record<string, unknown>) => GUEST_VIEW_FIELDS.every((k) => k === "rev" || k === "notes" || String(g[k] ?? "") === String(prev[k] ?? ""));

export function applyGuestBatch(existing: Guest[], all: { id: string; lead_id?: string }[], leadId: string, input: { upserts?: unknown; deletes?: unknown }, now: string, addedBy = "couple") {
  const ups = Array.isArray(input.upserts) ? input.upserts : [];
  const dels = Array.isArray(input.deletes) ? input.deletes.map(String) : [];
  if (ups.length > MAX_GUESTS || dels.length > MAX_GUESTS) throw new Error(`עד ${MAX_GUESTS} מוזמנים לאירוע`);
  const mine = new Map(existing.map((g) => [g.id, g]));
  const couple = addedBy === "couple";
  for (const id of dels) {
    if (!mine.has(id)) throw new Error("מוזמן לא נמצא");
    if (couple && staffGuest(mine.get(id))) throw new Error(STAFF_GUEST_MSG);
  }
  const rows: Guest[] = [];
  for (const u of ups) {
    const g = sanitizeGuest(u);
    const other = all.find((x) => x.id === g.id && x.lead_id !== leadId);
    if (other) throw new Error("מוזמן לא נמצא");
    const prev = mine.get(g.id);
    if (couple && prev && staffGuest(prev)) {
      if (sameGuest(g as unknown as Record<string, unknown>, prev as unknown as Record<string, unknown>)) continue; // אותו דבר בדיוק: לא נשמר
      throw new Error(STAFF_GUEST_MSG);
    }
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
/**
 * staffNotes: ההערה על מוזמן שהצוות הוסיף יוצאת לזוג רק כשהצוות הדליק "הערות הצוות על מוזמנים" (portal_sections.guest_notes === true).
 * ההערות שהזוג עצמו כתב תמיד חוזרות אליו. חייב להתאים ל-viewGuest_ ב-Code.gs
 */
export function viewGuest(g: Record<string, unknown>, opts: { staffNotes?: boolean } = {}) {
  const o: Record<string, unknown> = {};
  const staff = !!g.added_by && g.added_by !== "couple";
  for (const k of GUEST_VIEW_FIELDS) if (g[k] !== undefined && g[k] !== null && g[k] !== "" && !(k === "notes" && staff && opts.staffNotes !== true)) o[k] = g[k];
  o.added_by = staff ? "staff" : "couple";
  return o as unknown as Guest;
}

/* ───── ייבוא מקובץ ───── */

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
export const EXPORT_HEADER = ["שם מלא", "צד", "טלפון", "כמות מוזמנים", "סוג קבוצה", "שולחן", "אישורי הגעה", "הגיעו בפועל", "ילדים", "הערות"];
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
