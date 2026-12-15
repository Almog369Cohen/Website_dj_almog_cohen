"use client";
import { applyClientTasks, checkLoginInput, clientLoginFail, clientPublic, clientView, forStaffPreview, findByToken, mergeTasksLog, CLIENT_LOCK_MIN, CLIENT_LOCKED_ERROR, CLIENT_LINK_INACTIVE, CLIENT_PAGE_INACTIVE, TasksConflict, rawSections, type ClientView } from "./portal";
import { TASKS_LOG_PREFIX } from "./tasks";
import { markLocalSeen, portalDemoAllowed, portalSheetsCall, readLocalDB, sheetsCall, sheetsUrl, supabase, writeLocalDB } from "./repo";
import { memberCan } from "./types";

/**
 * דף הלקוח מדבר עם השרת רק דרך הקובץ הזה: כניסה, צפייה, שמירת משימות, ותצוגה מקדימה לצוות.
 * שלושה מצבים: Supabase (/api/portal), גוגל שיטס (Apps Script), ודמו (נתונים בדפדפן).
 */

export type PortalErrorCode = "auth" | "conflict" | "bad" | "net" | "inactive";
export class PortalError extends Error {
  /** כניסת הזוג: כמה ניסיונות נשארו עד הנעילה (כשהשרת מחזיר) */
  remaining?: number;
  constructor(msg: string, public code: PortalErrorCode, remaining?: number) {
    super(msg);
    if (typeof remaining === "number") this.remaining = remaining;
  }
}

/**
 * הכניסה נשמרת לפי הקישור האישי (מכשיר אחד יכול להחזיק שני אירועים, למשל חתונה וחינה).
 * פרטיות (מכשיר משותף, טאבלט של ההורים): "/e" בלי הקישור האישי לא פותח שום אירוע, גם אם נכנסו ממנו פעם.
 * "מכשיר משותף? לא לזכור אותי" = sessionStorage בלבד (נמחק כשסוגרים את הלשונית). אחרת localStorage (30 יום, מתחדש בשימוש).
 */
const SESSION_KEY = "rever-client-session:";
/** הישן ("האירוע האחרון במכשיר"): לא נקרא יותר. נמחק בכל טעינה */
const LEGACY_LAST_KEY = "rever-client-last";
type Store = "local" | "session";
const st = (w: Store): Storage | null => {
  try {
    return w === "local" ? localStorage : sessionStorage;
  } catch {
    return null;
  }
};
const sget = (w: Store, k: string) => {
  try {
    return st(w)?.getItem(k) ?? null;
  } catch {
    return null;
  }
};
const sset = (w: Store, k: string, v: string | null) => {
  try {
    const s = st(w);
    if (!s) return;
    if (v) s.setItem(k, v);
    else s.removeItem(k);
  } catch {}
};
export const clientSession = {
  /** הקישור שאיתו עובדים: רק מהכתובת. בלי ?k= אין אירוע (לא "האחרון במכשיר") */
  key: (fromUrl: string) => {
    sset("local", LEGACY_LAST_KEY, null);
    return fromUrl || "";
  },
  get: (key: string) => (key ? sget("session", SESSION_KEY + key) ?? sget("local", SESSION_KEY + key) : null),
  /** shared: מכשיר משותף, רק ללשונית הזו. null = יציאה (מוחק משניהם) */
  set: (key: string, v: string | null, opts: { shared?: boolean } = {}) => {
    if (!key) return;
    sset("session", SESSION_KEY + key, v && opts.shared ? v : null);
    sset("local", SESSION_KEY + key, v && !opts.shared ? v : null);
  },
  /** סשן שהשרת חידש (portal_view מחזיר session כשנשארו פחות מ-15 יום): מחליף את הישן במקום שהוא שמור */
  renew: (old: string, next: string) => {
    if (!old || !next || old === next) return;
    for (const w of ["local", "session"] as Store[]) {
      try {
        const s = st(w);
        if (!s) continue;
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          if (k?.startsWith(SESSION_KEY) && s.getItem(k) === old) s.setItem(k, next);
        }
      } catch {}
    }
  },
};

async function api<T>(body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  } catch {
    throw new PortalError("אין חיבור לאינטרנט. נסו שוב", "net");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new PortalError(data.error || "שגיאה. נסו שוב", (data.code as PortalErrorCode) || (res.status >= 500 ? "net" : "bad"), typeof data.remaining === "number" ? data.remaining : undefined);
  return data as T;
}
async function sheets<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  try {
    return await portalSheetsCall<T>(action, payload);
  } catch (e) {
    const code = (e as { code?: string }).code;
    throw new PortalError(e instanceof Error ? e.message : String(e), code === "auth" || code === "conflict" || code === "net" || code === "inactive" ? code : "bad");
  }
}

/* ───── מצב דמו: אותה לוגיקה, על הנתונים שבדפדפן ───── */
const demoSession = (id: string, ver: number) => `demo.${id}.${ver}`;
function demoPlan(session: string) {
  if (!portalDemoAllowed()) return null;
  const [, id, ver] = session.split(".");
  const db = readLocalDB();
  const plan = db?.event_plans.find((p) => p.id === id);
  const lead = db?.leads.find((l) => l.id === id);
  if (!db || !plan || !lead || !plan.portal_enabled || String(Number(plan.portal_code_ver) || 0) !== ver) return null;
  // ליד "לא רלוונטי": הדף לא פעיל, אבל הכניסה נשמרת (כמו בשרת). כשחוזר ל"נסגר", אותה כניסה עובדת
  if (lead.status !== "won") throw new PortalError(CLIENT_PAGE_INACTIVE, "inactive");
  return { db, plan, lead };
}

export async function login(token: string, code: string): Promise<string> {
  if (supabase()) return (await api<{ session: string }>({ action: "login", token, code })).session;
  if (sheetsUrl()) return (await sheets<{ session: string }>("portal_login", { portal_token: token, code })).session;
  if (!portalDemoAllowed()) throw new PortalError(CLIENT_LINK_INACTIVE, "bad"); // אתר אמיתי בלי שרת: לא נופלים לדמו
  let c: string;
  try {
    c = checkLoginInput(token, code).code;
  } catch (e) {
    throw new PortalError((e as Error).message, "bad");
  }
  const db = readLocalDB();
  const plan = findByToken(db?.leads ?? [], db?.event_plans ?? [], token.trim());
  if (!plan) {
    const p = db?.event_plans.find((x) => x.portal_token && x.portal_token === token.trim() && x.portal_enabled);
    if (p && db?.leads.some((l) => l.id === p.id && l.status !== "won")) throw new PortalError(CLIENT_PAGE_INACTIVE, "inactive");
    throw new PortalError(CLIENT_LINK_INACTIVE, "bad");
  }
  // אותו כלל כמו בשרת (clientLoginFail): מונה טעויות ברצף, נעילה אחרי 5, ובלי אזהרת נעילה בטעות הראשונה
  const until = plan.portal_locked_until ? +new Date(plan.portal_locked_until) : 0;
  if (until > Date.now()) throw new PortalError(CLIENT_LOCKED_ERROR, "bad", 0);
  if (String(plan.portal_code ?? "") !== c) {
    const fails = (Number(plan.portal_fails) || 0) + 1;
    const f = clientLoginFail(fails);
    Object.assign(plan, { portal_fails: fails, portal_locked_until: f.remaining === 0 ? new Date(Date.now() + CLIENT_LOCK_MIN * 60000).toISOString() : "" });
    writeLocalDB(db!);
    throw new PortalError(f.error, "bad", f.remaining);
  }
  if (plan.portal_fails || plan.portal_locked_until) {
    Object.assign(plan, { portal_fails: 0, portal_locked_until: "" });
    writeLocalDB(db!);
  }
  return demoSession(plan.id, Number(plan.portal_code_ver) || 0);
}

/**
 * מסך הכניסה (לפני הקוד): שם העסק וטלפון העסק בלבד, כדי ש"שכחתי קוד" יוביל לוואטסאפ ולא למבוי סתום.
 * תקלה / שרת שלא מכיר את הפעולה = null (המסך מציג ניסוח כללי)
 */
export async function publicInfo(): Promise<{ business: string; phone?: string } | null> {
  try {
    type Pub = { business?: unknown; phone?: unknown };
    const norm = (r: Pub) => clientPublic({ business_name: r?.business, contact_phone: r?.phone }); // גם תשובת השרת עוברת את אותו סינון
    if (supabase()) return norm(await api<Pub>({ action: "public" }));
    if (sheetsUrl()) return norm(await portalSheetsCall<Pub>("portal_public", {}));
    if (!portalDemoAllowed()) return null;
    return clientPublic(readLocalDB()?.settings?.[0]);
  } catch {
    return null;
  }
}

export async function view(session: string): Promise<ClientView> {
  if (supabase()) return api<ClientView>({ action: "view", session });
  if (sheetsUrl()) {
    const r = await sheets<{ view: ClientView; session?: string }>("portal_view", { session });
    if (typeof r.session === "string") clientSession.renew(session, r.session); // 30 יום מהשימוש האחרון
    return r.view;
  }
  const d = demoPlan(session);
  if (!d) throw new PortalError("נדרשת כניסה מחדש", "auth");
  const v = clientView({ lead: d.lead, plan: d.plan, db: d.db });
  markLocalSeen(d.db, d.plan.id);
  return v;
}

export async function saveTasks(session: string, input: { tasks: unknown; dismissed: string[]; rev: number }): Promise<number> {
  if (supabase()) return (await api<{ rev: number }>({ action: "tasks", session, ...input })).rev;
  if (sheetsUrl()) return (await sheets<{ rev: number }>("portal_tasks", { session, ...input })).rev;
  const d = demoPlan(session);
  if (!d) throw new PortalError("נדרשת כניסה מחדש", "auth");
  try {
    const r = applyClientTasks(d.plan, input);
    Object.assign(d.plan, r.patch);
    const now = new Date().toISOString();
    const last = d.db.activities.filter((a) => a.lead_id === d.plan.id && a.text.startsWith(TASKS_LOG_PREFIX)).sort((a, b) => b.at.localeCompare(a.at))[0];
    const m = mergeTasksLog(last, r.change, now);
    if (m.update && last) Object.assign(last, { text: m.text, at: now });
    else d.db.activities.push({ id: Math.random().toString(36).slice(2), lead_id: d.plan.id, kind: "note", text: m.text, at: now });
    writeLocalDB(d.db);
    return r.rev;
  } catch (e) {
    if (e instanceof TasksConflict) throw new PortalError(e.message, "conflict");
    throw new PortalError(e instanceof Error ? e.message : String(e), "bad");
  }
}

/** תצוגה מקדימה לצוות (הקישור הסודי): קריאה בלבד */
export async function preview(token: string): Promise<ClientView | null> {
  try {
    if (supabase()) {
      const r = await fetch(`/api/portal?t=${encodeURIComponent(token)}`, { cache: "no-store" });
      return r.ok ? ((await r.json()) as ClientView) : null;
    }
    if (sheetsUrl()) return (await sheetsCall<{ view: ClientView }>("portal_preview", { portal_token: token })).view; // עם קוד העובד
    if (!portalDemoAllowed()) return null;
    const db = readLocalDB();
    const plan = db?.event_plans?.find((p) => p.portal_token === token && p.portal_enabled);
    const lead = plan && db!.leads.find((l) => l.id === plan.id && l.status === "won");
    let staffId: string | null = null;
    try {
      staffId = localStorage.getItem("rever-demo-staff") ?? sessionStorage.getItem("rever-demo-staff");
    } catch {}
    const me = db?.members.find((m) => m.id === staffId && m.active);
    if (!me) return null; // תצוגה מקדימה רק לעובד מחובר
    return plan && lead ? forStaffPreview(clientView({ lead, plan, db: db! }), memberCan(me, "prices")) : null;
  } catch {
    return null;
  }
}

/* ───── המוזמנים של הזוג ───── */
import type { Guest } from "./types";
import { applyGuestBatch, MAX_GUESTS, viewGuest } from "./guests";

export async function guests(session: string): Promise<{ guests: Guest[]; max: number }> {
  if (supabase()) return api({ action: "guests", session });
  if (sheetsUrl()) return sheets("portal_guests", { session });
  const d = demoPlan(session);
  if (!d) throw new PortalError("נדרשת כניסה מחדש", "auth");
  return { guests: (d.db.guests ?? []).filter((g) => g.lead_id === d.plan.id).map((g) => viewGuest(g as never, { staffNotes: rawSections(d.plan.portal_sections).guest_notes === true })), max: MAX_GUESTS };
}

export async function saveGuests(session: string, input: { upserts?: unknown[]; deletes?: string[] }): Promise<void> {
  if (supabase()) return void (await api({ action: "guests_save", session, ...input }));
  if (sheetsUrl()) return void (await sheets("portal_guests_save", { session, ...input }));
  const d = demoPlan(session);
  if (!d) throw new PortalError("נדרשת כניסה מחדש", "auth");
  const all = (d.db.guests ??= []);
  let r;
  try {
    r = applyGuestBatch(all.filter((g) => g.lead_id === d.plan.id), all, d.plan.id, input, new Date().toISOString());
  } catch (e) {
    throw new PortalError((e as Error).message, "bad");
  }
  for (const g of r.upserts) {
    const i = all.findIndex((x) => x.id === g.id);
    if (i >= 0) all[i] = g;
    else all.push(g);
  }
  d.db.guests = all.filter((g) => !r.deletes.includes(g.id));
  writeLocalDB(d.db);
}
