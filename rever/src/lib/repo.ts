import type { Op, OpResult } from "../../supabase/functions/rever-api/patchOps";
import { applyBulkLocal, chunks, type BulkItem, type BulkResult } from "./leadBulk";
import { changedKeys } from "./merge";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { DB, EventPlan, Lead, Table } from "./types";
import { demoDB } from "./seed";
import { applyClientTasks } from "./portal";

/** שכבת נתונים אחת עם שני מימושים: Supabase (אמיתי) או localStorage (דמו). */
export interface Repo {
  mode: "supabase" | "sheets" | "demo";
  /** קביעת קוד לעובד (בשרת) */
  setPin?(staffId: string, pin: string, oldPin?: string): Promise<void>;
  /** delta: רענון ברקע, רק מה שהשתנה מאז הטעינה הקודמת שהוחלה (synced) */
  loadAll(opts?: { delta?: boolean }): Promise<DB>;
  /** הטעינה הזו הוחלה על המסך: הרענון הבא ממשיך ממנה */
  synced?(db: DB): void;
  /** base = השורה כפי שנטענה. השרת כותב רק את השדות שהשתנו מולה (שמירות במקביל לא דורסות) */
  /** notice: שניים שינו את אותו פרט, השינוי שלי נשמר ("גל עדכן את זה עכשיו") */
  upsert<T extends Table>(table: T, row: DB[T][number], base?: DB[T][number]): Promise<{ notice?: string } | void>;
  remove(table: Table, id: string): Promise<void>;
  /** שמירה לפי פריט (רק בשרת rever-api): פעולות על הליד / כרטיס האירוע, בטרנזקציה על השורה העדכנית */
  patch?(table: string, id: string, ops: Op[]): Promise<{ ok: boolean; row_rev: number | null; results: OpResult[]; by: string }>;
  /** כרטיס אחד (ליד + כרטיס אירוע) מהשרת, + פרטי ערוץ ה-Realtime שלו */
  loadCard?(id: string): Promise<CardLoad>;
  reset?(): Promise<DB>;
  /** מצב דמו: מחיקת נתוני הדוגמה (שומר צוות, תבניות והגדרות) */
  clean?(): Promise<DB>;
  restore?(db: DB): Promise<DB>;
  /** המשימות של הזוג (מסלול נפרד עם גרסה, כדי לא לדרוס שינוי של הזוג) */
  saveTasks(id: string, input: { tasks: unknown; dismissed?: unknown; rev: number }): Promise<{ rev: number }>;
  /** מוזמנים של אירוע: באצווה אחת (ייבוא / עריכה / מחיקה), עם בדיקת גרסה בשרת */
  saveGuests(leadId: string, input: { upserts: unknown[]; deletes: string[] }, by: string): Promise<unknown>;
  /** "אולי כפול": לאחד (אותה חתונה) / חתונות שונות. בשרת (Code.gs) ובמצב מקומי; לא בשרת Next */
  leadDup?(op: "merge" | "dismiss", input: { keep: string; other: string; role?: string }, me: { id: string; name: string }): Promise<void>;
  /** "איחוד ספקים" (מנהלים): other נבלע ב-keep, כל ההפניות עוברות. "unmerge" = ביטול (id = הספק שאוחד). בשרת (Code.gs) ובמצב מקומי */
  supplierMerge?(op: "merge" | "unmerge", input: { keep?: string; other: string }): Promise<void>;
  /** כל פריטי היומן בקטגוריה from עוברים ל-to (מחיקת קטגוריה). בשרת: מנהל בלבד, גם פריטים מגוגל */
  recatCal?(from: string, to: string): Promise<{ moved: number }>;
  /** העדפות של העובד המחובר (התצוגה ב"משימות שוטפות"). נשמר אצלו, עובר בין מכשירים */
  setPrefs?(staffId: string, p: { task_view: string }): Promise<{ task_view: string }>;
  /** "✓ הושלם" לפריט ביומן (נשמר רק במערכת) */
  calDone?(id: string, done: boolean): Promise<void>;
  /** קישור פגישה ביומן לזוג (רק במערכת). leadId ריק = ביטול. prev: הליד הקודם (להיסטוריה) */
  calLink?(id: string, leadId: string | null, prev?: string | null): Promise<void>;
  /** פעולה על כמה לידים בבת אחת (src/lib/leadBulk.ts); מחזיר את הערכים הקודמים לביטול */
  leadsBulk?(items: BulkItem[], note: string, me: { id: string; canDelete: boolean }): Promise<BulkResult>;
  /** סל מחזור (מנהלים, רק בשרת): לידים שנמחקו / אוחדו, 30 יום */
  recycle?: {
    list(): Promise<{ items: RecycleItem[]; days: number }>;
    restore(id: string): Promise<void>;
    purge(id: string): Promise<void>;
  };
}

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let client: SupabaseClient | null = null;
export const supabase = () => {
  if (!URL || !KEY) return null;
  if (!client) client = createClient(URL, KEY);
  return client;
};

const LS_KEY = "rever-crm-demo-v13";

/** מצב דמו: הלקוח צפה. מעדכן "נצפה לאחרונה" ורושם בהיסטוריה (לכל היותר פעם ב-6 שעות) */
export function markLocalSeen(db: DB, planId: string) {
  try {
    const now = new Date().toISOString();
    const plan = db.event_plans.find((p) => p.id === planId);
    if (!plan) return;
    const prev = plan.portal_seen_at;
    plan.portal_seen_at = now;
    if (!prev || +new Date(now) - +new Date(prev) >= 6 * 3600e3)
      db.activities.push({ id: Math.random().toString(36).slice(2), lead_id: planId, kind: "note", text: "👀 הלקוח צפה בדף האירוע", at: now });
    localStorage.setItem(LS_KEY, JSON.stringify(db));
  } catch {}
}

/**
 * האם דף הזוג (/e) רשאי לעבוד על נתוני הדמו שבדפדפן.
 * בבנייה אמיתית (production) רק כשזו במפורש בניית הדמו (scripts/build-demo.sh מגדיר NEXT_PUBLIC_REVER_DEMO=1).
 * אחרת, אם שכחו להגדיר כתובת שרת, זוג יראה "הקישור לא פעיל" ולא אירוע דמו באתר האמיתי.
 */
export const portalDemoAllowed = () => process.env.NEXT_PUBLIC_REVER_DEMO === "1" || process.env.NODE_ENV !== "production";

/** מצב דמו: כל הנתונים מהדפדפן (לקישור ללקוח באותו מכשיר) */
export function readLocalDB(): DB | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? (JSON.parse(raw) as DB) : demoDB();
  } catch {
    return null;
  }
}

/** עובדים במצב דמו (כולל קודים), למסך בחירת העובד */
export function demoMembers() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return (JSON.parse(raw) as DB).members ?? [];
  } catch {}
  return demoDB().members;
}

class LocalRepo implements Repo {
  mode = "demo" as const;
  private read(): DB {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) return JSON.parse(raw) as DB;
    } catch {}
    const db = demoDB();
    this.write(db);
    return db;
  }
  private write(db: DB) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(db));
    } catch {}
  }
  async loadAll() {
    return this.read();
  }
  async upsert<T extends Table>(table: T, row: DB[T][number], base?: DB[T][number]) {
    const db = this.read();
    const list = db[table] as { id: string }[];
    const i = list.findIndex((r) => r.id === (row as { id: string }).id);
    if (table === "guests") {
      // כמו בשרת: עריכה בו-זמנית של הזוג והצוות. גרסה ישנה = לא דורסים
      const { nextGuestRev } = await import("./guests");
      const cur = i >= 0 ? (list[i] as { rev?: number }) : null;
      (row as { rev?: number }).rev = nextGuestRev(cur, (row as { rev?: number }).rev);
    }
    if (i >= 0 && base) {
      // כמו בשרת: רק השדות שהשתנו מול מה שנטען (למשל שתי לשוניות פתוחות)
      const cur = list[i] as Record<string, unknown>;
      const next = { ...cur };
      for (const k of changedKeys(row as unknown as Record<string, unknown>, base as unknown as Record<string, unknown>)) next[k] = (row as unknown as Record<string, unknown>)[k];
      row = next as unknown as DB[T][number];
    }
    if (table === "suppliers") {
      // כמו בשרת: מתי נוסף ופרטי איחוד נקבעים רק בשרת
      const prev = i >= 0 ? (list[i] as Record<string, unknown>) : {};
      const r = { ...(row as unknown as Record<string, unknown>) };
      for (const k of ["created_at", "merged_into", "merge_moved"]) if (prev[k] === undefined) delete r[k]; else r[k] = prev[k];
      if (i < 0) r.created_at = new Date().toISOString();
      row = r as unknown as DB[T][number];
    }
    if (table === "leads") {
      // כמו הטריגר בשרת (מיגרציה 023): ליד שנהיה "won" (גם ליד חדש שנולד כאירוע) מקבל את משימות הצוות מהתבנית
      const r = row as unknown as Lead, prev = i >= 0 ? (list[i] as unknown as Lead) : null;
      // כמו הטריגר בשרת (מיגרציה 042): יוצא מ-won / נכנס ל-won = דף הזוג נכבה + גרסה (הקישור והקוד נשארים). פותחים מחדש רק במתג
      if (prev && prev.status !== r.status && (prev.status === "won" || r.status === "won")) {
        const plan = (db.event_plans ?? []).find((p) => p.id === r.id);
        if (plan?.portal_enabled) Object.assign(plan, { portal_enabled: false, portal_code_ver: (Number(plan.portal_code_ver) || 0) + 1 });
      }
      if (r.status === "won" && prev?.status !== "won") {
        const { eventTemplateTasks } = await import("./taskTemplate");
        const have = new Set((db.tasks ??= []).map((t) => t.id));
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        db.tasks.push(...eventTemplateTasks(r, db.settings?.[0]?.task_template, today, have).map((t) => ({ ...t, created_at: now.toISOString() })));
      }
    }
    if (i >= 0 && table === "event_plans") {
      // כמו בשרת: המשימות של הזוג נשמרות רק במסלול שלהן, שמירה רגילה לא דורסת אותן
      const prev = list[i] as Record<string, unknown>;
      const next = { ...(row as unknown as Record<string, unknown>) };
      for (const k of ["client_tasks", "client_tasks_rev", "dismissed_suggestions", "portal_seen_at"]) next[k] = prev[k];
      list[i] = next as { id: string };
    } else if (i >= 0) list[i] = row as { id: string };
    else list.push(row as { id: string });
    this.write(db);
  }
  async saveGuests(leadId: string, input: { upserts: unknown[]; deletes: string[] }, by: string) {
    const db = this.read();
    if (!db.leads.some((l) => l.id === leadId)) throw new Error("האירוע לא נמצא");
    const { applyGuestBatch } = await import("./guests");
    const all = (db.guests ??= []);
    const r = applyGuestBatch(all.filter((g) => g.lead_id === leadId), all, leadId, input, new Date().toISOString(), by);
    for (const g of r.upserts) {
      const i = all.findIndex((x) => x.id === g.id);
      if (i >= 0) all[i] = g;
      else all.push(g);
    }
    db.guests = all.filter((g) => !r.deletes.includes(g.id));
    this.write(db);
    return { ok: true };
  }
  async setPrefs(staffId: string, p: { task_view: string }) {
    const db = this.read();
    const m = db.members.find((x) => x.id === staffId);
    if (!m) throw new Error("העובד לא נמצא");
    m.task_view = (p.task_view || undefined) as never;
    this.write(db);
    return { task_view: p.task_view };
  }
  async leadsBulk(items: BulkItem[], note: string, me: { id: string; canDelete: boolean }) {
    const db = this.read();
    const r = applyBulkLocal(db, items, note, me, () => Math.random().toString(36).slice(2, 12));
    this.write(db);
    return r;
  }
  async calDone(id: string, done: boolean) {
    const db = this.read();
    const c = db.calendar_items.find((x) => x.id === id);
    if (c) c.done_at = done ? new Date().toISOString() : undefined;
    this.write(db);
  }
  async calLink(id: string, leadId: string | null) {
    const db = this.read();
    const c = db.calendar_items.find((x) => x.id === id);
    if (c) {
      const prev = c.lead_id;
      c.lead_id = leadId || undefined;
      const lid = leadId || prev;
      if (lid) db.activities.push({ id: Math.random().toString(36).slice(2, 12), lead_id: lid, kind: "note", text: (leadId ? "📅 פגישה קושרה: " : "📅 הקישור לפגישה בוטל: ") + c.title, at: new Date().toISOString() });
    }
    this.write(db);
  }
  async recatCal(from: string, to: string) {
    const db = this.read();
    let moved = 0;
    for (const c of db.calendar_items) if (c.cat === from) (c.cat = to, moved++);
    this.write(db);
    return { moved };
  }
  async leadDup(op: "merge" | "dismiss", input: { keep: string; other: string; role?: string }, me: { id: string; name: string }) {
    const db = this.read();
    const { applyDismissLocal, applyMergeLocal } = await import("./dupes");
    const id = () => Math.random().toString(36).slice(2, 12);
    if (op === "merge") applyMergeLocal(db, input.keep, input.other, input.role, me, id);
    else applyDismissLocal(db, input.keep, input.other, me, id);
    this.write(db);
  }
  async supplierMerge(op: "merge" | "unmerge", input: { keep?: string; other: string }) {
    const db = this.read();
    const { applyMergeChanges, mergeSuppliers, unmergeSuppliers } = await import("./suppliersCatalog");
    const r = op === "merge" ? mergeSuppliers(db, input.keep ?? "", input.other) : unmergeSuppliers(db, input.other);
    if ("error" in r) throw new Error(r.error);
    applyMergeChanges(db, r.changes);
    this.write(db);
  }
  async saveTasks(id: string, input: { tasks: unknown; dismissed?: unknown; rev: number }) {
    const db = this.read();
    let plan = db.event_plans.find((p) => p.id === id);
    if (!plan) db.event_plans.push((plan = { id }));
    const r = applyClientTasks(plan, input, { client: false });
    Object.assign(plan, r.patch);
    this.write(db);
    return { rev: r.rev };
  }
  async remove(table: Table, id: string) {
    const db = this.read();
    (db[table] as { id: string }[]) = (db[table] as { id: string }[]).filter((r) => r.id !== id);
    this.write(db);
  }
  async reset() {
    const db = demoDB();
    this.write(db);
    return db;
  }
  async clean() {
    const cur = this.read();
    const db: DB = { ...cur, leads: [], activities: [], calendar_items: [], payments: [], expenses: [], docs: [] };
    this.write(db);
    return db;
  }
  async restore(db: DB) {
    for (const t of ["leads", "activities", "calendar_items", "templates", "payments", "expenses", "docs", "settings", "members"] as const)
      if (!Array.isArray(db[t])) throw new Error("קובץ גיבוי לא תקין");
    this.write(db);
    return db;
  }
}

/** מצב אמיתי: כל הנתונים עוברים דרך השרת של המערכת, שבודק את הרשאות העובד. */
class ApiRepo implements Repo {
  mode = "supabase" as const;
  private async call(method: string, url: string, body?: unknown) {
    let res: Response;
    try {
      res = await fetchWithTimeout(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: "same-origin",
      });
    } catch {
      throw codedError(NO_CONNECTION, "net");
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.dispatchEvent(new Event("rever:signed-out"));
    if (!res.ok) throw codedError(data.error || `שגיאה ${res.status}`, data.code);
    return data;
  }
  async loadAll() {
    return (await this.call("GET", "/api/data")) as DB;
  }
  async upsert<T extends Table>(table: T, row: DB[T][number], base?: DB[T][number]) {
    return (await this.call("POST", "/api/data", { table, row, base })) as { notice?: string };
  }
  async saveTasks(id: string, input: { tasks: unknown; dismissed?: unknown; rev: number }) {
    return (await this.call("POST", "/api/data", { action: "tasks", id, ...input })) as { rev: number };
  }
  async saveGuests(leadId: string, input: { upserts: unknown[]; deletes: string[] }) {
    return this.call("POST", "/api/data", { action: "guests", lead_id: leadId, ...input });
  }
  async remove(table: Table, id: string) {
    await this.call("DELETE", `/api/data?table=${table}&id=${encodeURIComponent(id)}`);
  }
}

/* ───────────── גוגל שיטס (Apps Script) ───────────── */

/** שגיאה עם קוד (conflict / auth / net): המסך מחליט לפיו (למשל לשלוח שוב בהתנגשות) */
export const NO_CONNECTION = "אין חיבור כרגע. הנתונים לא נשמרו. נסו שוב";
export const codedError = (msg: string, code?: string) => Object.assign(new Error(msg), { code });
export const errorCode = (e: unknown) => (e && typeof e === "object" ? (e as { code?: string }).code : undefined);
/** בקשה שלא חוזרת תוך 25 שניות נחשבת כשל (ולא נתקעת "שומר…" לנצח) */
export async function fetchWithTimeout(url: string, init: RequestInit, ms = 25000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: c.signal });
  } finally {
    clearTimeout(t);
  }
}

const SHEETS_URL_KEY = "rever-sheets-url";
const SHEETS_TOKEN_KEY = "rever-sheets-token";

/**
 * המערכת האמיתית (שרת rever-api ב-Supabase). במצב הזה המסכים של גל וליאל לא מציגים שום דבר טכני
 * (כתובות, webhook, חיבור גיליון, דמו). תצוגה בלבד: הלוגיקה וההרשאות לא תלויות בזה.
 */
export const onServer = () => /\/functions\/v1\/rever-api/.test(sheetsUrl() ?? "");

/** כתובת השרת בגיליון: נקבעת בבנייה, או פעם אחת במכשיר (?connect=...) */
export function sheetsUrl(): string | null {
  const baked = process.env.NEXT_PUBLIC_SHEETS_URL;
  if (baked) return baked;
  if (typeof window === "undefined") return null;
  try {
    // ?connect רק במסכי הצוות. בדף הזוג (/e) מתעלמים: קישור מזויף לא יכול להפנות זוג לשרת אחר
    const onClientPage = /\/e\/?$/.test(window.location.pathname);
    const p = onClientPage ? null : new URLSearchParams(window.location.search).get("connect");
    if (p && /^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(p)) localStorage.setItem(SHEETS_URL_KEY, p);
    return localStorage.getItem(SHEETS_URL_KEY);
  } catch {
    return null;
  }
}
export function disconnectSheets() {
  try {
    localStorage.removeItem(SHEETS_URL_KEY);
    localStorage.removeItem(SHEETS_TOKEN_KEY);
  } catch {}
}
/**
 * אסימון העובד במכשיר. "זכור את המכשיר" (r=1 באסימון, 14 יום) = localStorage: נשאר גם אחרי סגירת הדפדפן.
 * בלי "זכור" (12 שעות) = sessionStorage: נמחק כשסוגרים את הדפדפן. "התנתקות" מוחקת משניהם.
 */
const tokenRemembers = (t: string) => {
  try {
    return JSON.parse(atob(t.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).r === 1;
  } catch {
    return false;
  }
};
export const sheetsToken = {
  get: () => {
    try {
      return localStorage.getItem(SHEETS_TOKEN_KEY) ?? sessionStorage.getItem(SHEETS_TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (t: string | null) => {
    try {
      localStorage.removeItem(SHEETS_TOKEN_KEY);
      sessionStorage.removeItem(SHEETS_TOKEN_KEY);
      if (t) (tokenRemembers(t) ? localStorage : sessionStorage).setItem(SHEETS_TOKEN_KEY, t);
    } catch {}
  },
};

/** קריאה לשרת שבגיליון מדף הלקוח: בלי אסימון עובד, ובלי לנתק עובד שמחובר באותו מכשיר */
export async function portalSheetsCall<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const url = sheetsUrl();
  if (!url) throw new Error("הגיליון לא מחובר");
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, ...payload }), redirect: "follow" });
  } catch {
    throw Object.assign(new Error("אין חיבור לאינטרנט. נסו שוב"), { code: "net" });
  }
  const data = await res.json().catch(() => ({ error: "תשובה לא תקינה. נסו שוב", code: "net" }));
  if (data.error) throw Object.assign(new Error(data.error), { code: data.code });
  return data as T;
}

/** מצב דמו: קריאה וכתיבה ישירה של הנתונים בדפדפן (לדף הלקוח באותו מכשיר) */
export function writeLocalDB(db: DB) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(db));
  } catch {}
}

/**
 * מצב מנהל: אסימון קצר (15 דקות) מהשרת אחרי הקלדת הקוד שוב. כל עוד הוא בתוקף, כל בקשה שולחת אותו (am),
 * והשרת מחזיר / שומר גם עלויות, שולם לספק, רווח ושכר הפקה. נשמר בזיכרון בלבד (רענון = נעול)
 */
export interface AdminModeState { token: string; exp: number; adminMode: boolean; vault: boolean }
let am: AdminModeState | null = null;
export const adminModeToken = {
  get: () => (am && am.exp > Date.now() ? am : null),
  set(v: AdminModeState | null) {
    am = v;
    if (typeof window !== "undefined") window.dispatchEvent(new Event("rever:admin-mode"));
  },
};

/** קריאה לשרת שבגיליון. text/plain כדי שהדפדפן לא ישלח בקשת preflight. */
export async function sheetsCall<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const url = sheetsUrl();
  if (!url) throw codedError(NO_CONNECTION, "net");
  let res: Response;
  try {
    res = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, token: sheetsToken.get(), ...(adminModeToken.get() ? { am: adminModeToken.get()!.token } : {}), ...payload }),
      redirect: "follow",
    });
  } catch {
    throw codedError(NO_CONNECTION, "net");
  }
  const data = await res.json().catch(() => ({ error: "תקלה זמנית. נסו שוב בעוד רגע", code: "net" }));
  if (data.code === "auth") {
    sheetsToken.set(null);
    window.dispatchEvent(new Event("rever:signed-out"));
  }
  if (data.error) throw codedError(data.error, data.code);
  return data as T;
}

/** ערוץ "המשרד" (מגיע עם הטעינה, לעובד מחובר): נקישה כשמישהו שומר ברשימות שאינן כרטיס */
let officeRt: { url: string; key: string; topic: string } | null = null;
export const getOfficeRt = () => officeRt;

/**
 * טבלאות שהטעינה החזירה חלקית: מוזמנים והיסטוריה (באים לכל כרטיס ב-load_card), או הכל ברענון מצטבר.
 * המסך ממזג במקום להחליף, ומוציא את מה שנמחק
 */
interface SyncMeta {
  partial: string[];
  deleted: Record<string, string[]>;
  since?: string;
  pk?: string;
  token: string | null;
}
const syncMeta = new WeakMap<object, SyncMeta>();
export const partialOf = (db: object) => syncMeta.get(db)?.partial ?? [];
export const deletedOf = (db: object) => syncMeta.get(db)?.deleted ?? {};
/** טעינה מלאה לפחות פעם ב-10 דקות (גם עם רענון מצטבר) */
const FULL_EVERY_MS = 10 * 60_000;

export interface RecycleItem {
  id: string;
  name: string;
  phone?: string;
  event_date: string | null;
  deleted_at: string;
  deleted_by: string;
  /** אוחד לתוך הליד הזה (שחזור מחזיר אליו את מה שעבר) */
  merged_into: string | null;
}

export interface CardLoad {
  lead: Lead | null;
  plan: EventPlan | null;
  /** מוזמנים והיסטוריה של הכרטיס (שרת חדש). חסר = שרת ישן, הטעינה הכללית כוללת אותם */
  guests?: DB["guests"];
  activities?: DB["activities"];
  me: { id: string; name: string };
  rt: { url: string; key: string; topic: string } | null;
}

class SheetsRepo implements Repo {
  mode = "sheets" as const;
  loadCard = onServer() ? (id: string) => sheetsCall<CardLoad>("load_card", { id }) : undefined;
  patch = onServer() ? (table: string, id: string, ops: Op[]) => sheetsCall<{ ok: boolean; row_rev: number | null; results: OpResult[]; by: string }>("patch", { table, id, ops }) : undefined;
  private sync: { since: string; pk: string; token: string | null; fullAt: number } | null = null;
  async loadAll(opts: { delta?: boolean } = {}) {
    const token = sheetsToken.get();
    const s = this.sync;
    const delta = !!opts.delta && !!s && s.token === token && Date.now() - s.fullAt < FULL_EVERY_MS;
    const r = await sheetsCall<{ db: DB; renew?: string; rt?: { url: string; key: string; topic: string }; partial?: string[]; deleted?: Record<string, string[]>; since?: string; pk?: string }>(
      "load",
      delta ? { since: s!.since, pk: s!.pk } : {},
    );
    if (r.renew) sheetsToken.set(r.renew); // הסשן מתארך כל עוד עובדים
    if (r.rt) officeRt = r.rt; // ערוץ המשרד (נקישה כששומרים ברשימות)
    if (r.db) syncMeta.set(r.db, { partial: Array.isArray(r.partial) ? r.partial : [], deleted: r.deleted ?? {}, since: r.since, pk: r.pk, token: r.renew ?? token });
    return r.db;
  }
  synced(db: DB) {
    const m = syncMeta.get(db);
    if (!m?.since || m.pk === undefined) return void (this.sync = null); // שרת ישן: בלי רענון מצטבר
    // מצטבר (כל הטבלאות חלקיות) לא מאפס את שעון הטעינה המלאה
    const full = !m.partial.includes("leads");
    this.sync = { since: m.since, pk: m.pk, token: m.token, fullAt: full ? Date.now() : (this.sync?.fullAt ?? 0) };
  }
  async upsert<T extends Table>(table: T, row: DB[T][number], base?: DB[T][number]) {
    return sheetsCall<{ notice?: string }>("upsert", { table, row, base });
  }
  async saveTasks(id: string, input: { tasks: unknown; dismissed?: unknown; rev: number }) {
    return sheetsCall<{ rev: number }>("tasks_save", { id, ...input });
  }
  async saveGuests(leadId: string, input: { upserts: unknown[]; deletes: string[] }) {
    return sheetsCall("guests_save", { lead_id: leadId, ...input });
  }
  recycle = {
    list: () => sheetsCall<{ items: RecycleItem[]; days: number }>("recycle_list"),
    restore: async (id: string) => void (await sheetsCall("lead_restore", { id })),
    purge: async (id: string) => void (await sheetsCall("lead_purge", { id })),
  };
  async calDone(id: string, done: boolean) {
    await sheetsCall("cal_done", { id, done });
  }
  async calLink(id: string, leadId: string | null, prev?: string | null) {
    await sheetsCall("cal_link", { id, lead_id: leadId || "", prev: prev || undefined });
  }
  async leadsBulk(items: BulkItem[], note: string) {
    // עד 300 לבקשה; הערכים הקודמים מכל הבקשות יחד (לביטול)
    const out: BulkResult = { changed: 0, prev: [] };
    for (const part of chunks(items)) {
      const r = await sheetsCall<BulkResult>("leads_bulk", { items: part, note });
      out.changed += r.changed;
      out.prev.push(...r.prev);
    }
    return out;
  }
  async recatCal(from: string, to: string) {
    return sheetsCall<{ moved: number }>("cal_recat", { from, to });
  }
  async setPrefs(_staffId: string, p: { task_view: string }) {
    return sheetsCall<{ task_view: string }>("my_prefs", { task_view: p.task_view });
  }
  async supplierMerge(op: "merge" | "unmerge", input: { keep?: string; other: string }) {
    if (op === "merge") await sheetsCall("supplier_merge", { keep: input.keep, other: input.other });
    else await sheetsCall("supplier_unmerge", { id: input.other });
  }
  async leadDup(op: "merge" | "dismiss", input: { keep: string; other: string; role?: string }) {
    if (op === "merge") await sheetsCall("lead_merge", { keep: input.keep, other: input.other, role: input.role });
    else await sheetsCall("lead_dup_dismiss", { a: input.keep, b: input.other });
  }
  async remove(table: Table, id: string) {
    await sheetsCall("remove", { table, id });
  }
  async setPin(staffId: string, pin: string, oldPin?: string) {
    const r = await sheetsCall<{ token?: string }>("set_pin", { staff_id: staffId, pin, old_pin: oldPin });
    if (r.token) sheetsToken.set(r.token); // קוד לעצמי: האסימון הישן נותק, ממשיכים עם החדש
  }
}

export function makeRepo(): Repo {
  if (supabase()) return new ApiRepo();
  if (sheetsUrl()) return new SheetsRepo();
  return new LocalRepo();
}
