import "server-only";
import type { DB, Member, Table } from "../types";
import { memberCan, TABLES } from "../types";
import { stripItemCosts } from "../money";
import { isSupplierLayout } from "../supplierView";
import { adminDb } from "./db";
import { makeClientSession, readSession, verifyClientSession } from "./session";
import { CLIENT_LOCK_STEPS_MIN, clientWait } from "../clientLock";

/** העמודות שמותר לכתוב לכל טבלה (כל השאר נזרק). */
const COLUMNS: Record<Table, string[]> = {
  leads: ["id", "name", "phone", "email", "event_type", "event_date", "guests", "venue", "source", "status", "price", "next_followup", "followup_note", "pending_message", "last_contact", "notes", "assigned_to", "lost_reason", "contacts", "money_items", "money_plan", "created_at", "row_rev", "updated_by", "archived_at", "inquiry_at", "handling_status", "call_notes", "event_file_url", "preferred_date", "guests_text", "regions", "location_types", "guest_list_status", "liked_locations", "attractions", "venue_closed", "venue_min", "fb_status", "questionnaire_status", "khalif_notes", "rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat", "dup_suspect", "dup_ok", "fee_show_client", "sheet_notes", "guests_commit"],
  activities: ["id", "lead_id", "kind", "text", "at", "by"],
  calendar_items: ["id", "kind", "title", "start", "location", "lead_id", "ends_at", "cat", "gcal_id", "row_rev"],
  templates: ["id", "name", "description", "body", "sort"],
  payments: ["id", "lead_id", "kind", "amount", "date", "method", "note", "row_rev"],
  expenses: ["id", "date", "amount", "category", "supplier", "note", "lead_id"],
  docs: ["id", "lead_id", "type", "number", "amount", "date", "status", "show_client"],
  settings: ["id", "business_name", "owner_name", "whatsapp_mode", "make_webhook_url", "vat_rate", "sheet_url", "sheet_map", "sheet_auto", "sheet_last_pull", "contact_phone", "calendar_cats", "labels", "lead_statuses", "task_template", "supplier_layout", "lead_views", "client_task_template", "check_template", "task_bundles"],
  members: ["id", "name", "title", "phone", "role", "can_prices", "can_finance", "can_delete", "can_templates", "can_portal", "can_admin_mode", "can_vault", "can_rules", "active", "created_at"],
  guests: ["id", "lead_id", "name", "phone", "side", "group_name", "count", "rsvp", "table_no", "arrived", "kids", "notes", "added_by", "created_at", "rev"],
  files: ["id", "lead_id", "supplier_id", "kind", "name", "path", "url", "size", "uploaded_by", "created_at", "kind_text"],
  tasks: ["id", "title", "assignee", "due", "status", "lead_id", "notes", "created_by", "created_at", "row_rev"],
  suppliers: ["id", "category", "name", "instagram", "phone", "notes", "active", "contract_url", "contract_note", "contract_until", "row_rev", "includes", "contact_name", "region", "price_min", "price_max", "social_url", "rever_price", "location", "location_type", "capacity", "venue_info", "price_per_head", "commission", "click_producer"],
  event_plans: ["id", "timeline", "suppliers", "checklist", "extra_checks", "check_meta", "contact_name", "contact_phone", "requests", "notes", "after", "portal_token", "portal_enabled", "portal_sections", "portal_seen_at", "client_steps", "payment_plan", "contract_status", "internal_notes", "portal_code", "portal_code_ver", "portal_fails", "portal_locked_until", "client_tasks", "client_tasks_rev", "partner_a", "partner_b", "dismissed_suggestions", "suggested_suppliers", "updated_at", "portal_seq", "row_rev", "updated_by", "supplier_layout", "gantt", "gantt_at", "drive_files", "gantt_rows"],
};
const PORTAL_FIELDS = ["portal_token", "portal_enabled", "portal_sections", "client_steps", "portal_code", "portal_code_ver"];
/** נכתבים רק דרך מסלולים ייעודיים (צפייה של הלקוח, כניסה, שמירת משימות), לא בשמירה רגילה */
/** שדות שבהם "האחרון קובע" (חותמות זמן שכל שמירה מעדכנת): לא נחשבים התנגשות. חייב להתאים ל-LWW_FIELDS ב-Code.gs */
const LWW_FIELDS = ["updated_at", "last_contact"];
const TEXT_LIMITS: Record<string, number> = { notes: 5000, requests: 5000, internal_notes: 5000, followup_note: 1000, pending_message: 5000, name: 200, venue: 200, contact_name: 120, body: 5000, title: 300, description: 1000, sheet_notes: 2000 };
const GUARDED = ["portal_seen_at", "portal_fails", "portal_locked_until", "portal_seq", "client_tasks", "client_tasks_rev", "dismissed_suggestions", "gantt", "gantt_at"];
const SERVER_ONLY = ["portal_fails", "portal_locked_until", "portal_seq"];
/** שדות הגישה של הלקוח. כל שינוי בהם חייב להעלות את portal_code_ver באחד (המסך עושה את זה) */
const ACCESS = ["portal_code", "portal_token", "portal_enabled"];
const norm = (v: unknown) => (v === undefined || v === null || v === "" ? null : v === true || v === "TRUE" ? true : v === false || v === "FALSE" ? false : String(v));
export const accessChanged = (row: Record<string, unknown>, prev: Record<string, unknown>) => ACCESS.some((k) => norm(row[k]) !== norm(prev[k]));
/**
 * עותק ישן של הדף לא יכול להחזיר קוד שהוחלף או להדליק דף שכובה:
 * גרסה נמוכה מהשמורה = ישן; שינוי בגישה בלי להעלות גרסה באחד = ישן.
 */
export const staleAccess = (row: Record<string, unknown>, prev: Record<string, unknown>) => {
  const inV = Number(row.portal_code_ver) || 0, cur = Number(prev.portal_code_ver) || 0;
  return inV < cur || (accessChanged(row, prev) && inV !== cur + 1);
};

/** עלויות ספקים: מי שאין לו הרשאת מחירים לא מקבל ולא משנה אותן */
/** שדות בספקי האירוע שרק מנהלים רואים ("הכספת"): עלות. חוזים גלויים לכל הצוות (החלטת אלמוג, 12.26) */
const PRIVATE_SUPPLIER = ["cost"];
/** שדות בקטלוג הספקים שרק מי שרואה מחירים מקבל ומשנה: המחיר / טווח המחיר (חייב להתאים ל-CATALOG_PRIVATE ב-Code.gs). החוזה גלוי לכל הצוות */
const CATALOG_PRIVATE: string[] = ["price_min", "price_max", "rever_price", "price_per_head", "commission", "click_producer"];
function stripCosts(json: unknown): string | undefined {
  if (typeof json !== "string") return undefined;
  try {
    return JSON.stringify((JSON.parse(json) as Record<string, unknown>[]).map((s) => omit(s, PRIVATE_SUPPLIER)));
  } catch {
    return json;
  }
}
/** מי שלא רואה עלות/חוזה ושומר את רשימת הספקים: הערכים הקיימים נשמרים לפי מזהה השורה */
function keepCosts(next: unknown, prev: unknown): string | null {
  if (typeof next !== "string") return null;
  try {
    const old = new Map(((prev ? JSON.parse(String(prev)) : []) as Record<string, unknown>[]).map((s) => [String(s.id), s]));
    return JSON.stringify(
      (JSON.parse(next) as Record<string, unknown>[]).map((s) => {
        const o = old.get(String(s.id));
        const out = omit(s, PRIVATE_SUPPLIER);
        for (const k of PRIVATE_SUPPLIER) if (o?.[k] !== undefined) out[k] = o[k];
        return out;
      }),
    );
  } catch {
    return null;
  }
}
/** טבלאות כספים (הרשאת כספים). הוצאות העסק = מאזן: מנהלים בלבד */
const FINANCE: Table[] = ["payments", "expenses", "docs"];
const ADMIN_ONLY: Table[] = ["expenses"];

const omit = (r: Record<string, unknown>, keys: string[]) => {
  const o = { ...r };
  for (const k of keys) delete o[k];
  return o;
};

export const isTable = (t: unknown): t is Table => typeof t === "string" && (TABLES as string[]).includes(t);

/** העובד המחובר לפי העוגייה, כפי שהוא כרגע במסד (כדי ששינוי הרשאה או השבתה ייכנסו לתוקף מיד). */
export async function currentMember(): Promise<Member | null> {
  return memberForSession(await readSession());
}
/** העובד לפי האסימון: פעיל, ובאותה גרסת קוד (קוד שהוחלף מנתק). נפרד כדי שאפשר לבדוק בלי בקשת HTTP */
export async function memberForSession(s: { sid: string; v: number } | null): Promise<Member | null> {
  if (!s) return null;
  const { data } = await adminDb().from("members").select("*").eq("id", s.sid).maybeSingle();
  if (!data || !data.active) return null;
  if ((Number(data.pin_ver) || 0) !== s.v) return null; // הקוד הוחלף: האסימון הישן לא עובר
  return publicMember(data);
}

export function publicMember(r: Record<string, unknown>): Member {
  return {
    id: r.id as string,
    name: r.name as string,
    title: (r.title as string) ?? undefined,
    phone: (r.phone as string) || undefined,
    role: r.role as Member["role"],
    can_prices: !!r.can_prices,
    can_finance: !!r.can_finance,
    can_delete: !!r.can_delete,
    can_templates: !!r.can_templates,
    can_portal: !!r.can_portal,
    active: !!r.active,
    has_pin: !!r.pin_hash,
    created_at: (r.created_at as string) ?? undefined,
  };
}

const stripNulls = (r: Record<string, unknown>) => {
  const o: Record<string, unknown> = {};
  for (const k in r) if (r[k] !== null && k !== "updated_at") o[k] = r[k];
  return o;
};
const maskMoney = (s: string) => s.replace(/₪\s?[\d,.]+/g, "₪•••");

/** קריאה: כל עובד מקבל רק את מה שמותר לו. מספרים לא נשלחים למי שאין לו הרשאה. */
export async function readAll(me: Member): Promise<DB> {
  const db = adminDb();
  const prices = memberCan(me, "prices");
  const finance = memberCan(me, "admin_mode");
  const out = {} as Record<Table, unknown[]>;
  await Promise.all(
    TABLES.map(async (t) => {
      if (FINANCE.includes(t) && !finance) return void (out[t] = []);
      if (ADMIN_ONLY.includes(t) && me.role !== "admin") return void (out[t] = []);
      const { data, error } = await db.from(t).select("*");
      if (error) throw new Error(`${t}: ${error.message}`);
      let rows = (data ?? []).map(stripNulls);
      if (t === "members") rows = (data ?? []).map((r) => publicMember(r) as unknown as Record<string, unknown>);
      // הערות מגיליון האירועים (sheet_notes) עלולות להכיל סכומים: כמו המחיר (חייב להתאים ל-loadAll_ ב-Code.gs)
      if (t === "leads" && !prices) rows = rows.map(({ price: _p, money_items: _i, money_plan: _m, sheet_notes: _n, ...r }) => r);
      // מחירים בלי כספים: המחיר והשורות, בלי עלויות ובלי תוכנית התשלומים (מה ששולם / נותר)
      if (t === "leads" && prices && !finance) rows = rows.map(({ money_plan: _m, ...r }) => ({ ...r, money_items: stripItemCosts(r.money_items) }));
      if (t === "files") {
        const { fileAllowed } = await import("../files");
        rows = rows.filter((r) => fileAllowed(me, memberCan(me, "prices"), r.kind));
      }
      if (t === "activities" && !finance) rows = rows.filter((r) => r.kind !== "payment");
      if (t === "activities" && !prices) rows = rows.map((r) => ({ ...r, text: maskMoney(String(r.text)) }));
      if (t === "settings" && me.role !== "admin") rows = rows.map(({ make_webhook_url: _w, ...r }) => r);
      if (t === "event_plans" && !finance) rows = rows.map((r) => ({ ...r, suppliers: stripCosts(r.suppliers) }));
      if (t === "suppliers" && !prices) rows = rows.map((r) => omit(r, CATALOG_PRIVATE));
      if (t === "suppliers") rows = rows.map((r) => omit(r, ["merge_moved"])); // פרטי איחוד: שרת בלבד
      // תוכנית תשלומים בלי התשלומים עצמם נראית כמו "באיחור": רק למי שרואה מחירים וגם כספים
      if (t === "event_plans" && !(prices && finance)) rows = rows.map(({ payment_plan: _pp, ...r }) => r);
      if (t === "event_plans") rows = rows.map((r) => omit(r, memberCan(me, "portal") ? SERVER_ONLY : [...SERVER_ONLY, "portal_token", "portal_code"]));
      out[t] = rows;
    }),
  );
  return out as unknown as DB;
}

import { dbError, DbUserError } from "../pgError";
export class Forbidden extends Error {}
/** נמחק (מצבה): שמירה ישנה לא מחזירה אותו */
export class Gone extends Forbidden {}
const GUEST_CONFLICT_MSG = "המוזמן עודכן בינתיים על ידי מישהו אחר. טענו את הגרסה החדשה, בדקו ונסו שוב";

/**
 * כתיבה: בדיקת הרשאה לפי טבלה + סינון עמודות.
 * base = השורה כפי שהמסך טען אותה. כשהוא נשלח, נכתבים רק השדות שהשתנו מולו (שמירות במקביל לא דורסות זו את זו).
 */
/** היסטוריה: הוספה בלבד; מי ומתי קובע השרת; סוגים מרשימה; עריכה: מנהלים (חייב להתאים ל-addActivity_ ב-Code.gs) */
export const ACTIVITY_KINDS = ["created", "message", "call", "status", "note", "meeting", "payment"];
async function addActivity(me: Member, input: Record<string, unknown>): Promise<{ notice?: string }> {
  const db = adminDb();
  const kind = String(input.kind ?? ""), text = String(input.text ?? "").trim(), lead = String(input.lead_id ?? "");
  if (!ACTIVITY_KINDS.includes(kind)) throw new Forbidden("סוג לא מוכר בהיסטוריה");
  if (!text) throw new Forbidden("חסר תיאור");
  if (text.length > 2000) throw new Forbidden("טקסט ארוך מדי (עד 2,000 תווים)");
  const { data: prev } = await db.from("activities").select("*").eq("id", String(input.id)).maybeSingle();
  if (prev) {
    if (prev.lead_id === lead && prev.kind === kind && String(prev.text) === text) return {};
    if (me.role !== "admin") throw new Forbidden("רק מנהלים עורכים את ההיסטוריה. אפשר להוסיף הערה חדשה");
    const { error } = await db.from("activities").update({ kind, text }).eq("id", prev.id);
    if (error) throw new Error(error.message);
    return {};
  }
  const { data: l } = await db.from("leads").select("id").eq("id", lead).maybeSingle();
  if (!l) throw new Forbidden("הליד לא נמצא");
  const { error } = await db.from("activities").insert({ id: String(input.id), lead_id: lead, kind, text, at: new Date().toISOString(), by: me.id });
  if (error) throw new Error(error.message);
  return {};
}

/**
 * שמירה שהתנגשה (merge3: שנינו שינינו אותו שדה, השינוי שלי נשמר): הערך שנדרס נכתב בהיסטוריה של הליד.
 * כספים = kind "payment" (גלוי רק עם הרשאת מחירים), בלי עלויות; שכר הפקה לא נרשם. חייב להתאים ל-logClash_ ב-Code.gs
 */
const CLASH_MONEY = ["price", "money_items", "money_plan", "payment_plan", "amount", "paid"];
const CLASH_FEE = ["rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat", "fee_show_client", "cost", "cost_paid"];
async function logClash(me: Member, table: string, row: Record<string, unknown>, prev: Record<string, unknown>, keys: string[]) {
  if (prev.updated_by && prev.updated_by === me.name) return; // אותו עובד בשני חלונות
  const db = adminDb();
  const lead = String(table === "leads" || table === "event_plans" ? row.id : (row.lead_id ?? prev.lead_id ?? ""));
  if (!lead) return;
  const { data: L } = await db.from("leads").select("id,deleted_at").eq("id", lead).maybeSingle();
  if (!L || L.deleted_at) return;
  keys = keys.filter((k) => !CLASH_FEE.includes(k));
  if (!keys.length) return;
  const money = FINANCE.includes(table as Table) || keys.some((k) => CLASH_MONEY.includes(k));
  const noCost = (v: unknown) => {
    try {
      return JSON.stringify((JSON.parse(String(v)) as Record<string, unknown>[]).map(({ cost: _c, cost_paid: _p, ...x }) => x));
    } catch {
      return v;
    }
  };
  const vals = keys.map((k) => {
    let v = prev[k];
    if (k === "money_items" || (k === "suppliers" && table === "event_plans")) v = noCost(v);
    let t = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (t.length > 400) t = t.slice(0, 400) + "…";
    return `${k}: ${t}`;
  });
  const text = `שינוי במקביל${money ? " (כספים)" : ""}: ${me.name} שמר על שינוי של ${prev.updated_by || "מישהו"}. הערך הקודם: ${vals.join(" · ")}`;
  await db.from("activities").insert({ id: crypto.randomUUID(), lead_id: lead, kind: money ? "payment" : "note", text: text.slice(0, 2000), at: new Date().toISOString(), by: me.id });
}

export async function writeRow(me: Member, table: Table, input: Record<string, unknown>, base?: Record<string, unknown> | null) {
  const db = adminDb();
  if (typeof input?.id !== "string" || !input.id) throw new Error("חסר id");
  if (table === "activities") return addActivity(me, input);
  const row: Record<string, unknown> = {};
  for (const c of COLUMNS[table]) if (c in input) row[c] = input[c] === undefined ? null : input[c];
  // שדות שנשלחו כ"לא קיימים" (undefined → נמחקו ב-JSON) צריכים להתאפס
  for (const c of COLUMNS[table]) if (!(c in input) && c !== "id") row[c] = null;
  let only: Set<string> | null = null; // השדות שנכתבים (null = כל השורה)
  const versioned = ["leads", "event_plans", "tasks", "calendar_items", "suppliers", "payments"].includes(table); // גרסת שורה: שמירות במקביל לא דורסות
  let curRev: number | null = null;
  let revNull = false; // שורה ישנה בלי גרסה
  let notice: string | undefined;
  const clash = { prev: {} as Record<string, unknown>, keys: [] as string[] }; // שדות ששנינו שינינו (הערך שנדרס → היסטוריה)
  // ליד / אירוע בלי בסיס (גרסה ישנה של המסך): כאילו בסיס ריק = מיזוג, לא דריסה של מה שמישהו אחר שמר (חייב להתאים ל-Code.gs)
  if ((table === "leads" || table === "event_plans") && (!base || typeof base !== "object")) base = { id: row.id };
  if (base && typeof base === "object") {
    const { data: cur } = await db.from(table).select("*").eq("id", row.id).maybeSingle();
    if (cur) {
      const { changedKeys, merge3, sameValue } = await import("../merge");
      only = new Set(changedKeys(row, base));
      for (const k of Object.keys(row)) if (k !== "id" && !only.has(k)) row[k] = cur[k] ?? null; // השאר: הערך העדכני מהמסד
      // שדה ששנינו שינינו מאז שנטען: מיזוג (רשימות לפי פריט, בתוך פריט לפי שדה). אותו דבר ממש: השינוי שלי נשמר + הודעה עדינה
      for (const k of only) {
        if (LWW_FIELDS.includes(k) || sameValue(cur[k], base[k])) continue; // חותמת זמן: האחרון קובע, לא התנגשות
        const m = merge3(base[k], row[k], cur[k]);
        row[k] = m.value;
        if (m.clash) notice = cur.updated_by && cur.updated_by !== me.name ? `${cur.updated_by} עדכן את זה עכשיו. השינוי שלך נשמר` : "עודכן גם בחלון אחר. השינוי שלך נשמר";
        if (m.clash) (clash.prev = cur), clash.keys.push(k);
      }
      if (versioned) (curRev = Number(cur.row_rev) || 0), (revNull = cur.row_rev == null);
    }
  }
  // ארכיון: להעביר לארכיון / לשחזר = רק מי שיש לו הרשאת מחיקה (חייב להתאים ל-Code.gs)
  if (table === "leads" && !memberCan(me, "delete") && (!only || only.has("archived_at"))) {
    const { data } = await db.from("leads").select("archived_at").eq("id", row.id).maybeSingle();
    const { sameValue } = await import("../merge");
    if (!sameValue(row.archived_at, data?.archived_at)) throw new Forbidden("אין הרשאה להעביר לארכיון");
  }
  if (versioned) {
    if (table === "leads" || table === "event_plans") {
      row.updated_by = me.name; // מי עדכן אחרון (להודעה "X עדכן את זה עכשיו")
      if (only) only.add("updated_by");
    }
    if (curRev === null) {
      const { data: cur } = await db.from(table).select("row_rev").eq("id", row.id).maybeSingle();
      curRev = cur ? Number(cur.row_rev) || 0 : null;
      revNull = !!cur && cur.row_rev == null;
    }
    row.row_rev = (curRev ?? 0) + 1;
    if (only) only.add("row_rev");
  }

  // טקסט חופשי: עד 5,000 תווים (חייב להתאים ל-TEXT_LIMITS ב-Code.gs); שדות JSON ארוכים: עד 200,000
  for (const [k, v] of Object.entries(row)) {
    const lim = TEXT_LIMITS[k] ?? 200000;
    if (typeof v === "string" && v.length > lim) throw new Forbidden(`טקסט ארוך מדי (עד ${lim.toLocaleString("en-US")} תווים)`);
  }
  if (TOMB.includes(table)) {
    const { data: cur } = await db.from(table).select("id").eq("id", row.id).maybeSingle();
    if (!cur && (await isTombstoned(table, String(row.id)))) throw new Gone("הפריט נמחק (אולי במכשיר אחר). השינוי לא נשמר");
  }
  if (FINANCE.includes(table) && !memberCan(me, "admin_mode")) throw new Forbidden("רק מי שיש לו הרשאת כספים יכול לעשות את זה");
  if (ADMIN_ONLY.includes(table) && me.role !== "admin") throw new Forbidden("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");
  if (table === "templates" && !memberCan(me, "templates")) throw new Forbidden("אין הרשאה לערוך תבניות");
  if ((table === "settings" || table === "members") && me.role !== "admin") throw new Forbidden("רק מנהלים יכולים לעשות את זה. אפשר לבקש ממנהל");

  if (table === "leads" && me.role !== "admin") {
    // הערות מגיליון האירועים: רק מנהל כותב (חייב להתאים ל-upsert_ ב-Code.gs)
    const { data } = await db.from("leads").select("sheet_notes").eq("id", row.id).maybeSingle();
    row.sheet_notes = data?.sheet_notes ?? null;
    if (only) only.delete("sheet_notes");
  }
  if (table === "leads") {
    // "אולי כפול": נקבע רק בייבוא ובפעולות שלו (חייב להתאים ל-Code.gs)
    const { data } = await db.from("leads").select("dup_suspect,dup_ok").eq("id", row.id).maybeSingle();
    row.dup_suspect = data?.dup_suspect ?? null;
    row.dup_ok = data?.dup_ok ?? null;
    if (only) only.delete("dup_suspect"), only.delete("dup_ok");
  }
  if (table === "leads" && !(memberCan(me, "prices") && memberCan(me, "admin_mode"))) {
    const { data } = await db.from("leads").select("price,money_items,money_plan").eq("id", row.id).maybeSingle();
    if (!memberCan(me, "prices")) {
      // מי שלא רואה סכומים לא יכול גם לשנות אותם: שומרים את הקיים
      row.price = data?.price ?? null;
      row.money_items = data?.money_items ?? null;
      row.money_plan = data?.money_plan ?? null;
    } else {
      // מחירים בלי כספים: תוכנית התשלומים ועלויות הספקים נשארות כמו שהיו (הוא גם לא מקבל אותן)
      const { keepItemCosts } = await import("../money");
      row.money_plan = data?.money_plan ?? null;
      row.money_items = keepItemCosts(row.money_items, data?.money_items);
    }
  }
  if (table === "settings" && !("make_webhook_url" in input)) delete row.make_webhook_url;
  if (table === "settings" && "labels" in row) row.labels = (await import("../labels")).sanitizeLabels(row.labels); // טקסטים ערוכים: טקסט רגיל בלבד
  if (table === "settings" && "client_task_template" in row) row.client_task_template = (await import("../tasks")).sanitizeClientTaskTemplate(row.client_task_template) || null;
  if (table === "settings" && "task_template" in row) row.task_template = (await import("../taskTemplate")).sanitizeTaskTemplate(row.task_template) || null;
  if (table === "guests") {
    const { sanitizeGuest, MAX_GUESTS, nextGuestRev, GuestConflict } = await import("../guests");
    let g;
    try {
      g = sanitizeGuest(row); // אחרי המיזוג עם המסד (שמירה חלקית)
    } catch (e) {
      throw new Forbidden((e as Error).message);
    }
    const { data: prev } = await db.from("guests").select("lead_id,added_by,created_at,rev").eq("id", row.id).maybeSingle();
    const lead = prev ? prev.lead_id : String(row.lead_id ?? "");
    const { data: L } = await db.from("leads").select("id").eq("id", lead).maybeSingle();
    if (!L) throw new Forbidden("האירוע לא נמצא");
    if (!prev) {
      const { count } = await db.from("guests").select("id", { count: "exact", head: true }).eq("lead_id", lead);
      if ((count ?? 0) >= MAX_GUESTS) throw new Forbidden(`עד ${MAX_GUESTS} מוזמנים לאירוע`);
    }
    for (const c of COLUMNS.guests) row[c] = (g as Record<string, unknown>)[c] ?? null;
    row.lead_id = lead; // מוזמן לא עובר אירוע
    row.added_by = prev ? prev.added_by : me.name;
    row.created_at = prev ? prev.created_at : new Date().toISOString();
    if (only) for (const k of ["lead_id", "added_by", "created_at"]) only.delete(k);
    let rev;
    try {
      rev = nextGuestRev(prev, input.rev);
    } catch (e) {
      if (e instanceof GuestConflict) throw new Conflict(e.message);
      throw e;
    }
    row.rev = rev;
    if (prev) {
      // השווה והחלף: רק אם הגרסה עדיין זו שקראנו (שמירה מקבילה של הזוג)
      const keys = only ? [...only, "rev"] : Object.keys(row);
      const patch = Object.fromEntries(keys.filter((k) => k in row && !["id", "lead_id", "added_by", "created_at"].includes(k)).map((k) => [k, row[k]]));
      const { data, error } = await db.from("guests").update(patch).eq("id", row.id).eq("rev", Number(prev.rev) || 0).select("id");
      if (error) throw dbError(error);
      if (!data?.length) throw new Conflict(GUEST_CONFLICT_MSG);
      return;
    }
  }
  if (table === "files") {
    const { checkFileRow, fileAllowed } = await import("../files");
    const { data } = await db.from("files").select("uploaded_by,created_at,path,lead_id,supplier_id,kind").eq("id", row.id).maybeSingle();
    if (!fileAllowed(me, memberCan(me, "prices"), row.kind) || (data && !fileAllowed(me, memberCan(me, "prices"), data.kind))) throw new Forbidden("חוזים, הצעות מחיר וקבלות: רק עם הרשאת מחירים");
    // מסמך קיים: השייכות והנתיב נשארים כמו שנשמרו (לא עובר לאירוע / ספק אחר, גם עם נתיב "מתאים")
    if (data) Object.assign(row, { lead_id: data.lead_id ?? null, supplier_id: data.supplier_id ?? null, path: data.path ?? null });
    if (data && only) only.delete("lead_id"), only.delete("supplier_id");
    const bad = checkFileRow(row);
    if (bad) throw new Forbidden(bad);
    row.uploaded_by = data ? data.uploaded_by : me.id; // מי העלה: קובע השרת
    row.created_at = data ? data.created_at : new Date().toISOString();
    if (data) row.path = data.path ?? null; // קובץ קיים לא עובר לנתיב אחר
    if (!data && row.path) {
      const { data: used } = await db.from("files").select("id").eq("path", row.path);
      if ((used ?? []).some((f: { id: string }) => f.id !== row.id)) throw new Forbidden("הקובץ כבר משויך למסמך אחר");
    }
    if (only) only.delete("uploaded_by"), only.delete("created_at"), only.delete("path");
  }
  if (table === "tasks") {
    // מי יצר: קובע השרת (חדשה = העובד המחובר; קיימת = לא משתנה)
    const { data } = await db.from("tasks").select("created_by,created_at").eq("id", row.id).maybeSingle();
    row.created_by = data ? data.created_by : me.id;
    row.created_at = data ? data.created_at : new Date().toISOString();
    if (!["open", "done"].includes(String(row.status))) row.status = "open";
    if (only) only.delete("created_by"), only.delete("created_at");
  }
  if (table === "suppliers" && !memberCan(me, "prices") && CATALOG_PRIVATE.length) {
    // חוזה של ספק: רק מנהלים. מי שלא רואה אותו לא יכול גם לשנות או למחוק אותו
    const { data } = await db.from("suppliers").select("*").eq("id", row.id).maybeSingle();
    for (const k of CATALOG_PRIVATE) row[k] = data?.[k] ?? null;
  }
  const plans = memberCan(me, "prices") && memberCan(me, "admin_mode");
  let resetLock = false;
  if (table === "event_plans") {
    const { data } = await db.from("event_plans").select("*").eq("id", row.id).maybeSingle();
    if (!memberCan(me, "admin_mode")) row.suppliers = keepCosts(row.suppliers, data?.suppliers);
    if (!plans) row.payment_plan = data?.payment_plan ?? null; // תוכנית תשלומים = סכומים
    const keepPortal = !memberCan(me, "portal") || (data && staleAccess(row, data)); // אין הרשאה / עותק ישן של הדף
    if (keepPortal) for (const k of PORTAL_FIELDS) row[k] = data?.[k] ?? null;
    resetLock = !!data && !keepPortal && accessChanged(row, data); // קוד חדש מבטל נעילה
    // תצוגת ספקים לזוג: רק מנהל משנה (חייב להתאים ל-Code.gs upsert_)
    if ("supplier_layout" in row) {
      row.supplier_layout = isSupplierLayout(row.supplier_layout) ? row.supplier_layout : null;
      if (me.role !== "admin" && (row.supplier_layout ?? null) !== ((data?.supplier_layout || null) as unknown)) throw new Forbidden("רק מנהל בוחר את תצוגת הספקים לזוג");
    }
  }
  if (table === "settings" && "lead_views" in row) row.lead_views = JSON.stringify((await import("../leadFilters")).sanitizeLeadViews(row.lead_views));
  if (table === "settings" && "supplier_layout" in row) row.supplier_layout = isSupplierLayout(row.supplier_layout) ? row.supplier_layout : null;
  if (table === "event_plans") for (const k of GUARDED) delete row[k]; // נשמר הערך הקיים
  if (table === "event_plans" && "gantt_rows" in row) row.gantt_rows = (await import("../../../supabase/functions/_shared/ganttRows")).rowsJson(row.gantt_rows) || null; // "📊 גאנט האירוע": רשימה סגורה של שדות (חייב להתאים ל-Code.gs)
  if (resetLock) Object.assign(row, { portal_fails: 0, portal_locked_until: null });
  if (resetLock && only) only.add("portal_fails").add("portal_locked_until");
  if (table === "members") {
    if (row.id === me.id && (row.role !== "admin" || row.active === false)) throw new Forbidden("אי אפשר להוריד לעצמך הרשאת מנהל");
    for (const k of ["can_prices", "can_finance", "can_delete", "can_templates", "can_portal", "active"]) row[k] = !!row[k];
    if (!["admin", "team"].includes(row.role as string)) row.role = "team";
  }
  if (only) {
    // רק מה שהשתנה (אחרי כל הבדיקות למעלה, שיכולות להחזיר שדה לערך הקיים)
    const patch = Object.fromEntries([...only].filter((k) => k in row).map((k) => [k, row[k]]));
    if (!Object.keys(patch).filter((k) => k !== "row_rev" && k !== "updated_by").length) return {};
    let q = db.from(table).update(patch).eq("id", row.id);
    if (versioned && curRev !== null) q = revNull ? q.is("row_rev", null) : q.eq("row_rev", curRev); // השווה והחלף: מישהו שמר בינתיים = התנגשות, המסך שולח שוב
    const { data, error } = await q.select("id");
    if (error) throw dbError(error);
    if (versioned && !(data ?? []).length) throw new Conflict("מישהו אחר עדכן בדיוק עכשיו. נסו שוב");
    if (clash.keys.length) await logClash(me, table, row, clash.prev, clash.keys);
    return { notice };
  }
  if (versioned && curRev !== null) {
    // שורה קיימת בלי בסיס (עותק ישן של המסך): עדיין בהשווה והחלף
    const q0 = db.from(table).update(row).eq("id", row.id);
    const { data, error } = await (revNull ? q0.is("row_rev", null) : q0.eq("row_rev", curRev)).select("id");
    if (error) throw dbError(error);
    if (!(data ?? []).length) throw new Conflict("מישהו אחר עדכן בדיוק עכשיו. נסו שוב");
    return { notice };
  }
  const { error } = await db.from(table).upsert(row);
  if (error) throw dbError(error);
  return { notice };
}

/** מחיקות: "מצבה" כדי ששמירה ישנה (תור / מכשיר אחר) לא תחזיר את השורה (חייב להתאים ל-tombstone_ ב-Code.gs) */
const TOMB = ["tasks", "calendar_items", "suppliers", "payments", "guests"];
async function tombstone(table: string, id: string, by: string) {
  const { error } = await adminDb().from("tombstones").upsert({ id: `${table}:${id}`, tbl: table, row_id: id, at: new Date().toISOString(), by }, { onConflict: "id" });
  if (error) throw dbError(error);
}
async function isTombstoned(table: string, id: string) {
  if (!TOMB.includes(table)) return false;
  const { data } = await adminDb().from("tombstones").select("id").eq("id", `${table}:${id}`).maybeSingle();
  return !!data;
}

export async function deleteRow(me: Member, table: Table, id: string) {
  if (table === "guests") {
    // מחיקת מוזמן: עם הרשאת מחיקה, או מי שהוסיף אותו (חייב להתאים ל-remove_ ב-Code.gs)
    const { data: g0 } = await adminDb().from("guests").select("added_by").eq("id", id).maybeSingle();
    if (!g0 || !(memberCan(me, "delete") || g0.added_by === me.name)) throw new Forbidden("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
    const { error } = await adminDb().from("guests").delete().eq("id", id);
    if (error) throw dbError(error);
    await tombstone("guests", id, me.id);
    return;
  }
  if (table === "files") {
    const { fileAllowed } = await import("../files");
    const { data } = await adminDb().from("files").select("kind").eq("id", id).maybeSingle();
    if (data && !fileAllowed(me, memberCan(me, "prices"), data.kind)) throw new Forbidden("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
  }
  if (table === "files" && !memberCan(me, "delete")) {
    const { data } = await adminDb().from("files").select("uploaded_by").eq("id", id).maybeSingle();
    if (data?.uploaded_by !== me.id) throw new Forbidden("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
    const { error } = await adminDb().from("files").delete().eq("id", id);
    if (error) throw dbError(error);
    return;
  }
  if (table === "tasks" && !memberCan(me, "delete")) {
    // משימת צוות: מי שיצר אותה יכול למחוק גם בלי הרשאת מחיקה
    const { data } = await adminDb().from("tasks").select("created_by").eq("id", id).maybeSingle();
    if (data?.created_by !== me.id) throw new Forbidden("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
    const { error } = await adminDb().from("tasks").delete().eq("id", id);
    if (error) throw dbError(error);
    await tombstone("tasks", id, me.id);
    return;
  }
  const ok =
    table === "templates"
      ? memberCan(me, "templates")
      : table === "members"
        ? me.role === "admin" && id !== me.id
        : table === "settings"
          ? false
          : ADMIN_ONLY.includes(table)
            ? me.role === "admin" && memberCan(me, "delete")
            : table === "event_plans"
            ? me.role === "admin"
            : table === "leads"
            ? me.role === "admin" && !!(await adminDb().from("leads").select("archived_at").eq("id", id).maybeSingle()).data?.archived_at // ליד נמחק עם הכרטיס, המוזמנים, המסמכים והתשלומים: רק מנהל, ורק מהארכיון
            : FINANCE.includes(table)
            ? memberCan(me, "admin_mode") && memberCan(me, "delete")
            : table === "activities"
              ? me.role === "admin" // היסטוריה: רק מנהלים מוחקים (חייב להתאים ל-Code.gs)
              : memberCan(me, "delete");
  if (!ok) throw new Forbidden("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
  if (table === "members") {
    const { data } = await adminDb().from("members").select("id").eq("role", "admin").eq("active", true);
    if ((data ?? []).length <= 1 && data?.[0]?.id === id) throw new Forbidden("חייב להישאר מנהל אחד");
  }
  const { error } = await adminDb().from(table).delete().eq("id", id);
  if (error) throw dbError(error);
  if (TOMB.includes(table)) await tombstone(table, id, me.id);
}

/* ───────────── הלקוח (הזוג) ───────────── */

/** צפייה של הלקוח נרשמת בהיסטוריה, לכל היותר פעם ב-6 שעות */
export const SEEN_TEXT = "👀 הלקוח צפה בדף האירוע";
export const seenLogDue = (prev: unknown, now: string) => !prev || +new Date(now) - +new Date(String(prev)) >= 6 * 3600e3;

/**
 * דף הזוג: רק העמודות ש-clientView צריך (לא select("*")), כך שעמודה חדשה / פנימית לא נטענת בכלל.
 * payments / docs לא בשימוש ב-clientView: לא נטענים. עמודה ש-clientView יתחיל לקרוא צריכה להיכנס כאן (אחרת: לא מוצגת)
 */
export const VIEW_LEAD_COLS = ["id", "name", "event_type", "event_date", "venue", "guests", "assigned_to", "status", "archived_at", "deleted_at", "price", "money_items", "money_plan", "fee_type", "fee_value", "fee_vat", "fee_show_client"];
export const VIEW_PLAN_COLS = ["id", "gantt", "gantt_rows", "portal_enabled", "portal_token", "portal_code_ver", "portal_sections", "client_steps", "client_tasks", "client_tasks_rev", "dismissed_suggestions", "contact_name", "requests", "supplier_layout", "suppliers", "suggested_suppliers", "timeline", "checklist", "extra_checks", "after", "check_meta", "contract_status", "partner_a", "partner_b", "updated_at"];
export const VIEW_SETTINGS_COLS = ["id", "business_name", "contact_phone", "labels", "supplier_layout", "vat_rate", "client_task_template"];
async function buildView(plan: Record<string, unknown>) {
  const { clientView } = await import("../portal");
  const db = adminDb();
  type Rec = Record<string, unknown>;
  const [{ data: leadRaw }, { data: settingsRaw }, { data: members }, { data: catalog }] = await Promise.all([
    db.from("leads").select(VIEW_LEAD_COLS.join(",")).eq("id", plan.id).maybeSingle(),
    db.from("settings").select(VIEW_SETTINGS_COLS.join(",")),
    db.from("members").select("id,name,title,phone"),
    db.from("suppliers").select("id,category,name,instagram,includes"), // בלי טלפון והערות
  ]);
  const lead = leadRaw as unknown as Rec | null, settings = settingsRaw as unknown as Rec[] | null;
  if (!lead || lead.status !== "won" || lead.archived_at || lead.deleted_at) return null;
  const clean = (rows: Record<string, unknown>[] | null) => (rows ?? []).map(stripNulls);
  const onlyCols = (o: Record<string, unknown>, cols: string[]) => Object.fromEntries(cols.filter((k) => k in o).map((k) => [k, o[k]]));
  return clientView({
    lead: stripNulls(lead) as never,
    plan: stripNulls(onlyCols(plan, VIEW_PLAN_COLS)) as never,
    db: {
      payments: [], docs: [], settings: clean(settings) as never, members: clean(members) as never,
      suppliers: clean(catalog).map((c) => ({ id: c.id, category: c.category, name: c.name, instagram: c.instagram, includes: c.includes })) as never,
    },
  });
}

/** האירוע של הזוג לפי האסימון שלו (קוד חדש מנתק אסימונים ישנים) */
async function planBySession(session: unknown) {
  const s = verifyClientSession(session);
  if (!s) return null;
  const { data: plan } = await adminDb().from("event_plans").select("*").eq("id", s.pid).maybeSingle();
  if (!plan || !plan.portal_enabled || (Number(plan.portal_code_ver) || 0) !== s.v) return null;
  return plan as Record<string, unknown>;
}

/** תצוגה מקדימה לצוות (הקישור הסודי): קריאה בלבד, לא נרשמת צפייה */
export async function portalPreview(token: string, me: Member | null) {
  if (!me || !token || token.length < 20) return null; // רק עובד מחובר
  const { forStaffPreview } = await import("../portal");
  const v = await previewByToken(token);
  return v && forStaffPreview(v, memberCan(me, "prices") && memberCan(me, "admin_mode"));
}
async function previewByToken(token: string) {
  const { data: plan } = await adminDb().from("event_plans").select(VIEW_PLAN_COLS.join(",")).eq("portal_token", token).maybeSingle();
  const p = plan as unknown as Record<string, unknown> | null;
  if (!p || !p.portal_enabled) return null;
  return buildView(p);
}

/** עדכון "השווה והחלף": מצליח רק אם השדה עדיין בערך שקראנו. מונע מרוץ בין בקשות שמגיעות במקביל. */
async function casPlan(id: unknown, field: string, expected: unknown, patch: Record<string, unknown>) {
  const base = adminDb().from("event_plans").update(patch).eq("id", id);
  const q = expected === null || expected === undefined ? base.is(field, null) : base.eq(field, expected);
  const { data, error } = await q.select("id");
  if (error) throw dbError(error);
  return (data ?? []).length > 0;
}

/**
 * הזוג נכנס מהקישור האישי שלו + קוד. כל ניסיון "נשמר בתור" באופן אטומי לפני שבודקים את הקוד,
 * כך שגם אלף בקשות במקביל מקבלות לכל היותר 5 בדיקות קוד לפני נעילה של 15 דקות.
 */
export async function portalLogin(token: unknown, code: unknown) {
  const { checkLoginInput, findByToken, CLIENT_LOGIN_ERROR, CLIENT_LOCKED_ERROR, CLIENT_LINK_INACTIVE, CLIENT_MAX_TRIES, CLIENT_LOCK_MIN } = await import("../portal");
  let t: string, c: string;
  try {
    ({ token: t, code: c } = checkLoginInput(token, code));
  } catch (e) {
    throw new Forbidden((e as Error).message);
  }
  const db = adminDb();
  const { data: row } = await db.from("event_plans").select("*").eq("portal_token", t).maybeSingle();
  const { data: lead } = row ? await db.from("leads").select("id,status,archived_at").eq("id", row.id).maybeSingle() : { data: null };
  const plan = row && findByToken(lead ? [lead as never] : [], [stripNulls(row) as never], t);
  if (!plan && row?.portal_enabled && lead && (lead.status !== "won" || lead.archived_at)) throw new Forbidden((await import("../portal")).CLIENT_PAGE_INACTIVE);
  if (!plan) throw new Forbidden(CLIENT_LINK_INACTIVE);
  let reserved = false, lockMin = 0, fails = 0;
  for (let i = 0; i < 10 && !reserved; i++) {
    const { data: cur } = await db.from("event_plans").select("portal_fails,portal_locked_until").eq("id", plan.id).maybeSingle();
    const now = Date.now();
    const until = cur?.portal_locked_until ? +new Date(String(cur.portal_locked_until)) : 0;
    if (until > now) throw new Forbidden(until - now <= CLIENT_LOCK_MIN * 60000 ? CLIENT_LOCKED_ERROR : `יותר מדי ניסיונות. אפשר לנסות שוב בעוד ${clientWait(until - now)}, או לבקש מאיתנו קוד חדש`);
    // נעילה מדורגת (חייב להתאים ל-portalLogin_ ב-Code.gs): המונה לא מתאפס אחרי נעילה; כל 5 טעויות = רבע שעה, שעה, 24 שעות
    fails = (Number(cur?.portal_fails) || 0) + 1;
    const step = fails % CLIENT_MAX_TRIES === 0 ? fails / CLIENT_MAX_TRIES : 0;
    lockMin = step ? CLIENT_LOCK_STEPS_MIN[Math.min(step, CLIENT_LOCK_STEPS_MIN.length) - 1] : 0;
    reserved = await casPlan(plan.id, "portal_fails", cur?.portal_fails ?? null, {
      portal_fails: fails,
      portal_locked_until: lockMin ? new Date(now + lockMin * 60000).toISOString() : null,
    });
  }
  if (!reserved) throw new Forbidden(CLIENT_LOGIN_ERROR);
  if (!plan.portal_code || String(plan.portal_code) !== c) {
    if (lockMin) await db.from("activities").insert({ id: crypto.randomUUID(), lead_id: plan.id, kind: "note", text: `🔒 ניסיונות כניסה שגויים לדף הזוג: ${fails} ברצף. הכניסה נעולה ל${clientWait(lockMin * 60000)}`, at: new Date().toISOString() });
    throw new Forbidden(CLIENT_LOGIN_ERROR);
  }
  await db.from("event_plans").update({ portal_fails: 0, portal_locked_until: null }).eq("id", plan.id);
  return { session: makeClientSession(plan.id, Number(plan.portal_code_ver) || 0) };
}

/** המוזמנים של הזוג: רק של האירוע שלהם, ורק כשהחלק פתוח */
async function guestsPlan(session: unknown) {
  const plan = await planBySession(session);
  if (!plan) throw new Forbidden("נדרשת כניסה מחדש");
  const { data: lead } = await adminDb().from("leads").select("id,status,archived_at").eq("id", plan.id).maybeSingle();
  if (!lead) throw new Forbidden("נדרשת כניסה מחדש");
  if (lead.status !== "won" || lead.archived_at) throw new Forbidden((await import("../portal")).CLIENT_PAGE_INACTIVE);
  let sec: Record<string, unknown> = {};
  try {
    sec = JSON.parse(String(plan.portal_sections || "{}")) ?? {};
  } catch {}
  if (sec.guests !== true) throw new Forbidden("רשימת המוזמנים לא פתוחה"); // כבוי עד שהצוות מדליק במפורש
  return plan;
}
export async function portalGuests(session: unknown) {
  const plan = await guestsPlan(session);
  const { MAX_GUESTS, GUEST_VIEW_FIELDS, viewGuest } = await import("../guests");
  const { data } = await adminDb().from("guests").select([...GUEST_VIEW_FIELDS, "added_by"].join(",")).eq("lead_id", plan.id);
  const staffNotes = (JSON.parse(String(plan.portal_sections || "{}")) ?? {}).guest_notes === true;
  return { guests: ((data ?? []) as unknown as Record<string, unknown>[]).map((g) => viewGuest(g, { staffNotes })), max: MAX_GUESTS };
}
export async function portalGuestsSave(session: unknown, input: { upserts?: unknown; deletes?: unknown }) {
  const plan = await guestsPlan(session);
  return saveGuestBatch(String(plan.id), input, "couple");
}
/** הצוות: שמירה באצווה (ייבוא / עריכה) באירוע אחד. נוסף על ידי = העובד */
export async function staffGuestsSave(me: Member, leadId: unknown, input: { upserts?: unknown; deletes?: unknown }) {
  const { data: lead } = await adminDb().from("leads").select("id").eq("id", String(leadId ?? "")).maybeSingle();
  if (!lead) throw new Forbidden("האירוע לא נמצא");
  const dels = Array.isArray(input.deletes) ? input.deletes.map(String) : [];
  if (dels.length && !memberCan(me, "delete")) {
    const { data } = await adminDb().from("guests").select("id,added_by").in("id", dels);
    if (dels.some((id) => (data ?? []).find((g: { id: string; added_by?: string }) => g.id === id)?.added_by !== me.name)) throw new Forbidden("אין הרשאה למחוק את זה. אפשר לבקש ממנהל");
  }
  return saveGuestBatch(String(lead.id), input, me.name);
}
async function saveGuestBatch(leadId: string, input: { upserts?: unknown; deletes?: unknown }, addedBy: string) {
  const { applyGuestBatch, GuestConflict } = await import("../guests");
  const db = adminDb();
  const { data: mine } = await db.from("guests").select("*").eq("lead_id", leadId);
  const ids = (Array.isArray(input.upserts) ? input.upserts : []).map((u) => String((u as { id?: unknown })?.id ?? "")).filter(Boolean);
  // מזהה שכבר קיים באירוע אחר: נדחה (בודקים רק את המזהים שנשלחו)
  const others: { id: string; lead_id: string }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("guests").select("id,lead_id").in("id", ids.slice(i, i + 200));
    others.push(...((data ?? []) as { id: string; lead_id: string }[]));
  }
  let r;
  try {
    r = applyGuestBatch((mine ?? []).map(stripNulls) as never, others, leadId, input, new Date().toISOString(), addedBy);
  } catch (e) {
    if (e instanceof GuestConflict) throw new Conflict(e.message);
    throw new Forbidden((e as Error).message);
  }
  const known = new Map((mine ?? []).map((m) => [String(m.id), Number(m.rev) || 0]));
  // מוזמן שנמחק ועכשיו מגיעה עליו שמירה ישנה: לא חוזר
  const newIds = r.upserts.filter((g) => !known.has(g.id)).map((g) => "guests:" + g.id);
  const dead = new Set<string>();
  for (let i = 0; i < newIds.length; i += 500) {
    const { data } = await db.from("tombstones").select("row_id").in("id", newIds.slice(i, i + 500));
    for (const x of data ?? []) dead.add(String(x.row_id));
  }
  const fresh = r.upserts.filter((g) => !known.has(g.id) && !dead.has(g.id));
  for (let i = 0; i < fresh.length; i += 500) {
    const { error } = await db.from("guests").insert(fresh.slice(i, i + 500));
    if (error) throw dbError(error);
  }
  // קיימים: השווה והחלף לפי גרסה (מישהו אחר שמר בינתיים = לא דורסים)
  for (const g of r.upserts.filter((g) => known.has(g.id))) {
    const { data, error } = await db.from("guests").update(g).eq("id", g.id).eq("lead_id", leadId).eq("rev", known.get(g.id)!).select("id");
    if (error) throw dbError(error);
    if (!data?.length) throw new Conflict(GUEST_CONFLICT_MSG);
  }
  for (const id of r.deletes) {
    await db.from("guests").delete().eq("id", id).eq("lead_id", leadId);
    await tombstone("guests", id, addedBy);
  }
  return { ok: true, count: known.size + fresh.length - r.deletes.length, gone: dead.size };
}

/** הדף של הזוג (אחרי כניסה). רושם צפייה. */
/** ליד שסומן "לא רלוונטי": הודעה ("הדף אינו פעיל"), לא חזרה למסך הקוד */
async function assertWon(planId: unknown) {
  const { data: lead } = await adminDb().from("leads").select("status,archived_at").eq("id", planId).maybeSingle();
  if (lead && (lead.status !== "won" || lead.archived_at)) throw new Forbidden((await import("../portal")).CLIENT_PAGE_INACTIVE);
}
export async function portalView(session: unknown) {
  const plan = await planBySession(session);
  if (!plan) return null;
  await assertWon(plan.id);
  const view = await buildView(plan);
  if (!view) return null;
  const db = adminDb();
  const now = new Date().toISOString();
  const prev = plan.portal_seen_at;
  // "נצפה לאחרונה" לכל היותר פעם ב-10 דקות (כמו Code.gs), כדי שרענון לא יכתוב בכל פעם
  if (!prev || +new Date(now) - +new Date(String(prev)) >= 10 * 60e3) {
    await db.from("event_plans").update({ portal_seen_at: now }).eq("id", plan.id);
    if (seenLogDue(prev, now)) await db.from("activities").insert({ id: crypto.randomUUID(), lead_id: plan.id, kind: "note", text: SEEN_TEXT, at: now });
  }
  return view;
}

/** שמירת המשימות של הזוג: הפעולה היחידה שהלקוח כותב. רק client_tasks / rev / הצעות שנסגרו. */
export async function portalTasksSave(session: unknown, input: { tasks: unknown; dismissed?: unknown; rev: unknown }) {
  const plan = await planBySession(session);
  if (!plan) throw new Forbidden("נדרשת כניסה מחדש");
  const { data: lead } = await adminDb().from("leads").select("id,status,archived_at").eq("id", plan.id).maybeSingle();
  if (!lead) throw new Forbidden("נדרשת כניסה מחדש");
  if (lead.status !== "won" || lead.archived_at) throw new Forbidden((await import("../portal")).CLIENT_PAGE_INACTIVE);
  return saveTasks(plan, input, { client: true });
}

/** שמירת משימות מהצוות (כרטיס האירוע). כל עובד יכול: אין בהן סכומים. */
export async function staffTasksSave(_me: Member, id: string, input: { tasks: unknown; dismissed?: unknown; rev: unknown }) {
  const { data: plan } = await adminDb().from("event_plans").select("*").eq("id", id).maybeSingle();
  return saveTasks((plan ?? { id }) as Record<string, unknown>, input, { client: false }, !!plan);
}

async function saveTasks(plan: Record<string, unknown>, input: { tasks: unknown; dismissed?: unknown; rev: unknown }, opts: { client: boolean }, exists = true) {
  const { applyClientTasks, mergeTasksLog, TasksConflict } = await import("../portal");
  const { TASKS_LOG_PREFIX } = await import("../tasks");
  const db = adminDb();
  let r;
  try {
    r = applyClientTasks(stripNulls(plan) as never, input, opts);
  } catch (e) {
    if (e instanceof TasksConflict) throw new Conflict(e.message);
    throw new Forbidden(e instanceof Error ? e.message : String(e));
  }
  // נכתב רק אם הגרסה עדיין זו שבדקנו (שני שומרים במקביל: אחד מקבל "התנגשות")
  if (!exists) {
    const { error } = await db.from("event_plans").upsert({ id: plan.id, ...r.patch }); // כרטיס אירוע שעוד לא נשמר
    if (error) throw dbError(error);
  } else if (!(await casPlan(plan.id, "client_tasks_rev", plan.client_tasks_rev ?? null, r.patch))) {
    throw new Conflict("הרשימה עודכנה בינתיים. טוענים מחדש");
  }
  if (opts.client) {
    const now = new Date().toISOString();
    const { data: acts } = await db.from("activities").select("*").eq("lead_id", plan.id);
    const last = ((acts ?? []) as { id: string; text: string; at: string }[]).filter((a) => String(a.text).startsWith(TASKS_LOG_PREFIX)).sort((a, b) => b.at.localeCompare(a.at))[0];
    const m = mergeTasksLog(last, r.change, now);
    if (m.update) await db.from("activities").update({ text: m.text, at: now }).eq("id", last!.id);
    else await db.from("activities").insert({ id: crypto.randomUUID(), lead_id: plan.id, kind: "note", text: m.text, at: now });
  }
  return { rev: r.rev };
}

export class Conflict extends Error {}
