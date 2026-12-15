// הטיפול בבקשה: טעינה מ-Postgres → Code.gs → שמירה. בלי Deno/Node: מקבל לקוח supabase מוזרק,
// כך שאותו קוד רץ ב-Edge Function (index.ts) ובבדיקות.
import { createRuntime, type Row, type Store } from "./runtime.ts";
import { CasConflict, conflictBody, DbUserError, persist, PG_MESSAGES } from "./persist.ts";
import { deps } from "./deps.ts";
import { applyOp, parseJson, same, type Op, type OpResult, type Row as PRow } from "./patchOps.ts";
import { applyTokenSecret } from "../_shared/tokenSecret.ts";

const PAGE = 1000;
export const BUCKET = "rever-files";
const MAX_BYTES = 20 * 1024 * 1024;
/** סוגי הקבצים שה-bucket מקבל (נאכף ב-Storage עצמו, לא לפי מה שהדפדפן מצהיר) */
export const ALLOWED_MIME = [
  "application/pdf",
  "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
const FILE_ACTIONS = ["file_upload_url", "file_download_url"];
/** העלאות לעובד לדקה */
export const UPLOADS_PER_MIN = 20;
/** פעולות שמירה של עובד שהשרת מנסה שוב בעצמו בהתנגשות (טוען מחדש וממזג) לפני שמחזיר conflict למסך */
export const RETRY_ACTIONS = ["upsert", "remove"];
export const SERVER_RETRIES = 5;
/** פעולות שמירה של עובד (לנקישה בערוץ המשרד) */
const STAFF_WRITES = ["upsert", "remove", "guests_save", "tasks_save", "cal_recat", "cal_done", "cal_link", "leads_bulk", "lead_dup_dismiss", "lead_merge", "lead_restore", "lead_purge", "recycle_list", "supplier_merge", "supplier_unmerge"];
/** מה ששייך לליד (חוץ ממוזמנים והיסטוריה) ועובר איתו באיחוד / נמחק איתו */
const MERGE_KIDS = ["calendar_items", "payments", "expenses", "docs", "files", "tasks"];

/** שם קובץ בטוח לנתיב: אותיות לטיניות, ספרות ו-._- (השם המקורי נשמר בשורה, לא בנתיב) */
const safeName = (n: string) => (n.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(-80) || "file");
export const ALLOWED_ORIGINS = [/^https:\/\/rever-app\.pages\.dev$/]; // האתר: Cloudflare Pages בלבד
/** localhost רק בפיתוח (REVER_DEV_ORIGINS=1 בסביבה). בייצור: רק האתר */
export const DEV_ORIGINS = [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

/** מגבלת קצב לכניסות (ב-Apps Script זה CacheService; כאן מונה ב-Postgres, rever_hit). לכל IP ובסך הכל, לדקה */
export const RATE: Record<string, { ip: number; all?: number }> = {
  // כניסות: רק לפי IP. מונה כללי לכל הכתובות היה מאפשר לתוקף אחד לחסום את כל המשרד
  login: { ip: 30 },
  /** קוד הקמה חד-פעמי לבעלים (owner_setup): צמוד יותר מכניסה רגילה. רק לפי IP (מונה כללי = תוקף אחד חוסם את הבעלים) */
  owner_setup: { ip: 10 },
  portal_login: { ip: 30 },
  setup_first: { ip: 10, all: 100 },
  set_pin: { ip: 30, all: 300 },
  admin_mode_unlock: { ip: 30, all: 300 },
  /** שגיאות מהדפדפן: גם בלי עובד מחובר (מסך הכניסה), אז לפי IP ובסך הכל */
  client_error: { ip: 20, all: 60 },
  /**
   * כל בקשה: לכל IP מעל שימוש רגיל של משרד שלם מאותה כתובת. המונה הכללי (all) רק לבקשות בלי הזדהות:
   * אחרת מישהו מבחוץ, בלי קוד, היה יכול להציף אותו ולחסום את כל המשרד (429)
   */
  any: { ip: 600, all: 20000 },
  /** בקשות של זוגות (כניסה, הדף, משימות, מוזמנים): מונה כללי נפרד מזה של כניסת הצוות, כך שהצפה בצד אחד לא חוסמת את השני */
  any_portal: { ip: 600, all: 20000 },
  /** לכל קישור / סשן של זוג, לדקה (בנוסף ל-IP): גם מכתובות רבות, קישור אחד לא מקבל יותר מזה */
  portal_link: { ip: 120 },
};
/** פעולות הזוג (בלי אסימון עובד) */
export const PORTAL_ACTIONS = ["portal_login", "portal_view", "portal_tasks", "portal_guests", "portal_guests_save"];
export const RATE_ERROR = "יותר מדי בקשות כרגע. נסו שוב בעוד דקה";
/** טעויות קוד מאותה רשת ב-10 דקות, ואז רק ממכשיר מוכר */
export const IP_PIN_FAILS = 20;
/** גודל בקשה מקסימלי (1,500 מוזמנים בבקשה אחת = בערך חצי מזה) */
export const MAX_BODY = 1_000_000;
const SYNC_OVERLAP_MS = 60_000;
/** client_errors: לא יותר מזה בטבלה (מעל = נמחקות הישנות) */
export const CLIENT_ERRORS_MAX = 5000;
/** חיבור ה-AI (ai_key*): רק כשהשרת שלו (rever-mcp) פרוס ומופעל: REVER_MCP_ENABLED=1 */
export const AI_KEYS_OFF = "חיבור ה-AI לא פעיל במערכת";
/** פעולות בלי הזדהות: מגבלת הקצב שלהן נחסמת כשהמונה לא זמין */
const UNAUTH_ACTIONS = ["login", "owner_setup", "portal_login", "setup_first", "staff", "client_error"];

/** שגיאה מהדפדפן → שורה בלי מידע אישי: טלפונים, מיילים, אסימונים ומספרים ארוכים מוחלפים; עד 500 תווים / stack עד 2KB */
export function cleanClientError(b: Record<string, unknown>) {
  const scrub = (v: unknown, max: number) =>
    String(v ?? "")
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
      .replace(/(\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/g, "<phone>")
      .replace(/\b(eyJ[\w-]{10,}\.[\w-]+\.[\w-]+|rvr_[\w-]{10,}|[A-Za-z0-9_-]{32,})\b/g, "<token>")
      .replace(/\d{7,}/g, "<num>")
      .slice(0, max);
  const route = String(b.route ?? "").split(/[?#]/)[0].replace(/[^\w/.-]/g, "").slice(0, 200);
  return {
    message: scrub(b.message, 500) || "(בלי הודעה)",
    stack: scrub(b.stack, 2048) || null,
    route: route || null,
    version: String(b.version ?? "").replace(/[^\w.-]/g, "").slice(0, 40) || null,
    ua: String(b.ua ?? "").slice(0, 120) || null,
  };
}

export function corsHeaders(origin: string | null, dev = false): Record<string, string> {
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin && [...ALLOWED_ORIGINS, ...(dev ? DEV_ORIGINS : [])].some((r) => r.test(origin))) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "content-type, authorization, apikey, x-client-info";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

// deno-lint-ignore no-explicit-any
type Client = any;

/** Realtime: כתובת + מפתח ציבורי (anon) ללקוח, ושליחת "נקישה" לערוץ של כרטיס (REST, service role) */
export interface RealtimeOpts {
  url: string;
  anonKey: string;
  broadcast(topic: string, event: string, payload: Record<string, unknown>): Promise<void>;
}

/** שם ערוץ "המשרד" (סודי, מתחלף כל חודש). משותף ל-rever-api ול-rever-gcal (נקישה כשנכנס משהו מגוגל) */
export function officeTopicOf(secret: string) {
  const month = new Date().toISOString().slice(0, 7);
  return "office:" + deps.hmacSha256("office:" + month, secret).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface HandlerOpts {
  devOrigins?: boolean;
  realtime?: RealtimeOpts;
  mcpUrl?: string;
  internal?: boolean;
  mcpPathKeys?: boolean;
  syncOverlapMs?: number;
  /** REVER_TOKEN_SECRET: מפתח החתימה מ-Edge secrets (לא מהמסד). ריק = app_config.SECRET כמו קודם */
  tokenSecret?: string;
  /** REVER_MCP_ENABLED=1: פעולות מפתחות ה-AI (ai_key*) זמינות. בלי = נדחות בשרת */
  mcpEnabled?: boolean;
}

export function makeHandler(db: Client, source: string, log: (e: unknown) => void = console.error, opts: HandlerOpts = {}) {
  const rt = createRuntime(source, deps);
  const TABLE_ORDER = rt.tables();

  /** כל הטבלאות ש-Code.gs מכיר, רק העמודות שלו, בדפים של 1000 */
  async function loadTables(only?: string[]): Promise<Record<string, Row[]>> {
    const raw = await loadTablesRaw(only);
    for (const t of TABLE_ORDER) raw[t] ??= [];
    return rt.normalize(raw);
  }
  /** רק הטבלאות שביקשו (בלי למלא את השאר) */
  async function loadTablesRaw(only?: string[]): Promise<Record<string, Row[]>> {
    const out: Record<string, Row[]> = {};
    await Promise.all(
      TABLE_ORDER.map(async (t) => {
        if (only && !only.includes(t)) return;
        // דפים לפי מזהה (keyset): סדר יציב, בלי שורה כפולה או חסרה גם כשנוספות שורות באמצע
        const rows: Row[] = [];
        const seen = new Set<string>();
        for (let last: string | null = null; ; ) {
          let q = db.from(t).select(rt.columns(t).join(",")).order("id", { ascending: true }).limit(PAGE);
          if (last !== null) q = q.gt("id", last);
          const { data, error } = await q;
          if (error) throw new Error(`${t}: ${error.message}`);
          for (const r of (data ?? []) as Row[]) {
            const id = String(r.id);
            if (seen.has(id)) throw new Error(`${t}: שורה כפולה בטעינה (${id})`); // לא ממשיכים לשמירה עם נתונים שגויים
            seen.add(id);
            rows.push(r);
          }
          if (!data || data.length < PAGE) break;
          last = String((data as Row[])[data.length - 1].id);
        }
        out[t] = rows;
      }),
    );
    return out;
  }

  /** שורות מטבלה לפי מסנן (בדפים לפי מזהה, כמו בטעינה המלאה) */
  /** שורות לפי רשימת מזהים, במנות (רשימה ארוכה בכתובת אחת נכשלת ב-REST) */
  async function selectIn(t: string, col: string, ids: string[]): Promise<Row[]> {
    const parts: string[][] = [];
    for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100));
    return (await Promise.all(parts.map((p) => selectWhere(t, (q) => q.in(col, p))))).flat();
  }
  async function selectWhere(t: string, filter: (q: Client) => Client): Promise<Row[]> {
    const rows: Row[] = [];
    for (let last: string | null = null; ; ) {
      let q = filter(db.from(t).select(rt.columns(t).join(","))).order("id", { ascending: true }).limit(PAGE);
      if (last !== null) q = q.gt("id", last);
      const { data, error } = await q;
      if (error) throw new Error(`${t}: ${error.message}`);
      rows.push(...((data ?? []) as Row[]));
      if (!data || data.length < PAGE) break;
      last = String((data as Row[])[data.length - 1].id);
    }
    return rows;
  }
  const uniq = (xs: unknown[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && !!x && x.length <= 200))];
  /** מזהה האירוע מתוך אסימון הזוג (לא נבדק כאן; Code.gs בודק את החתימה). רק כדי לדעת אילו שורות לטעון */
  const pidOf = (session: unknown) => {
    try {
      const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(String(session).split(".")[0].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
      return typeof o.pid === "string" ? o.pid : "";
    } catch {
      return "";
    }
  };

  /**
   * מה לטעון לכל פעולה. שלוש הטבלאות הגדולות (לידים, מוזמנים, היסטוריה) נטענות חלקית: רק השורות שהפעולה נוגעת בהן.
   * כל שאר הטבלאות: רק כש-Code.gs קורא אותן (need → טוענים את כל הטבלה ומריצים שוב). כך ההזדהות רצה ראשונה, על הצוות בלבד.
   * preload: טבלאות שברור שנצטרך (חוסך סבבים)
   */
  /** נקודת ההתחלה של רענון מצטבר (פחות דקה), או null = טעינה מלאה. ישן מיומיים / עתידי / לא תקין = מלאה */
  function sinceOf(p: Record<string, unknown> | null): string | null {
    if (typeof p?.since !== "string") return null;
    const t = Date.parse(p.since);
    if (!Number.isFinite(t) || t > Date.now() + 60_000 || Date.now() - t > 2 * 86_400_000) return null;
    return new Date(t - (opts.syncOverlapMs ?? SYNC_OVERLAP_MS)).toISOString();
  }
  /** ליד שעבר לסל המחזור: למסך זה כמו שנמחק (והמסך מוריד גם את מה ששייך לו) */
  function withGone(d: Record<string, string[]>, gone: unknown) {
    if (Array.isArray(gone) && gone.length) d.leads = uniq([...(d.leads ?? []), ...gone]);
    return d;
  }
  async function deletedSince(since: string): Promise<Record<string, string[]>> {
    const { data, error } = await db.from("row_deletes").select("tbl,row_id").gt("at", since).limit(20_000);
    if (error) throw new Error(`row_deletes: ${error.message}`);
    const out: Record<string, string[]> = {};
    for (const r of (data ?? []) as { tbl: string; row_id: string }[]) if (TABLE_ORDER.includes(r.tbl)) (out[r.tbl] ??= []).push(r.row_id);
    return out;
  }

  function loadPlan(action: string, p: Record<string, unknown> | null, plans?: Row[]): { preload: string[]; partial: Record<string, () => Promise<Row[]>> } {
    const row = (p?.row ?? {}) as Row;
    const table = String(p?.table ?? "");
    const none = async () => [] as Row[];
    const leadsIn = (ids: string[]) => () => (ids.length ? selectIn("leads", "id", ids) : none());
    const byLead = (t: string, ids: string[], extraIds: string[] = []) => async () => {
      const a = ids.length ? await selectIn(t, "lead_id", ids) : [];
      const b = extraIds.length ? await selectIn(t, "id", extraIds) : [];
      const seen = new Set(a.map((r) => String(r.id)));
      return [...a, ...b.filter((r) => !seen.has(String(r.id)))];
    };
    const scope = (ids: string[], extra: { guests?: string[]; activities?: string[] } = {}) => ({ leads: leadsIn(ids), guests: byLead("guests", ids, extra.guests), activities: byLead("activities", ids, extra.activities) });
    switch (action) {
      case "staff":
      case "login":
      case "owner_setup":
      case "setup_first":
      case "set_pin":
      case "logout_all":
      case "logout":
      case "me":
      case "admin_mode_unlock":
        return { preload: ["members"], partial: { leads: none, guests: none, activities: none } };
      case "load": {
        // רענון מצטבר: רק מה שהשתנה מאז הפעם הקודמת (עם חפיפה של דקה לשעונים / שמירות שהתחילו לפני ונגמרו אחרי)
        const since = sinceOf(p);
        if (since) {
          const changed = (t: string) => () => selectWhere(t, (q) => q.gt("sync_at", since));
          const tables = TABLE_ORDER.filter((t) => t !== "members" && t !== "tombstones");
          return { preload: ["members"], partial: Object.fromEntries(tables.map((t) => [t, changed(t)])) };
        }
        // הכל חוץ ממוזמנים והיסטוריה (נטענים לכל כרטיס ב-load_card). מהם: רק של לידים בארכיון (למסך הארכיון)
        let archived: Promise<string[]> | null = null;
        const ofArchived = (t: string) => async () => {
          archived ??= selectWhere("leads", (q) => q.not("archived_at", "is", null)).then((rows) => rows.map((r) => String(r.id)));
          const ids = await archived;
          return ids.length ? selectIn(t, "lead_id", ids) : [];
        };
        return { preload: TABLE_ORDER.filter((t) => !["guests", "activities", "tombstones"].includes(t)), partial: { guests: ofArchived("guests"), activities: ofArchived("activities") } };
      }
      case "upsert": {
        const ids = uniq([table === "leads" || table === "event_plans" ? row.id : null, row.lead_id]);
        return { preload: ["members", table].filter((t) => t !== "leads" && t !== "guests" && t !== "activities"), partial: scope(ids, { guests: table === "guests" ? uniq([row.id]) : [], activities: table === "activities" ? uniq([row.id]) : [] }) };
      }
      case "remove": {
        const id = typeof p?.id === "string" ? p.id : "";
        const ids = table === "leads" ? [id] : [];
        // מחיקה: גם הקבצים (קובץ של אירוע / ספק שנמחק יוצא מ-Storage)
        return { preload: ["members", "files", table].filter((t) => !["leads", "guests", "activities"].includes(t)), partial: scope(ids, { guests: table === "guests" ? [id] : [], activities: table === "activities" ? [id] : [] }) };
      }
      case "guests_save": {
        const lead = uniq([p?.lead_id]);
        const upIds = uniq(((p?.upserts ?? []) as Row[]).map((g) => g?.id));
        return { preload: ["members", "tombstones"], partial: scope(lead, { guests: upIds }) };
      }
      case "leads_bulk": {
        // רק הלידים שבבקשה (עד 600); ההיסטוריה רק מתווספת (לא צריך לטעון אותה)
        const ids = uniq(((Array.isArray(p?.items) ? p.items : []) as Row[]).slice(0, 600).map((x) => x?.id));
        return { preload: ["members"], partial: { leads: leadsIn(ids), guests: none, activities: none } };
      }
      case "cal_done":
        return { preload: ["members"], partial: { calendar_items: () => selectIn("calendar_items", "id", uniq([p?.id])) } };
      case "cal_link": {
        // הפריט, הליד החדש והקודם (לבדיקה ולהיסטוריה); ההיסטוריה רק מתווספת
        const item = () => selectIn("calendar_items", "id", uniq([p?.id]));
        return { preload: ["members"], partial: { calendar_items: item, leads: leadsIn(uniq([p?.lead_id, p?.prev])), activities: none } };
      }
      case "cal_recat":
        // רק הפריטים של הקטגוריה שנמחקת
        return { preload: ["members"], partial: { calendar_items: () => selectWhere("calendar_items", (q) => q.eq("cat", String(p?.from ?? ""))) } };
      case "tasks_save":
        return { preload: ["members", "event_plans"], partial: scope(uniq([p?.id])) };
      case "lead_merge":
      case "lead_dup_dismiss": {
        const ids = uniq([p?.keep, p?.other, p?.a, p?.b]);
        const other = typeof p?.other === "string" ? p.other : "";
        // איחוד: גם לידים אחרים שסימנו את השני כ"אולי כפול"
        const leads = async () => {
          const a = await leadsIn(ids)();
          if (!other) return a;
          const b = await selectWhere("leads", (q) => q.like("dup_suspect", `%${other.replace(/[%_\\]/g, "")}%`));
          const seen = new Set(a.map((r) => String(r.id)));
          return [...a, ...b.filter((r) => !seen.has(String(r.id)))];
        };
        // כל מה ששייך לשני הלידים (עובר לזה שנשאר): רק השורות שלהם, לא הטבלאות כולן
        const kids = Object.fromEntries(MERGE_KIDS.map((t) => [t, byLead(t, ids)]));
        const plansOf = () => (ids.length ? selectIn("event_plans", "id", ids) : none());
        return { preload: ["members"], partial: { ...scope(ids), ...kids, leads, event_plans: plansOf } };
      }
      case "recycle_list":
      case "lead_restore":
      case "lead_purge": {
        // סל המחזור: הלידים שבו (או הליד הזה) + מה ששייך להם; שחזור של איחוד: גם מה שאצל הליד שנשאר
        let ids: Promise<string[]> | null = null;
        const leadIds = () =>
          (ids ??= (action === "recycle_list" ? selectWhere("leads", (q) => q.not("deleted_at", "is", null)) : selectIn("leads", "id", uniq([p?.id]))).then((rows) =>
            uniq(rows.flatMap((r) => [r.id, r.merged_into])),
          ));
        const of = (t: string) => async () => {
          const x = await leadIds();
          return x.length ? selectIn(t, "lead_id", x) : [];
        };
        const kids = Object.fromEntries([...MERGE_KIDS, "guests", "activities"].map((t) => [t, of(t)]));
        return {
          preload: ["members"],
          partial: { ...kids, leads: async () => { const x = await leadIds(); return x.length ? selectIn("leads", "id", x) : []; }, event_plans: async () => { const x = await leadIds(); return x.length ? selectIn("event_plans", "id", x) : []; } },
        };
      }
      case "file_upload_url":
      case "file_download_url":
        return { preload: ["members", "files", "suppliers"], partial: scope(uniq([p?.lead_id])) };
      case "portal_login":
      case "portal_view":
      case "portal_tasks":
      case "portal_guests":
      case "portal_guests_save": {
        const tokenPlan = action === "portal_login" ? plans?.find((x) => x.portal_token === p?.portal_token)?.id : null;
        const pid = String(tokenPlan ?? pidOf(p?.session) ?? "");
        // שמירת מוזמנים של הזוג: גם המזהים שנשלחו (לפי id), כדי שמזהה של מוזמן מאירוע אחר יתגלה ויידחה ("מוזמן לא נמצא")
        const sent = action === "portal_guests_save" ? uniq(((Array.isArray(p?.upserts) ? p?.upserts : []) as Row[]).map((g) => g?.id)) : [];
        return { preload: ["members", "event_plans", "settings"], partial: scope(pid ? [pid] : [], { guests: sent }) };
      }
      default:
        // פעולה שלא מופיעה כאן: בלי טעינה חלקית בכלל (כל טבלה שנקראת נטענת שלמה). בטוח, רק פחות מהיר
        return { preload: ["members"], partial: {} };
    }
  }
  /** טעינה לפי התוכנית + טבלאות שלמות שהתבקשו (need) */
  async function loadPlanned(action: string, p: Record<string, unknown> | null, full: Set<string>): Promise<Record<string, Row[]>> {
    const out: Record<string, Row[]> = {};
    // הזוג: צריך את כרטיסי האירוע כדי לדעת איזה ליד לטעון
    let plans: Row[] | undefined;
    if (action === "portal_login") plans = (await loadTables(["event_plans"])).event_plans;
    const plan = loadPlan(action, p, plans);
    const want = new Set([...plan.preload, ...full]);
    const partial = Object.entries(plan.partial).filter(([t]) => !full.has(t));
    const fullList = [...want].filter((t) => !partial.some(([pt]) => pt === t));
    const [tables] = await Promise.all([
      fullList.length ? loadTablesRaw(fullList) : Promise.resolve({} as Record<string, Row[]>),
      ...partial.map(async ([t, f]) => void (out[t] = await f())),
    ]);
    Object.assign(out, tables);
    return rt.normalize(out, true);
  }

  /**
   * שם הערוץ של כרטיס: נגזר מהסוד של השרת ומתחלף כל חודש, כך שאי אפשר לנחש אותו. מוחזר רק לעובד מחובר ופעיל
   * (load_card). בערוץ עוברים רק "השתנה" (גרסה + שם) ונוכחות (מזהה ושם עובד, איפה מקליד). אף פעם לא נתונים.
   */
  function cardTopic(config: Record<string, string>, leadId: string) {
    const month = new Date().toISOString().slice(0, 7);
    return "card:" + deps.hmacSha256("card:" + leadId + ":" + month, config.SECRET).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  /** ערוץ "המשרד": שינויים ברשימות שאינן כרטיס (לידים, ספקים, יומן, משימות, הגדרות). אותו עיקרון: שם סודי, בלי נתונים */
  const officeTopic = (config: Record<string, string>) => officeTopicOf(config.SECRET);
  function pingOffice(config: Record<string, string>, tables: Iterable<string>) {
    if (!opts.realtime || !config.SECRET) return;
    // כרטיס האירוע, המוזמנים וההיסטוריה: יש להם ערוץ כרטיס משלהם, והרשימות לא מציגות אותם
    const t = [...new Set(tables)].filter((x) => !["event_plans", "guests", "activities"].includes(x));
    if (t.length) opts.realtime.broadcast(officeTopic(config), "changed", { tables: t }).catch(log);
  }
  /** "נקישה" למי שבכרטיס: טענו אותו מחדש. בלי נתונים. כישלון לא מכשיל את השמירה */
  function ping(config: Record<string, string>, leadIds: Iterable<string>, payload: Record<string, unknown>) {
    if (!opts.realtime || !config.SECRET) return;
    for (const id of new Set(leadIds)) opts.realtime.broadcast(cardTopic(config, id), "changed", payload).catch(log);
  }

  /** כרטיס אחד (ליד + כרטיס אירוע), מסונן בדיוק כמו בטעינה הרגילה (loadAll_), + פרטי הערוץ */
  async function loadCardAction(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return { error: "בקשה לא תקינה" };
    const [tables, config, lead, plan, guests, activities] = await Promise.all([
      loadTables(["members"]),
      loadConfig(),
      loadRow("leads", id),
      loadRow("event_plans", id),
      selectWhere("guests", (q) => q.eq("lead_id", id)),
      selectWhere("activities", (q) => q.eq("lead_id", id)),
    ]);
    const store: Store = { tables: rt.normalize({ ...tables, leads: lead ? [lead] : [], event_plans: plan ? [plan] : [], guests, activities }), config };
    let me: { id: string; name: string };
    try {
      me = rt.invoke(store, "authAm_", [body.token, body.am]).result as { id: string; name: string };
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: x.message, code: x.code ?? "auth" };
    }
    const out = rt.invoke(store, "loadAll_", [me]).result as Record<string, Row[]>;
    return {
      lead: (out.leads ?? [])[0] ?? null,
      plan: (out.event_plans ?? [])[0] ?? null,
      // מוזמנים והיסטוריה של הכרטיס: לא באים בטעינה הכללית, רק כאן (אחרי אותו סינון הרשאות של Code.gs)
      guests: out.guests ?? [],
      activities: out.activities ?? [],
      me: { id: me.id, name: me.name },
      rt: opts.realtime && config.SECRET ? { url: opts.realtime.url, key: opts.realtime.anonKey, topic: cardTopic(config, id) } : null,
    };
  }

  async function loadRow(t: string, id: string): Promise<Row | null> {
    const { data, error } = await db.from(t).select(rt.columns(t).join(",")).eq("id", id).maybeSingle();
    if (error) throw new Error(`${t}: ${error.message}`);
    return (data as Row) ?? null;
  }

  /**
   * שמירה לפי פריט: טוען רק את הצוות ואת השורה (לא את כל המסד). כל פעולה נבדקת בהרשאות של Code.gs עצמו:
   * מריצים את upsert_ על השורה עם הפעולה בזיכרון, ומה ש-Code.gs לא היה כותב (עלות בלי כספים, מחיר בלי מחירים,
   * קוד הזוג, ארכיון בלי הרשאה, טקסט ארוך…) לא נשלח. ואז rever_patch מבצע את הכל בטרנזקציה על השורה העדכנית.
   */
  async function patchAction(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const table = String(body.table ?? ""), id = typeof body.id === "string" ? body.id : "";
    const ops = body.ops as Op[];
    if (!["leads", "event_plans"].includes(table) || !id || !Array.isArray(ops) || !ops.length || ops.length > 300) return { error: "בקשה לא תקינה" };
    const [tables, config, lead, plan] = await Promise.all([loadTables(["members"]), loadConfig(), loadRow("leads", id), table === "event_plans" ? loadRow("event_plans", id) : Promise.resolve(null)]);
    const raw: Record<string, Row[]> = { ...tables, leads: lead ? [lead] : [], event_plans: plan ? [plan] : [] };
    const store: Store = { tables: rt.normalize(raw), config };
    let me: { id: string; name: string };
    try {
      me = rt.invoke(store, "authAm_", [body.token, body.am]).result as { id: string; name: string };
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: x.message, code: x.code ?? "auth" };
    }
    if (!lead) return { error: "האירוע לא נמצא" };
    const cur = ((store.tables[table] ?? []).find((r) => r.id === id) ?? { id }) as PRow;
    const results: (OpResult | null)[] = [];
    const send: Op[] = [];
    for (const op of ops) {
      const deny = (error: string) => results.push({ status: "denied", error });
      if (!op || typeof op !== "object" || typeof op.col !== "string") { deny("בקשה לא תקינה"); continue; }
      // חיבור ה-AI: בכרטיס האירוע רק שורות לו"ז (הוספה / עדכון). שאר הכרטיס לא
      if ((me as { ai?: boolean }).ai && table === "event_plans" && (op.col !== "timeline" || !["add", "set"].includes(op.op))) { deny("לא זמין בחיבור ה-AI"); continue; }
      const next = applyOp(cur, op).row;
      let wrote: PRow;
      try {
        const r = rt.invoke(store, "upsert_", [me, table, next, cur]);
        const ch = r.changes.find((c) => c.table === table && c.id === id);
        wrote = { ...cur, ...(ch?.values ?? {}) };
      } catch (e) {
        deny((e as Error).message);
        continue;
      }
      if (same(wrote[op.col], next[op.col])) {
        send.push(op.op === "field" && (op.value === "" || op.value === undefined) ? { ...op, value: null } : op);
        results.push(null);
        continue;
      }
      // רשימה: מה ש-Code.gs השאיר כמו שהיה (שדה בלי הרשאה) יורד מהפעולה, השאר נשמר
      if (op.op === "add" || op.op === "restore" || op.op === "set") {
        const itemId = op.op === "set" ? op.id : op.item.id;
        const got = ((parseJson(wrote[op.col]) as PRow[]) ?? []).find((x) => x && x.id === itemId);
        const want = ((parseJson(next[op.col]) as PRow[]) ?? []).find((x) => x && x.id === itemId);
        const asked = op.op === "set" ? op.fields : op.item;
        const keep = Object.keys(asked).filter((k) => k !== "id" && got && want && same(got[k], want[k]));
        if (got && keep.length) {
          const pick = (o: PRow) => Object.fromEntries(keep.map((k) => [k, o[k]]));
          send.push(op.op === "set" ? { ...op, fields: pick(op.fields), was: op.was && pick(op.was) } : { ...op, item: { id: itemId, ...pick(op.item) } });
          results.push(null);
          continue;
        }
      }
      deny("אין הרשאה לשנות את זה");
    }
    let applied: { row_rev?: number; results?: OpResult[] } = {};
    if (send.length) {
      const { data, error } = await db.rpc("rever_patch", { p_table: table, p_id: id, p_ops: send, p_member_id: me.id, p_member_name: me.name });
      if (error) {
        if (error.code && PG_MESSAGES[error.code]) return { error: PG_MESSAGES[error.code] };
        throw new Error(`rever_patch: ${error.message}`);
      }
      applied = data as typeof applied;
      ping(config, [id], { rev: applied.row_rev ?? null, by: me.name, fields: [...new Set(send.map((o) => o.col))] }); // אילו שדות השתנו (שמות בלבד)
      pingOffice(config, [table]);
    }
    // מה שחוזר (ערך קודם / פריט שנמחק) בלי עלויות למי שאין לו כספים
    const costs = !!(me as { am?: boolean }).am; // עלויות: רק במצב מנהל
    const PRIV = ["cost", "cost_paid", "rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat"];
    // גם בתוך רשימה (replace מחזיר את הרשימה הקודמת כולה): פריט בלי עלויות
    const deep = (v: unknown): unknown => (Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? clean(v as PRow) : v);
    const clean = (o?: PRow): PRow | undefined => o && Object.fromEntries(Object.entries(o).filter(([k]) => costs || !PRIV.includes(k)).map(([k, v]) => [k, costs ? v : deep(v)]));
    const out = [...(applied.results ?? [])];
    const merged = results.map((r) => r ?? (out.shift() as OpResult)).map((r) => ({ ...r, prev: clean(r.prev), item: clean(r.item) as OpResult["item"] }));
    return { ok: true, row_rev: applied.row_rev ?? null, results: merged, by: me.name };
  }

  /** שגיאה מהדפדפן (גם לפני כניסה): נשמרת בלי מידע אישי. תמיד "ok", כדי שדיווח לא ייצור עוד שגיאות */
  async function clientErrorAction(body: Record<string, unknown>) {
    const { error } = await db.from("client_errors").insert(cleanClientError(body));
    if (error) log(new Error(`client_errors: ${error.message}`));
    else await trimClientErrors().catch(log);
    return { ok: true };
  }
  /** תקרה לטבלה: מעל CLIENT_ERRORS_MAX שורות נמחקות הישנות (לפי מזהה עולה). כישלון לא מכשיל את הדיווח */
  async function trimClientErrors() {
    const { data, error } = await db.from("client_errors").select("id").order("id", { ascending: false }).range(CLIENT_ERRORS_MAX, CLIENT_ERRORS_MAX);
    if (error) throw new Error(`client_errors: ${error.message}`);
    const edge = (data ?? [])[0] as { id: number } | undefined;
    if (!edge) return;
    const { error: e2 } = await db.from("client_errors").delete().lte("id", edge.id);
    if (e2) throw new Error(`client_errors: ${e2.message}`);
  }
  /** "שגיאות אחרונות" בהגדרות: מנהל בלבד, 50 האחרונות */
  async function clientErrorsList(body: Record<string, unknown>) {
    const [tables, config] = await Promise.all([loadTables(["members"]), loadConfig()]);
    let me: { role?: string; ai?: boolean };
    try {
      me = rt.invoke({ tables, config }, "auth_", [body.token]).result as typeof me;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: x.message, code: x.code ?? "auth" };
    }
    if (me.role !== "admin" || me.ai) return { error: "רק מנהלים" };
    const { data, error } = await db.from("client_errors").select("id,at,message,stack,route,version,ua").order("id", { ascending: false }).limit(50);
    if (error) throw new Error(`client_errors: ${error.message}`);
    return { ok: true, errors: data ?? [] };
  }

  /**
   * "מצב המערכת" (מנהל בלבד, קריאה בלבד): מתי היה הגיבוי האחרון (ובן כמה שעות), ותקלות אחרונות של הגיבוי ושל יומן Google.
   * רק מה שכבר שמור ב-app_config (בלי פנייה לגוגל / ל-Storage), ובלי פרטים פנימיים
   */
  async function healthAction(body: Record<string, unknown>) {
    const [tables, config] = await Promise.all([loadTables(["members"]), loadConfig()]);
    let me: { role?: string; ai?: boolean };
    try {
      me = rt.invoke({ tables, config }, "auth_", [body.token]).result as typeof me;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: x.message, code: x.code ?? "auth" };
    }
    if (me.role !== "admin" || me.ai) return { error: "רק מנהלים" };
    const parse = (v: string | undefined) => {
      try {
        return v ? (JSON.parse(v) as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    };
    const last = parse(config.backup_last);
    const at = last && typeof last.at === "string" ? Date.parse(last.at) : NaN;
    const berr = parse(config.backup_error);
    // שגיאות מהמסך ב-7 הימים האחרונים (מספר בלבד; הפירוט ב"תקלות במסך")
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const { data: errs, error: eErr } = await db.from("client_errors").select("id").gt("at", since).limit(1000);
    if (eErr) throw new Error(`client_errors: ${eErr.message}`);
    return {
      errors_7d: (errs ?? []).length,
      ok: true,
      now: new Date().toISOString(),
      backup_last: last ? { at: last.at ?? null, day: last.day ?? null, bytes: last.bytes ?? null, rows: last.rows ?? null, trigger: last.trigger ?? null, encrypted: last.encrypted === true } : null,
      backup_age_hours: Number.isFinite(at) ? Math.round(((Date.now() - at) / 3_600_000) * 10) / 10 : null,
      backup_error: berr ? { at: berr.at ?? null, error: berr.error ?? null } : null,
      gcal_error: config.gcal_error || null,
      gcal_last_sync: config.gcal_last_sync || null,
      // איזו כותרת כתובת הגיעה בבקשה הזו (מגבלת קצב לפי כתובת עובדת רק עם cf-connecting-ip)
      ip_header: ipHeaderSeen,
    };
  }

  /** "התנתקות" במכשיר: חסימות של אסימונים שכבר פגו נמחקות (הן לא נחוצות יותר) */
  async function pruneDenied() {
    const { data, error } = await db.from("app_config").select("key,value").like("key", "tok_deny:%");
    if (error) throw new Error(`app_config: ${error.message}`);
    const old = ((data ?? []) as { key: string; value: string }[]).filter((r) => Number(r.value) < Date.now()).map((r) => r.key);
    for (let i = 0; i < old.length; i += 100) {
      const { error: e2 } = await db.from("app_config").delete().in("key", old.slice(i, i + 100));
      if (e2) throw new Error(`app_config: ${e2.message}`);
    }
  }

  /**
   * מפתחות לחיבור ה-AI (rever-mcp): מנהל יוצר / רואה / מבטל את המפתחות של עצמו. המפתח מוחזר פעם אחת בלבד;
   * בטבלה ai_keys נשמר רק sha256. אסימון של חיבור ה-AI עצמו לא יכול לנהל מפתחות
   */
  async function aiKeyAction(body: Record<string, unknown>, action: string): Promise<Record<string, unknown>> {
    const [tables, config] = await Promise.all([loadTables(["members"]), loadConfig()]);
    let me: { id: string; name: string; role?: string; ai?: boolean; pin_ver?: number };
    try {
      me = rt.invoke({ tables, config }, "auth_", [body.token]).result as typeof me;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: x.message, code: x.code ?? "auth" };
    }
    if (me.role !== "admin" || me.ai) return { error: "רק מנהלים" };
    const list = async () => {
      const { data, error } = await db.from("ai_keys").select("id,label,created,last_used,revoked").eq("member_id", me.id);
      if (error) throw new Error(`ai_keys: ${error.message}`);
      return ((data ?? []) as Row[]).sort((x, y) => String(y.created).localeCompare(String(x.created)));
    };
    if (action === "ai_keys") return { ok: true, keys: await list(), url: opts.mcpUrl ?? null };
    if (action === "ai_key_revoke") {
      const id = typeof body.id === "string" ? body.id : "";
      const { error } = await db.from("ai_keys").update({ revoked: new Date().toISOString() }).eq("id", id).eq("member_id", me.id);
      if (error) throw new Error(`ai_keys: ${error.message}`);
      return { ok: true, keys: await list() };
    }
    if (action === "ai_key_create") {
      if ((await list() as Row[]).filter((k) => !k.revoked).length >= 5) return { error: "עד 5 מפתחות פעילים. בטלו מפתח ישן" };
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const key = "rvr_" + deps.b64([...bytes], true).replace(/=+$/, "");
      const hash = deps.sha256(key).map((b) => b.toString(16).padStart(2, "0")).join("");
      const label = String(body.label ?? "ChatGPT").slice(0, 60);
      const { error } = await db.from("ai_keys").insert({ id: deps.uuid(), member_id: me.id, hash, pin_ver: Number(me.pin_ver) || 0, label, created_by: me.name });
      if (error) throw new Error(`ai_keys: ${error.message}`);
      return { ok: true, key, url: opts.mcpUrl ?? null, path_url: opts.mcpUrl && opts.mcpPathKeys ? `${opts.mcpUrl}/${key}` : null, keys: await list() }; // המפתח נפרד מהכתובת (כותרת Authorization); path_url רק במצב הזמני
    }
    return { error: "בקשה לא תקינה" };
  }

  /** PropertiesService של Code.gs: הסוד לחתימת אסימונים, בטבלה app_config. נוצר פעם אחת, בלי מרוץ */
  async function loadConfig(): Promise<Record<string, string>> {
    const read = async () => {
      const { data, error } = await db.from("app_config").select("key,value");
      if (error) throw new Error(`app_config: ${error.message}`);
      return Object.fromEntries(((data ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    };
    // מפתח החתימה מ-Edge secrets: לא קוראים ולא יוצרים אותו במסד
    if (opts.tokenSecret) return applyTokenSecret(await read(), opts.tokenSecret).cfg;
    let cfg = await read();
    if (!cfg.SECRET) {
      const { error } = await db.from("app_config").upsert({ key: "SECRET", value: deps.uuid() + deps.uuid() }, { onConflict: "key", ignoreDuplicates: true });
      if (error) throw new Error(`app_config: ${error.message}`);
      cfg = await read(); // שתי בקשות ראשונות במקביל מקבלות את אותו סוד
    }
    return cfg;
  }

  /** Storage: יוצר את ה-bucket הפרטי בפעם הראשונה אם הוא חסר */
  async function signedUpload(path: string) {
    const go = () => db.storage.from(BUCKET).createSignedUploadUrl(path);
    let r = await go();
    if (r.error && /not found/i.test(r.error.message)) {
      await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES, allowedMimeTypes: ALLOWED_MIME });
      r = await go();
    }
    if (r.error) throw new Error(`storage: ${r.error.message}`);
    return r.data as { signedUrl: string; path: string; token: string };
  }

  /**
   * קבצים (לפני Code.gs): רק עובד מחובר (אסימון עובד של Code.gs, דרך auth_). אסימון של זוג או בלי אסימון = נדחה.
   * העלאה: מחזיר כתובת חתומה להעלאה ישירה ל-Storage + הנתיב, ואז המסך שומר שורה ב-files (דרך Code.gs).
   * הורדה: לפי מזהה שורה ב-files, כתובת חתומה ל-5 דקות.
   */
  async function fileAction(body: Record<string, unknown>, store: Store): Promise<Record<string, unknown>> {
    let me: Row;
    try {
      me = rt.invoke(store, "auth_", [body.token]).result as Row;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: x.message, code: x.code ?? "auth" };
    }
    if (me.ai) return { error: "לא זמין בחיבור ה-AI" };
    const allowedKind = (kind: unknown) => rt.invoke(store, "fileAllowed_", [me, kind]).result === true;
    if (body.action === "file_upload_url") {
      const kind = typeof body.kind === "string" ? body.kind : "other";
      if (!allowedKind(kind)) return { error: "חוזים, הצעות מחיר וקבלות: רק עם הרשאת מחירים" };
      // מגבלת העלאות לעובד: 20 בדקה (תקלה במונה = נחסם, כי זו פעולה שמייצרת כתובות חתומות)
      const { data: okUp, error: eUp } = await db.rpc("rever_hit", { p_key: `upload:${String(me.id)}:${Math.floor(Date.now() / 60000)}`, p_limit: UPLOADS_PER_MIN });
      if (eUp || okUp === false) return { error: "יותר מדי העלאות כרגע. נסו שוב בעוד דקה" };
      const lead = typeof body.lead_id === "string" ? body.lead_id : "", sup = typeof body.supplier_id === "string" ? body.supplier_id : "";
      if (!!lead === !!sup) return { error: "מסמך שייך לאירוע או לספק" };
      if (lead && !store.tables.leads.some((l) => l.id === lead)) return { error: "האירוע לא נמצא" };
      if (sup && !store.tables.suppliers.some((x) => x.id === sup)) return { error: "הספק לא נמצא" };
      if (Number(body.size) > MAX_BYTES) return { error: `קובץ גדול מדי (עד ${MAX_BYTES / 1024 / 1024}MB)` };
      // מזהה עם ":" (כל אירוע מיובא) מקודד לשם תיקייה תקין; אותו כלל בבדיקת השורה (fileOwnerKey_ ב-Code.gs)
      const key = String(rt.invoke(store, "fileOwnerKey_", [lead || sup]).result ?? "");
      if (!/^(?:[A-Za-z0-9_-]{1,64}|x\.[0-9a-f]{2,256})$/.test(key)) return { error: "מזהה לא תקין" };
      const owner = lead ? `events/${key}` : `suppliers/${key}`;
      const path = `${owner}/${deps.uuid()}-${safeName(String(body.name ?? ""))}`;
      const up = await signedUpload(path);
      return { upload_url: up.signedUrl, path };
    }
    const f = store.tables.files.find((x) => x.id === body.file_id);
    if (!f || !f.path || !allowedKind(f.kind)) return { error: "הקובץ לא נמצא" };
    const { data, error } = await db.storage.from(BUCKET).createSignedUrl(String(f.path), 300, { download: String(f.name ?? "file") });
    if (error) throw new Error(`storage: ${error.message}`);
    return { url: data.signedUrl };
  }

  /**
   * קבצים שיוצאים מ-Storage אחרי השמירה: מסמך שנמחק, וכל המסמכים של אירוע / ספק שנמחקו (השורות נמחקות ב-cascade).
   * קובץ שעוד יש שורה שמפנה אליו לא נמחק. נאסף מה-store לפני השמירה.
   */
  function goneFiles(store: Store, changes: { table: string; op: string; id: string }[]) {
    const del = (t: string) => new Set(changes.filter((c) => c.table === t && c.op === "delete").map((c) => c.id));
    const files = del("files"), leads = del("leads"), sups = del("suppliers");
    const dropped = (f: Row) => files.has(String(f.id)) || (f.lead_id && leads.has(String(f.lead_id))) || (f.supplier_id && sups.has(String(f.supplier_id)));
    const all = store.tables.files ?? [];
    const keep = new Set(all.filter((f) => !dropped(f)).map((f) => f.path).filter(Boolean));
    return [...new Set(all.filter((f) => dropped(f) && f.path && !keep.has(f.path)).map((f) => String(f.path)))];
  }

  /**
   * כתובת הלקוח לצורך מגבלת קצב: רק cf-connecting-ip. Supabase (המארח) נמצא מאחורי Cloudflare, ש*כותב* את הכותרת הזו
   * מהחיבור עצמו (ערך שהלקוח שלח נדרס). x-real-ip / x-forwarded-for: לא מתועד ב-Supabase מי כותב אותן ובאיזה סדר,
   * והערך הראשון ב-x-forwarded-for בוודאות ניתן לזיוף, לכן לא משתמשים בהן.
   * בלי cf-connecting-ip (ענף מקומי / שינוי אצל Supabase): null = "לא ידוע". ההחלטה השמרנית: לא מגבילים ולא חוסמים לפי
   * כתובת בכלל (אחרת כל המשרד חולק "כתובת" אחת, או שמזייף חוסם אחרים), ונשארים המונים הכלליים, לפי קישור ולפי חשבון.
   * מה הגיע בפועל: health → ip_header (לבדיקה אחרי פריסה)
   */
  let ipHeaderSeen: "cf-connecting-ip" | "none" | null = null;
  const clientIp = (req: Request): string | null => {
    const cf = req.headers.get("cf-connecting-ip")?.trim();
    ipHeaderSeen = cf ? "cf-connecting-ip" : "none";
    return cf && /^[0-9a-fA-F.:]{3,64}$/.test(cf) ? cf : null;
  };
  const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, "0")).join("");
  /**
   * false = חרגו מהמגבלה. תקלה במונה: בפעולות בלי הזדהות (כניסה / הגדרה ראשונה / רשימת הצוות) = נחסם (fail-closed);
   * בשאר = מאפשרים (ונרשם ביומן), כדי שהעבודה לא תיעצר בגלל המונה
   */
  async function allowed(action: string, ip: string | null, limit: { ip: number; all?: number }, failClosed = false) {
    const minute = Math.floor(Date.now() / 60000);
    try {
      const [a, b] = await Promise.all([
        ip ? db.rpc("rever_hit", { p_key: `${action}:ip:${ip}:${minute}`, p_limit: limit.ip }) : Promise.resolve({ data: true, error: null }),
        limit.all ? db.rpc("rever_hit", { p_key: `${action}:all:${minute}`, p_limit: limit.all }) : Promise.resolve({ data: true, error: null }),
      ]);
      if (a.error || b.error) throw a.error ?? b.error;
      return a.data !== false && b.data !== false;
    } catch (e) {
      if (failClosed) throw e; // בלי מונה: "תקלה זמנית" (לא ממשיכים בלי מגבלה)
      log(e);
      return true;
    }
  }
  /** טעויות קוד מאותה רשת (10 דקות): מעל IP_PIN_FAILS הכניסה מותרת רק ממכשיר מוכר (Code.gs, ip_blocked) */
  const pinFailKey = (ip: string | null) => `pinfail:${ip}:${Math.floor(Date.now() / 600000)}`;
  /** חתימה ותוקף של אסימון עובד בלבד (verifyToken_ של Code.gs), בלי טבלאות. תקלה = לא תקין (נספר כבלי הזדהות) */
  async function tokenSigned(token: unknown) {
    try {
      const config = await loadConfig();
      return rt.invoke({ tables: {}, config }, "verifyToken_", [token]).result != null;
    } catch (e) {
      log(e);
      return false;
    }
  }
  async function ipBlocked(ip: string | null) {
    if (!ip) return false; // בלי כתובת אמינה: אין חסימה לפי רשת (נשארת הנעילה לפי חשבון)
    try {
      const { data, error } = await db.rpc("rever_peek", { p_key: pinFailKey(ip) });
      if (error) throw error;
      return Number(data) >= IP_PIN_FAILS;
    } catch (e) {
      log(e);
      return true; // fail-closed: בלי מונה, רק מכשיר מוכר
    }
  }

  return async function handle(req: Request): Promise<Response> {
    const cors = corsHeaders(req.headers.get("origin"), !!opts.devOrigins);
    const json = (body: string, status = 200) => new Response(body, { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method === "GET") return json(rt.get());
    if (req.method !== "POST") return json(JSON.stringify({ error: "בקשה לא תקינה" }), 405);
    // גוף גדול מדי: נדחה לפני שקוראים אותו (קבצים עולים ישר ל-Storage, לא דרך כאן)
    if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return json(JSON.stringify({ error: "הבקשה גדולה מדי" }), 413);
    try {
      const body = await req.text();
      if (body.length > MAX_BODY) return json(JSON.stringify({ error: "הבקשה גדולה מדי" }), 413);
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(body);
      } catch {}
      // מגבלת קצב לפני טעינת הנתונים: לכל IP על כל בקשה, ומגבלה צמודה יותר לכניסות ולהחלפת קוד
      const ip = clientIp(req), action = String(parsed?.action ?? "");
      // קריאה פנימית מ-rever-mcp (באותו תהליך, עם מגבלת קצב משלו לכל מפתח): בלי המונה לפי IP
      // אסימון שהחתימה / התוקף שלו לא תקינים = כמו בלי הזדהות (בדיקה זולה, בלי לטעון טבלאות): כך אסימון מזויף לא עוקף
      // את המונה הכללי ולא גורם לטעינה בלי מגבלה
      const signed = !!parsed?.token && !opts.internal && !UNAUTH_ACTIONS.includes(action) ? await tokenSigned(parsed.token) : !!parsed?.token;
      const unauth = UNAUTH_ACTIONS.includes(action) || !signed;
      const portal = PORTAL_ACTIONS.includes(action);
      // המונה הכללי (all) רק לבקשות בלי הזדהות, ובנפרד לזוגות ולצוות; עם אסימון: רק לפי IP (אסימון מזויף נדחה ב-Code.gs).
      // בלי כתובת אמינה (ip === null): בלי מונה לפי IP (אחרת כולם חולקים "כתובת" אחת), רק המונים הכלליים / לפי קישור
      const anyLimit = portal ? RATE.any_portal : RATE.any;
      if (!opts.internal && (unauth || ip) && !(await allowed(portal ? "any_portal" : "any", ip, unauth ? anyLimit : { ip: anyLimit.ip }, unauth))) return json(JSON.stringify({ error: RATE_ERROR }), 429);
      if (!opts.internal && portal) {
        // לכל קישור (כניסה) או סשן (שאר הפעולות): מזהה מגובב, לא הקישור עצמו
        const subject = action === "portal_login" ? "t:" + hex(deps.sha256("portal:" + String(parsed?.portal_token ?? ""))).slice(0, 24) : "p:" + String(pidOf(parsed?.session) || "none").slice(0, 64);
        if (!(await allowed("portal_link", subject, RATE.portal_link, true))) return json(JSON.stringify({ error: RATE_ERROR }), 429);
      }
      if (!opts.internal && RATE[action] && action !== "any" && (ip || RATE[action].all) && !(await allowed(action, ip, RATE[action], unauth))) return json(JSON.stringify({ error: RATE_ERROR }), 429);
      // כניסת עובד: האם מהרשת הזו היו יותר מדי טעויות (הדפדפן לא קובע את זה)
      let reqBody = body;
      if (parsed && (action === "login" || action === "owner_setup")) {
        parsed.ip_blocked = opts.internal ? false : await ipBlocked(ip);
        reqBody = JSON.stringify(parsed);
      }
      if (parsed && /^ai_key/.test(action)) return json(JSON.stringify(opts.mcpEnabled ? await aiKeyAction(parsed, action) : { error: AI_KEYS_OFF, code: "off" }));
      if (parsed && action === "health") return json(JSON.stringify(await healthAction(parsed)));
      if (parsed && action === "client_error") return json(JSON.stringify(await clientErrorAction(parsed)));
      if (parsed && action === "client_errors") return json(JSON.stringify(await clientErrorsList(parsed)));
      if (parsed && action === "patch") return json(JSON.stringify(await patchAction(parsed)));
      if (parsed && action === "load_card") return json(JSON.stringify(await loadCardAction(parsed)));
      let store: Store = { tables: {}, config: {} };
      let r: ReturnType<typeof rt.post> | null = null;
      // שמירה של עובד שהתנגשה (מישהו שמר את אותה שורה בדיוק עכשיו): טוענים שוב ומריצים מול המצב הטרי, עד 5 פעמים.
      // הבסיס מגיע מהבקשה, אז המיזוג מול המצב הטרי נכון. כניסות לא: שם ההתנגשות מכוונת (ניסיון אחד לכל מצב)
      const full = new Set<string>(); // טבלאות ש-Code.gs ביקש ושלא היו בתוכנית: נטענות שלמות
      let startedAt = "";
      for (let attempt = 1; ; attempt++) {
        startedAt = new Date().toISOString();
        const [tables, config] = await Promise.all([loadPlanned(action, parsed, full), loadConfig()]);
        store = { tables, config };
        if (parsed && FILE_ACTIONS.includes(action)) {
          try {
            return json(JSON.stringify(await fileAction(parsed, store)));
          } catch (e) {
            const need = (e as { code?: string; message?: string }).code === "need" ? String((e as Error).message).slice(7) : "";
            if (!need || full.has(need) || attempt > 8) throw e;
            full.add(need);
            continue;
          }
        }
        r = rt.post(store, reqBody);
        // רענון מצטבר והרשאות העובד השתנו מאז (נחשף / הוסתר משהו): טוענים הכל
        if (parsed && action === "load" && sinceOf(parsed)) {
          const pk = /"pk":"([^"]*)"/.exec(r.body)?.[1];
          if (pk !== undefined && pk !== parsed.pk) {
            delete parsed.since;
            reqBody = JSON.stringify(parsed);
            continue;
          }
        }
        const need = /^\{"error":"__need:([a-z_]+)"/.exec(r.body)?.[1];
        if (need) {
          if (full.has(need) || attempt > 8) throw new Error("need loop: " + need);
          full.add(need);
          continue;
        }
        try {
          await persist(db, r.changes, TABLE_ORDER);
          break;
        } catch (e) {
          if (!(e instanceof CasConflict)) throw e;
          if (!RETRY_ACTIONS.includes(action) || attempt >= SERVER_RETRIES) return json(conflictBody(e));
          await new Promise((res) => setTimeout(res, 30 + Math.random() * 170 * attempt));
        }
      }
      if (!r) throw new Error("no result");
      // שמירה רגילה שנגעה בכרטיס (ליד / כרטיס אירוע / מוזמנים / משימות הזוג): נקישה למי שבכרטיס
      const touched = r.changes.filter((c) => c.table === "leads" || c.table === "event_plans").map((c) => c.id);
      for (const c of r.changes) if (c.table === "guests" && c.values?.lead_id) touched.push(String(c.values.lead_id));
      if (parsed && action === "guests_save") touched.push(String(parsed.lead_id ?? ""));
      const okBody = !/"error"/.test(r.body.slice(0, 20));
      // כניסה שנכשלה (קוד שגוי / עובד לא קיים / בהשהיה): נספרת לרשת
      if ((action === "login" || action === "owner_setup") && !okBody && /קוד שגוי|לא נמצא|יותר מדי ניסיונות|קוד ההקמה/.test(r.body) && !opts.internal && ip) await db.rpc("rever_hit", { p_key: pinFailKey(ip), p_limit: 1e9 }).then((x: { error: unknown }) => x.error && log(x.error), log);
      // אילו שדות השתנו בכרטיס (שמות בלבד, בלי ערכים)
      const fields = [...new Set(r.changes.filter((c) => (c.table === "leads" || c.table === "event_plans") && c.values).flatMap((c) => Object.keys(c.values!)).filter((k) => !["row_rev", "updated_by", "updated_at"].includes(k)))];
      if (touched.length && okBody) ping(store.config, touched.filter(Boolean), { by: null, fields });
      if (action === "logout" && okBody) await pruneDenied().catch(log);
      // שמירה של עובד: נקישה לערוץ המשרד (שמות הטבלאות בלבד), כדי שרשימות פתוחות אצל אחרים יתרעננו
      if (okBody && STAFF_WRITES.includes(action)) pingOffice(store.config, r.changes.map((c) => c.table));
      // טעינה של עובד: מוסיפים את פרטי ערוץ המשרד (לעובד מחובר בלבד)
      // ומסמנים שמוזמנים והיסטוריה חלקיים (באים לכל כרטיס ב-load_card), כדי שהמסך לא ימחק את מה שכבר טען
      if (okBody && action === "load") {
        const body = JSON.parse(r.body);
        if (body.db) {
          const rtInfo = opts.realtime && store.config.SECRET ? { rt: { url: opts.realtime.url, key: opts.realtime.anonKey, topic: officeTopic(store.config) } } : {};
          const since = sinceOf(parsed);
          // מצטבר: כל הטבלאות (חוץ מהצוות) ממוזגות, ומה שנמחק יוצא. "since" הבא = תחילת הבקשה הזו
          const sync = since
            ? { partial: TABLE_ORDER.filter((t) => t !== "members" && t !== "tombstones"), deleted: withGone(await deletedSince(since), body.gone), delta: true }
            : { partial: ["guests", "activities"] };
          return json(JSON.stringify({ ...body, ...sync, since: startedAt, ...rtInfo }));
        }
      }
      const gone = goneFiles(store, r.changes);
      if (gone.length) {
        const { error } = await db.storage.from(BUCKET).remove(gone);
        if (error) log(error);
      }
      for (const k of r.configChanged) {
        if (k === "SECRET" && opts.tokenSecret) continue; // המפתח מ-Edge secrets לא נשמר במסד
        const { error } = await db.from("app_config").upsert({ key: k, value: r.config[k] }, { onConflict: "key" });
        if (error) throw new Error(`app_config: ${error.message}`);
      }
      // מפתחות שנמחקו (קוד ההקמה החד-פעמי אחרי שימוש). מפתח החתימה לא נמחק מכאן אף פעם
      for (const k of r.configDeleted ?? []) {
        if (k === "SECRET") continue;
        const { error } = await db.from("app_config").delete().eq("key", k);
        if (error) throw new Error(`app_config: ${error.message}`);
      }
      return json(r.body);
    } catch (e) {
      log(e);
      if (e instanceof DbUserError) return json(JSON.stringify({ error: e.message }), 400); // שגיאה שאפשר לתקן (שדה חובה / ערך לא תקין)
      return json(JSON.stringify({ error: "תקלה זמנית. נסו שוב בעוד רגע", code: "net" }), 500); // הגוף זהה: המסך מציג את ההודעה
    }
  };
}
