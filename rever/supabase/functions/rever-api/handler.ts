// הטיפול בבקשה: טעינה מ-Postgres → Code.gs → שמירה. בלי Deno/Node: מקבל לקוח supabase מוזרק,
// כך שאותו קוד רץ ב-Edge Function (index.ts) ובבדיקות.
import { createRuntime, type Row, type Store } from "./runtime.ts";
import { CasConflict, conflictBody, DbUserError, persist, PG_MESSAGES } from "./persist.ts";
import { deps } from "./deps.ts";
import { applyOp, parseJson, same, type Op, type OpResult, type Row as PRow } from "./patchOps.ts";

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
const STAFF_WRITES = ["upsert", "remove", "guests_save", "tasks_save", "lead_dup_dismiss", "lead_merge"];

/** שם קובץ בטוח לנתיב: אותיות לטיניות, ספרות ו-._- (השם המקורי נשמר בשורה, לא בנתיב) */
const safeName = (n: string) => (n.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(-80) || "file");
export const ALLOWED_ORIGINS = [/^https:\/\/almog369cohen\.github\.io$/, /^https:\/\/rever-app\.pages\.dev$/]; // האתר: GitHub Pages + Cloudflare Pages
/** localhost רק בפיתוח (REVER_DEV_ORIGINS=1 בסביבה). בייצור: רק האתר */
export const DEV_ORIGINS = [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

/** מגבלת קצב לכניסות (ב-Apps Script זה CacheService; כאן מונה ב-Postgres, rever_hit). לכל IP ובסך הכל, לדקה */
export const RATE: Record<string, { ip: number; all?: number }> = {
  // כניסות: רק לפי IP. מונה כללי לכל הכתובות היה מאפשר לתוקף אחד לחסום את כל המשרד
  login: { ip: 30 },
  portal_login: { ip: 30 },
  setup_first: { ip: 10, all: 100 },
  set_pin: { ip: 30, all: 300 },
  admin_mode_unlock: { ip: 30, all: 300 },
  /** כל בקשה (כולל בלי טוקן תקין): מעל שימוש רגיל של משרד שלם מאותה כתובת */
  any: { ip: 600, all: 20000 },
};
export const RATE_ERROR = "יותר מדי בקשות כרגע. נסו שוב בעוד דקה";
/** טעויות קוד מאותה רשת ב-10 דקות, ואז רק ממכשיר מוכר */
export const IP_PIN_FAILS = 20;
/** פעולות בלי הזדהות: מגבלת הקצב שלהן נחסמת כשהמונה לא זמין */
const UNAUTH_ACTIONS = ["login", "portal_login", "setup_first", "staff"];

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

export function makeHandler(db: Client, source: string, log: (e: unknown) => void = console.error, opts: { devOrigins?: boolean; realtime?: RealtimeOpts; mcpUrl?: string; internal?: boolean; mcpPathKeys?: boolean } = {}) {
  const rt = createRuntime(source, deps);
  const TABLE_ORDER = rt.tables();

  /** כל הטבלאות ש-Code.gs מכיר, רק העמודות שלו, בדפים של 1000 */
  async function loadTables(only?: string[]): Promise<Record<string, Row[]>> {
    const out: Record<string, Row[]> = {};
    await Promise.all(
      TABLE_ORDER.map(async (t) => {
        if (only && !only.includes(t)) return void (out[t] = []);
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
    return rt.normalize(out);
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
    const [tables, config, lead, plan] = await Promise.all([loadTables(["members"]), loadConfig(), loadRow("leads", id), loadRow("event_plans", id)]);
    const store: Store = { tables: rt.normalize({ ...tables, leads: lead ? [lead] : [], event_plans: plan ? [plan] : [] }), config };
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
      ping(config, [id], { rev: applied.row_rev ?? null, by: me.name });
      pingOffice(config, [table]);
    }
    // מה שחוזר (ערך קודם / פריט שנמחק) בלי עלויות למי שאין לו כספים
    const costs = !!(me as { am?: boolean }).am; // עלויות: רק במצב מנהל
    const clean = (o?: PRow) => o && Object.fromEntries(Object.entries(o).filter(([k]) => costs || !["cost", "cost_paid", "rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat"].includes(k)));
    const out = [...(applied.results ?? [])];
    const merged = results.map((r) => r ?? (out.shift() as OpResult)).map((r) => ({ ...r, prev: clean(r.prev), item: clean(r.item) as OpResult["item"] }));
    return { ok: true, row_rev: applied.row_rev ?? null, results: merged, by: me.name };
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
      const owner = lead ? `events/${lead}` : `suppliers/${sup}`;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(lead || sup)) return { error: "מזהה לא תקין" };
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
   * כתובת הלקוח לצורך מגבלת קצב. הבקשות ל-Supabase עוברות דרך Cloudflare והשער, שקובעים cf-connecting-ip / x-real-ip
   * (הלקוח לא יכול לקבוע אותם). הכתובת הראשונה ב-x-forwarded-for כן ניתנת לזיוף, ולכן אם אין את הקודמים: האחרונה, שהשער הוסיף.
   */
  const clientIp = (req: Request) => {
    const h = (k: string) => req.headers.get(k)?.trim();
    const xff = (h("x-forwarded-for") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    return (h("cf-connecting-ip") || h("x-real-ip") || xff[xff.length - 1] || "?").slice(0, 64);
  };
  /**
   * false = חרגו מהמגבלה. תקלה במונה: בפעולות בלי הזדהות (כניסה / הגדרה ראשונה / רשימת הצוות) = נחסם (fail-closed);
   * בשאר = מאפשרים (ונרשם ביומן), כדי שהעבודה לא תיעצר בגלל המונה
   */
  async function allowed(action: string, ip: string, limit: { ip: number; all?: number }, failClosed = false) {
    const minute = Math.floor(Date.now() / 60000);
    try {
      const [a, b] = await Promise.all([
        db.rpc("rever_hit", { p_key: `${action}:ip:${ip}:${minute}`, p_limit: limit.ip }),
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
  const pinFailKey = (ip: string) => `pinfail:${ip}:${Math.floor(Date.now() / 600000)}`;
  async function ipBlocked(ip: string) {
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
    try {
      const body = await req.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(body);
      } catch {}
      // מגבלת קצב לפני טעינת הנתונים: לכל IP על כל בקשה, ומגבלה צמודה יותר לכניסות ולהחלפת קוד
      const ip = clientIp(req), action = String(parsed?.action ?? "");
      // קריאה פנימית מ-rever-mcp (באותו תהליך, עם מגבלת קצב משלו לכל מפתח): בלי המונה לפי IP
      const unauth = UNAUTH_ACTIONS.includes(action) || !parsed?.token;
      if (!opts.internal && !(await allowed("any", ip, RATE.any, unauth))) return json(JSON.stringify({ error: RATE_ERROR }), 429);
      if (!opts.internal && RATE[action] && action !== "any" && !(await allowed(action, ip, RATE[action], unauth))) return json(JSON.stringify({ error: RATE_ERROR }), 429);
      // כניסת עובד: האם מהרשת הזו היו יותר מדי טעויות (הדפדפן לא קובע את זה)
      let reqBody = body;
      if (parsed && action === "login") {
        parsed.ip_blocked = opts.internal ? false : await ipBlocked(ip);
        reqBody = JSON.stringify(parsed);
      }
      if (parsed && /^ai_key/.test(action)) return json(JSON.stringify(await aiKeyAction(parsed, action)));
      if (parsed && action === "patch") return json(JSON.stringify(await patchAction(parsed)));
      if (parsed && action === "load_card") return json(JSON.stringify(await loadCardAction(parsed)));
      let store: Store = { tables: {}, config: {} };
      let r: ReturnType<typeof rt.post> | null = null;
      // שמירה של עובד שהתנגשה (מישהו שמר את אותה שורה בדיוק עכשיו): טוענים שוב ומריצים מול המצב הטרי, עד 5 פעמים.
      // הבסיס מגיע מהבקשה, אז המיזוג מול המצב הטרי נכון. כניסות לא: שם ההתנגשות מכוונת (ניסיון אחד לכל מצב)
      for (let attempt = 1; ; attempt++) {
        const [tables, config] = await Promise.all([loadTables(), loadConfig()]);
        store = { tables, config };
        if (parsed && FILE_ACTIONS.includes(action)) return json(JSON.stringify(await fileAction(parsed, store)));
        r = rt.post(store, reqBody);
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
      if (action === "login" && !okBody && /קוד שגוי|לא נמצא|יותר מדי ניסיונות/.test(r.body) && !opts.internal) await db.rpc("rever_hit", { p_key: pinFailKey(ip), p_limit: 1e9 }).then((x: { error: unknown }) => x.error && log(x.error), log);
      if (touched.length && okBody) ping(store.config, touched.filter(Boolean), { by: null });
      // שמירה של עובד: נקישה לערוץ המשרד (שמות הטבלאות בלבד), כדי שרשימות פתוחות אצל אחרים יתרעננו
      if (okBody && STAFF_WRITES.includes(action)) pingOffice(store.config, r.changes.map((c) => c.table));
      // טעינה של עובד: מוסיפים את פרטי ערוץ המשרד (לעובד מחובר בלבד)
      if (okBody && action === "load" && opts.realtime && store.config.SECRET) {
        const body = JSON.parse(r.body);
        if (body.db) return json(JSON.stringify({ ...body, rt: { url: opts.realtime.url, key: opts.realtime.anonKey, topic: officeTopic(store.config) } }));
      }
      const gone = goneFiles(store, r.changes);
      if (gone.length) {
        const { error } = await db.storage.from(BUCKET).remove(gone);
        if (error) log(error);
      }
      for (const k of r.configChanged) {
        const { error } = await db.from("app_config").upsert({ key: k, value: r.config[k] }, { onConflict: "key" });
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
