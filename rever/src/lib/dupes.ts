/**
 * "⚠️ אולי כפול": חתונה יכולה להגיע מכמה אנשי קשר (כלה, חתן, הורים). הייבוא לא מאחד שמות שונים אלא מסמן.
 * כאן: איחוד שני לידים של אותה חתונה (זהה ל-mergeLeadRows_ ב-Code.gs, נבדק בבדיקות) ו"חתונות שונות".
 * בשרת זה רץ ב-Code.gs (lead_merge / lead_dup_dismiss); כאן רק לדמו (מצב מקומי) ולתצוגה.
 */
import { dupList, okList, type DupSuspect } from "./leadSheet";
import type { Contact, DB, Lead } from "./types";

export { dupList, okList };
export type { DupSuspect };

const LEAD_COLS: (keyof Lead)[] = [
  "id", "name", "phone", "email", "event_type", "event_date", "guests", "venue", "source", "status", "price", "next_followup", "followup_note", "pending_message", "last_contact", "notes", "assigned_to", "lost_reason", "contacts", "money_items", "money_plan", "created_at", "row_rev", "updated_by", "archived_at", "inquiry_at", "handling_status", "call_notes", "event_file_url", "preferred_date", "guests_text", "regions", "location_types", "guest_list_status", "liked_locations", "attractions", "venue_closed", "venue_min", "fb_status", "questionnaire_status", "khalif_notes", "rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat", "dup_suspect", "dup_ok", "guests_commit",
];
const LONG = new Set(["notes", "call_notes", "liked_locations", "attractions", "khalif_notes", "followup_note"]);
const LISTS = new Set(["regions", "location_types"]);
const SKIP = new Set(["id", "name", "phone", "contacts", "dup_suspect", "dup_ok", "row_rev", "updated_by", "created_at", "inquiry_at", "archived_at", "status", "handling_status"]);
export const ROLE_MAX = 40;
/** תפקידים נפוצים להצעה בחלון האיחוד */
export const CONTACT_ROLES = ["הכלה", "החתן", "אמא של הכלה", "אבא של הכלה", "אמא של החתן", "אבא של החתן", "חבר/ה"];

const list = (v: unknown): unknown[] => {
  try {
    const x = JSON.parse(String(v || "[]"));
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
};
const isEmpty = (v: unknown) => v === undefined || v === null || v === "";

export function mergeLeadRows(keep: Lead, other: Lead, role: string | undefined, newId: () => string): Lead {
  const out: Record<string, unknown> = { ...keep };
  const K = keep as unknown as Record<string, unknown>, O = other as unknown as Record<string, unknown>;
  for (const k of LEAD_COLS) {
    if (SKIP.has(k)) continue;
    const a = K[k], b = O[k];
    if (isEmpty(b)) continue;
    if (isEmpty(a)) {
      out[k] = b;
      continue;
    }
    if (String(a) === String(b)) continue;
    if (LONG.has(k)) out[k] = `${a}\n---\n${b}`;
    else if (LISTS.has(k)) out[k] = JSON.stringify([...new Set([...list(a), ...list(b)])]);
  }
  if (other.status === "won" && keep.status !== "won") {
    out.status = other.status;
    out.handling_status = other.handling_status || keep.handling_status || "";
  } else if (!keep.handling_status && other.handling_status) out.handling_status = other.handling_status;
  for (const x of ["created_at", "inquiry_at"] as const) if (other[x] && (!keep[x] || String(other[x]) < String(keep[x]))) out[x] = other[x];
  const key = (c: { phone?: string; name?: string }) => {
    const d = String(c.phone || "").replace(/\D/g, "").slice(-9);
    return (d.length >= 9 ? d : "") + "|" + String(c.name || "").replace(/\s+/g, " ").trim().toLowerCase(); // אותו טלפון + שם אחר (הורה מאותו מספר) = איש קשר נוסף
  };
  const seen = new Set([key({ phone: keep.phone, name: keep.name })]);
  const contacts: Contact[] = [];
  const add = (c: Partial<Contact> | null | undefined) => {
    if (!c || (!c.name && !c.phone)) return;
    const kk = key(c);
    if (seen.has(kk)) return;
    seen.add(kk);
    const o: Contact = { id: String(c.id || newId()), name: String(c.name || "").slice(0, 80) };
    if (c.role) o.role = String(c.role).slice(0, ROLE_MAX);
    if (c.phone) o.phone = String(c.phone).slice(0, 30);
    contacts.push(o);
  };
  (list(keep.contacts) as Contact[]).forEach(add);
  add({ name: other.name, phone: other.phone, role: role ? String(role).trim() : "" });
  (list(other.contacts) as Contact[]).forEach(add);
  out.contacts = contacts.length ? JSON.stringify(contacts) : "";
  const ids = new Set<string>(), sus: DupSuspect[] = [];
  for (const d of [...dupList(keep.dup_suspect), ...dupList(other.dup_suspect)]) {
    if (d.id === keep.id || d.id === other.id || ids.has(d.id)) continue;
    ids.add(d.id);
    sus.push({ id: d.id, reason: d.reason });
  }
  out.dup_suspect = sus.length ? JSON.stringify(sus) : "";
  const ok = okList(keep.dup_ok);
  for (const x of okList(other.dup_ok)) if (x !== keep.id && !ok.includes(x)) ok.push(x);
  if (!ok.includes("=" + other.id)) ok.push("=" + other.id); // "=" = אוחד לכאן (ייבוא חוזר ממלא את הכרטיס הזה)
  out.dup_ok = ok.length ? JSON.stringify(ok) : "";
  return out as unknown as Lead;
}

/** הלידים שהליד הזה אולי כפול שלהם (רק כאלה שעדיין קיימים) */
export function suspectsOf(l: Lead, leads: Lead[]): { lead: Lead; reason: string }[] {
  return dupList(l.dup_suspect)
    .map((d) => ({ lead: leads.find((x) => x.id === d.id)!, reason: d.reason }))
    .filter((x) => x.lead);
}

/** איזה כרטיס נשאר: זה שיש לו כרטיס אירוע, אחרת הנוכחי */
export function keepOf(a: Lead, b: Lead, db: Pick<DB, "event_plans">): { keep: Lead; other: Lead } | { error: string } {
  const pa = db.event_plans.some((p) => p.id === a.id), pb = db.event_plans.some((p) => p.id === b.id);
  if (pa && pb) return { error: "לשני הלידים יש כרטיס אירוע. אי אפשר לאחד אוטומטית" };
  return pb ? { keep: b, other: a } : { keep: a, other: b };
}

/** שדות שבגללם לא מאחדים כשהם שונים (חייב להתאים ל-MERGE_MUST_MATCH ב-Code.gs) */
const MERGE_MUST_MATCH: [keyof Lead, string][] = [["event_date", "תאריך האירוע"], ["price", "המחיר"], ["money_items", "הסכומים ללקוח"], ["money_plan", "תוכנית התשלומים"]];
const norm = (v: unknown) => (v === undefined || v === null || v === "" ? null : typeof v === "object" ? JSON.stringify(v) : String(v));
const emptyVal = (v: unknown) => [null, "[]", "{}"].includes(norm(v));
/** סיבה לא לאחד (שני אירועים / שתי עסקאות שונות), או null */
export function mergeConflict(keep: Lead, other: Lead): string | null {
  for (const [k, label] of MERGE_MUST_MATCH)
    if (!emptyVal(keep[k]) && !emptyVal(other[k]) && norm(keep[k]) !== norm(other[k])) return `לא מאחדים: ${label} שונה בין שני הלידים. תקנו באחד מהם ואז אחדו`;
  return null;
}

const CHILDREN = ["activities", "calendar_items", "payments", "expenses", "docs", "guests", "files", "tasks"] as const;
/** מצב מקומי (דמו): אותה פעולה כמו בשרת */
export function applyMergeLocal(db: DB, keepId: string, otherId: string, role: string | undefined, me: { id: string; name: string }, newId: () => string) {
  const keep = db.leads.find((l) => l.id === keepId), other = db.leads.find((l) => l.id === otherId);
  if (!keep || !other || keepId === otherId) throw new Error("הליד לא נמצא");
  const pk = db.event_plans.some((p) => p.id === keepId), po = db.event_plans.some((p) => p.id === otherId);
  if (pk && po) throw new Error("לשני הלידים יש כרטיס אירוע. אי אפשר לאחד אוטומטית");
  if (po) throw new Error("מאחדים לתוך הליד שיש לו כרטיס אירוע");
  const conflict = mergeConflict(keep, other);
  if (conflict) throw new Error(conflict);
  const row = { ...mergeLeadRows(keep, other, role, newId), row_rev: (Number(keep.row_rev) || 0) + 1, updated_by: me.name };
  db.leads = db.leads.filter((l) => l.id !== otherId).map((l) => {
    if (l.id === keepId) return row;
    const sus = dupList(l.dup_suspect);
    if (!sus.some((d) => d.id === otherId)) return l;
    const seen = new Set<string>(), out: DupSuspect[] = [];
    for (const d of sus) {
      const id = d.id === otherId ? keepId : d.id;
      if (!seen.has(id)) seen.add(id), out.push({ id, reason: d.reason });
    }
    return { ...l, dup_suspect: out.length ? JSON.stringify(out) : "" };
  });
  for (const t of CHILDREN) {
    const rows = (db as unknown as Record<string, { lead_id?: string }[] | undefined>)[t];
    if (rows) for (const r of rows) if (r.lead_id === otherId) r.lead_id = keepId;
  }
  const who = [String(other.name || "").slice(0, 80), other.phone, role ? `(${role.trim().slice(0, ROLE_MAX)})` : ""].filter(Boolean).join(" ");
  db.activities.push({ id: newId(), lead_id: keepId, kind: "note", text: "🔗 אוחד עם ליד כפול (אותה חתונה): " + who, at: new Date().toISOString(), by: me.id } as DB["activities"][number]);
}
export function applyDismissLocal(db: DB, aId: string, bId: string, me: { id: string; name: string }, newId: () => string) {
  const a = db.leads.find((l) => l.id === aId), b = db.leads.find((l) => l.id === bId);
  if (!a || !b || aId === bId) throw new Error("הליד לא נמצא");
  const now = new Date().toISOString();
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const sus = dupList(x.dup_suspect).filter((d) => d.id !== y.id);
    const ok = okList(x.dup_ok);
    if (!ok.includes(y.id)) ok.push(y.id);
    Object.assign(x, { dup_suspect: sus.length ? JSON.stringify(sus) : "", dup_ok: JSON.stringify(ok), row_rev: (Number(x.row_rev) || 0) + 1, updated_by: me.name });
    db.activities.push({ id: newId(), lead_id: x.id, kind: "note", text: `✓ לא כפול: חתונה אחרת מ"${String(y.name || "").slice(0, 80)}"`, at: now, by: me.id } as DB["activities"][number]);
  }
}
