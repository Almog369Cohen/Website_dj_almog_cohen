// rever-gcal: סנכרון דו-כיווני בין יומן Google של רבר ליומן המערכת.
//
// חיבור (OAuth): מנהל מחובר → gcal_connect מחזיר כתובת לגוגל עם state חתום (HMAC של SECRET, 10 דקות) →
// /auth/callback מחליף את הקוד ב-refresh token, שנשמר מוצפן (AES-GCM, מפתח שנגזר מ-SECRET) בטבלה app_secrets.
// הטוקן לא נשלח לדפדפן ולא נכתב ליומן. Client ID / Secret: מ-Edge secrets (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).
//
// סנכרון (כל 5 דקות מ-pg_cron + "סנכרן עכשיו"), בנעילה אחת:
//  אצל רבר כל סוג הוא יומן נפרד בחשבון: קטגוריה ↔ יומן (settings.calendar_cats[].gcal_calendar_id, נבחר בהגדרות).
//  רק היומנים שנבחרו מסונכרנים; יומנים אישיים, ימי הולדת וכל השאר: לא נוגעים בהם בכלל.
//  גוגל → מערכת: כל יומן מסונכרן עם syncToken משלו (410 = סנכרון מלא). אירוע = פריט ביומן (source=google)
//    בקטגוריה של היומן. בוטל בגוגל = נמחק במערכת.
//  מערכת → גוגל: פגישה נכתבת ליומן של הקטגוריה שלה (בלי יומן משלה: יומן ברירת המחדל, אם נבחר; אחרת לא לגוגל);
//    תאריכי חתונה של אירועים סגורים ליומן של קטגוריית "אירוע" (ברירת מחדל: "רבר הפקה"). החלפת קטגוריה = עובר יומן.
//    פריט שהגיע מגוגל ונערך / נמחק במערכת = מתעדכן / נמחק באותו יומן בגוגל.
//  בלי לולאות: gcal_map שומר את ה-etag האחרון (שלנו או שראינו) ואת התוכן האחרון שסונכרן. אותו etag = לא נוגעים;
//    אותו תוכן = לא כותבים. התנגשות (שני הצדדים השתנו מאז הסנכרון): המאוחר (updated) גובר, ונרשם בהיסטוריה.
//  תאריך חתונה: המערכת קובעת (שינוי בגוגל נדרס בסנכרון הבא), כי הוא מזיז את כרטיס האירוע.
//  לא נוגעים באף יומן אחר בחשבון.
import { createRuntime, type Store } from "../rever-api/runtime.ts";
import { deps } from "../rever-api/deps.ts";
import { corsHeaders, officeTopicOf, type RealtimeOpts } from "../rever-api/handler.ts";
import { makeIntake } from "./intake.ts";
import { linkByPhone, phoneIndex, LINK_CATS } from "../_shared/meetingLink.ts";
import { makeEventImport } from "./eventImport.ts";
import { makeClosedDates } from "./closedDates.ts";
import { makeClosedEvents } from "./closedEvents.ts";
import { makeGanttSync } from "./ganttSync.ts";
import { parseSupplierSheet, parseVenueSheet, planSupplierImport, type Cell } from "../_shared/supplierSheet.ts";
import { readSheetTab } from "./closedDates.ts";
import { detectMapping } from "../_shared/closedEvents.ts";
import { CLOSED_SHEET_KEY, DEFAULT_CLOSED_SHEET, parseSheetLink } from "../_shared/closedDates.ts";
import { canRules, makeRules, type Who } from "./rules.ts";
import { recheckDups } from "../_shared/dupRecheck.ts";
import { runAutoTasks } from "./autoTasks.ts";
import { cleanDescription, personEmail, safeHtmlLink } from "../_shared/gcalText.ts";
import { applyTokenSecret } from "../_shared/tokenSecret.ts";
import { DEFAULT_EXTRA_CATS, defaultCalMapping, gcalCalMap, isEventTitle, nearestCalColor, sameWedding, TASKS_CAT } from "../_shared/calCats.ts";
import { freeSlots, hasWriteScope, israelTime, LIVE_CONFIRM, meetingBody, overCap, parseLog, patchBody, previewLine, weddingPreview, WRITE_CONFIRM, WRITE_LOG_KEEP, WRITE_SCOPE, writeDry, writeGate, writeModeOf, writeState, type Busy, type WriteLogEntry } from "./write.ts";

type Row = Record<string, unknown>;
// deno-lint-ignore no-explicit-any
type Client = any; // supabase-js (Deno) / מתאם pglite (בדיקות)

/**
 * הרשאות: קריאה בלבד. המערכת לא כותבת לגוגל (לא יומן ולא גיליון), אז גם לא מבקשת הרשאה לכתוב.
 * calendar.events.readonly: events.list / events.get. calendarlist.readonly: רשימת היומנים.
 * spreadsheets.readonly: קליטת לידים (intake.ts) וייבוא תיקי אירוע (eventImport.ts), Sheets v4 בלבד (values / metadata), GET בלבד.
 */
export const SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/spreadsheets.readonly";
/** הרשאה שמאפשרת לכתוב (חיבור ישן): ההגדרות מציעות לחבר מחדש כדי לצמצם */
export const wideScope = (granted: string | undefined | null) => !granted || granted.split(/\s+/).some((x) => x && !SCOPE.split(" ").includes(x) && !/^(openid|email|profile)$|userinfo\./.test(x));
export const READ_ONLY_LOCKED = "המערכת מחוברת לקריאה בלבד";
/** יכולת פנימית: רק נתיב הכתיבה (write.ts, מאחורי gcal_write_mode) מעביר אותה ל-gcall. בלעדיה כל מה שאינו GET נחסם */
const WRITE_CAP: unique symbol = Symbol("gcal-write");
const WRITE_OFF = "הכתיבה ליומן Google כבויה";
const TZ = "Asia/Jerusalem";
const FULL_DAYS_BACK = 90; // סנכרון מלא: מ-90 יום אחורה
/** ...ועד 12 חודשים קדימה. אירוע חוזר בלי סוף: רק המופעים בטווח */
export const FULL_DAYS_AHEAD = 365;
/** PostgREST מחזיר עד 1,000 שורות לבקשה: קוראים בעמודים */
const PAGE = 1000;
/** יותר מחיקות מזה בכיוון אחד בריצה אחת = עוצרים את כולן ומחכים לאישור מנהל (תקלה / יומן שהתרוקן, לא מחיקה אמיתית) */
export const MAX_DELETES = 25;
/** יותר יצירות בגוגל מזה בריצה אחת = חשד לכפילות: עוצרים ומחכים לאישור מנהל (הסנכרון האמיתי הראשון: מאשרים פעם אחת) */
export const MAX_CREATES = 50;
/** ריצה מלאה (כל הטבלאות, בעמודים) לפחות פעם ביום; בין לבין: רק מה שהשתנה מאז הריצה הקודמת */
const FULL_EVERY_MS = 24 * 3600_000;
/**
 * גרסת "התוכן מגוגל" (תיאור, יוצר, מארגן, קישור, אירוע חוזר: מיגרציה 029). כשהשמור שונה: הריצה הבאה קוראת כל יומן מחדש
 * (בלי syncToken) ומעדכנת גם אירועים שלא השתנו בגוגל. עדכונים בלבד: אין מכסה על עדכונים, ומחיקות נשארות תחת אותן הגנות.
 */
export const DETAILS_V = "1";
const LOCK_SECONDS = 120;

export interface GcalOpts {
  clientId?: string;
  clientSecret?: string;
  cronSecret?: string;
  /**
   * REVER_INTAKE_SECRET: "דחיפה" מ-Make (POST …/rever-gcal/intake-now, כותרת x-intake-secret) = קליטת לידים מהגיליון עכשיו,
   * בלי לחכות ל-5 הדקות. לא מקבלים שום נתון של ליד מבחוץ: רק "תקרא עכשיו" (אותה קליטה, אותן הגנות). ריק = כבוי
   */
  intakeSecret?: string;
  /** המתנה בין ניסיונות כשהסנכרון תפוס (בבדיקות: 0) */
  intakeRetryMs?: number;
  /** האתר (חזרה אחרי החיבור): …/settings */
  siteUrl: string;
  /** הכתובת של הפונקציה עצמה (ל-redirect_uri): https://<ref>.supabase.co/functions/v1/rever-gcal */
  selfUrl: string;
  google?: { auth: string; token: string; api: string; revoke: string; sheets?: string };
  fetch?: typeof fetch;
  realtime?: RealtimeOpts;
  log?: (e: unknown) => void;
  now?: () => Date;
  devOrigins?: boolean;
  /** המתנה בין ניסיונות מול Sheets API (בדיקות: מיידי) */
  sleep?: (ms: number) => Promise<void>;
  /** מזהה חבילת ייבוא (בדיקות) */
  batchId?: () => string;
  /** מפתח הצפנה לטוקן של גוגל (secret GCAL_TOKEN_KEY). בלי: נגזר מ-SECRET (כמו קודם) */
  tokenKey?: string;
  /** המפתח הקודם, בזמן החלפה (GCAL_TOKEN_KEY_OLD): פותחים איתו ומצפינים מחדש במפתח החדש */
  tokenKeyOld?: string;
  /** REVER_TOKEN_SECRET: מפתח החתימה מ-Edge secrets. ריק = app_config.SECRET כמו קודם */
  tokenSecret?: string;
  /** ALLOWED_GOOGLE_EMAILS: רק החשבונות האלה (מופרדים בפסיק) יכולים להתחבר. ריק = כל חשבון */
  allowedEmails?: string;
  /**
   * בדיקות בלבד: מנוע הסנכרון הדו-כיווני (שמור לאפשרות עתידית). אף פעם לא מוגדר בייצור (index.ts):
   * בלי זה כל קריאה לגוגל שאינה GET נחסמת, גם אם app_config.gcal_read_only = "0"
   */
  unsafeTwoWayForTests?: boolean;
}
export const GOOGLE = { auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", api: "https://www.googleapis.com/calendar/v3", revoke: "https://oauth2.googleapis.com/revoke", sheets: "https://sheets.googleapis.com/v4" };

class GcalAuthError extends Error {}
/** קריאה בלבד: ניסיון לכתוב לגוגל (insert / patch / update / delete / move) */
export class ReadOnlyError extends Error {}
/**
 * gcal_read_only ב-app_config: דלוק כברירת מחדל וגם כשחסר. אי אפשר לכבות מההגדרות (gcal_read_only_save מסרב),
 * ובייצור גם "0" שנשאר במסד לא מכבה (writesAllowed). רק מנוע הבדיקות של הסנכרון הדו-כיווני קורא "0"
 */
export const readOnly = (cfg: Record<string, string | undefined>) => cfg.gcal_read_only !== "0";
class GoogleError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/* ───────── זמנים ───────── */
/** "2026-12-07 10:00:00+00" (Postgres) / ISO → ISO UTC */
export function iso(v: unknown): string {
  if (!v) return "";
  let s = String(v).trim().replace(" ", "T");
  s = s.replace(/([+-]\d{2})$/, "$1:00");
  const d = new Date(s);
  return isNaN(+d) ? "" : d.toISOString();
}
const offsetMin = (at: Date) => {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "shortOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT+2";
  const m = name.match(/GMT([+-]\d+)(?::(\d+))?/);
  return m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] ?? 0) : 120;
};
/** חצות בישראל של תאריך → ISO UTC */
export function israelMidnight(day: string): string {
  const guess = new Date(day + "T00:00:00Z");
  return new Date(+guess - offsetMin(guess) * 60000).toISOString();
}
/** התאריך בישראל של רגע */
export const israelDay = (v: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(v));
const nextDay = (day: string) => new Date(Date.parse(day + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);

/* ───────── הצפנה / חתימה ───────── */
const te = new TextEncoder();
const b64u = (b: Uint8Array) => deps.b64([...b], true).replace(/=+$/, "");
const unb64u = (s: string) => new Uint8Array(deps.unb64(s, true));
const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, "0")).join("");
async function aesKey(secret: string) {
  const raw = new Uint8Array(deps.sha256("rever-gcal-token:" + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function seal(plain: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), te.encode(plain)));
  return `v1.${b64u(iv)}.${b64u(ct)}`;
}
/** v2: מפתח נפרד (GCAL_TOKEN_KEY), עם מזהה מפתח כדי לדעת באיזה מפתח הוצפן */
const kidOf = (key: string) => hex(deps.sha256("rever-gcal-kid:" + key)).slice(0, 8);
export async function sealKey(plain: string, key: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey("key:" + key), te.encode(plain)));
  return `v2.${kidOf(key)}.${b64u(iv)}.${b64u(ct)}`;
}
/** פותח v1 (SECRET) או v2 (אחד המפתחות). stale = לא מוצפן במפתח הנוכחי: להצפין מחדש */
export async function unsealAny(box: string, secret: string, keys: { current?: string; old?: string }) {
  const parts = box.split(".");
  if (parts[0] === "v1") return { plain: await unseal(box, secret), stale: !!keys.current };
  if (parts[0] !== "v2" || parts.length !== 4) throw new GcalAuthError("bad token box");
  const key = [keys.current, keys.old].find((k) => k && kidOf(k) === parts[1]);
  if (!key) throw new GcalAuthError("החיבור ליומן Google הוצפן במפתח שכבר לא קיים. צריך לחבר מחדש בהגדרות");
  const plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(parts[2]) }, await aesKey("key:" + key), unb64u(parts[3])));
  return { plain, stale: key !== keys.current };
}
export async function unseal(box: string, secret: string) {
  const [v, iv, ct] = box.split(".");
  if (v !== "v1" || !iv || !ct) throw new GcalAuthError("bad token box");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv) }, await aesKey(secret), unb64u(ct)));
}
const sign = (data: string, secret: string) => hex(deps.hmacSha256(data, secret));
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const sha = (s: string) => hex(deps.sha256(s)).slice(0, 32);

export function makeGcal(db: Client, source: string, opts: GcalOpts) {
  const G = opts.google ?? GOOGLE;
  const f = opts.fetch ?? fetch;
  const log = opts.log ?? console.error;
  const now = opts.now ?? (() => new Date());
  const rt = createRuntime(source, deps);
  const redirectUri = opts.selfUrl.replace(/\/$/, "") + "/auth/callback";
  /** קריאה בלבד בפועל: תמיד, חוץ ממנוע הבדיקות הדו-כיווני */
  const roOf = (cfg: Record<string, string | undefined>) => !opts.unsafeTwoWayForTests || readOnly(cfg);
  /** מפתח החתימה הישן מהמסד (כש-REVER_TOKEN_SECRET מוגדר): רק לפתיחת טוקן הגוגל שהוצפן בו (v1) ולהצפנה מחדש */
  let legacySecret: string | undefined;
  const allowed = (opts.allowedEmails ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  let access: { token: string; exp: number } | null = null; // בזיכרון בלבד

  /* ───────── מסד ───────── */
  async function config(): Promise<Record<string, string>> {
    const { data, error } = await db.from("app_config").select("key,value");
    if (error) throw new Error(`app_config: ${error.message}`);
    const r = applyTokenSecret(Object.fromEntries(((data ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value])), opts.tokenSecret);
    legacySecret = r.legacy;
    return r.cfg;
  }
  async function setConfig(values: Record<string, string | null>) {
    for (const [key, value] of Object.entries(values)) {
      const q = value === null ? db.from("app_config").delete().eq("key", key) : db.from("app_config").upsert({ key, value }, { onConflict: "key" });
      const { error } = await q;
      if (error) throw new Error(`app_config: ${error.message}`);
    }
  }
  async function secretGet(key: string): Promise<string | null> {
    const { data, error } = await db.from("app_secrets").select("value").eq("key", key).maybeSingle();
    if (error) throw new Error(`app_secrets: ${error.message}`);
    return (data as Row | null)?.value ? String((data as Row).value) : null;
  }
  async function secretSet(key: string, value: string | null) {
    const { error } = value === null ? await db.from("app_secrets").delete().eq("key", key) : await db.from("app_secrets").upsert({ key, value, updated: now().toISOString() }, { onConflict: "key" });
    if (error) throw new Error(`app_secrets: ${error.message}`);
  }
  /** כל השורות, בעמודים של 1,000 (PostgREST חותך שם). key חייב להיות בעמודות */
  async function all(table: string, cols: string, key = table === "gcal_map" ? "key" : "id", filter?: (q: any) => any): Promise<Row[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const out: Row[] = [];
    for (let last: string | null = null; ; ) {
      let q = db.from(table).select(cols).order(key, { ascending: true }).limit(PAGE);
      if (filter) q = filter(q);
      if (last !== null) q = q.gt(key, last);
      const { data, error } = await q;
      if (error) throw new Error(`${table}: ${error.message}`);
      const rows = (data ?? []) as Row[];
      out.push(...rows);
      if (rows.length < PAGE) break;
      last = String(rows[rows.length - 1][key]);
    }
    return out;
  }
  /** שורות לפי רשימת ערכים, בקבוצות של 100 (רשימה ארוכה בכתובת אחת נכשלת ב-REST) */
  async function allIn(table: string, cols: string, col: string, values: string[]): Promise<Row[]> {
    const vals = [...new Set(values.filter(Boolean))];
    const out: Row[] = [];
    for (let i = 0; i < vals.length; i += 100) out.push(...(await all(table, cols, undefined, (q) => q.in(col, vals.slice(i, i + 100)))));
    return out;
  }
  /** הטוקן של גוגל: מפתח נפרד אם הוגדר (אחרת מ-SECRET). מוצפן במפתח ישן = מוצפן מחדש עכשיו */
  const tokenKeys = { current: opts.tokenKey || undefined, old: opts.tokenKeyOld || undefined };
  const sealToken = (plain: string, cfg: Record<string, string>) => (tokenKeys.current ? sealKey(plain, tokenKeys.current) : seal(plain, cfg.SECRET));
  async function openToken(box: string, cfg: Record<string, string>) {
    let r: { plain: string; stale: boolean };
    try {
      r = await unsealAny(box, cfg.SECRET, tokenKeys);
    } catch (e) {
      // REVER_TOKEN_SECRET הוגדר: טוקן ישן (v1) הוצפן ב-SECRET של המסד. פותחים איתו ומצפינים מחדש
      if (!legacySecret || !box.startsWith("v1.")) throw e;
      r = { plain: await unseal(box, legacySecret), stale: true };
    }
    if (r.stale) await secretSet("gcal_refresh", await sealToken(r.plain, cfg));
    return r.plain;
  }

  /** עובד מחובר (אסימון של Code.gs). מנהל בלבד, ולא חיבור ה-AI */
  /** am: אסימון מצב מנהל (כמו ב-rever-api): רק פעולות שמכבדות אותו (ייבוא אירועים סגורים: שדות כסף) */
  async function admin(token: unknown, am?: unknown) {
    const [members, cfg] = await Promise.all([all("members", rt.columns("members").join(",")), config()]);
    const store: Store = { tables: rt.normalize({ members }), config: cfg };
    let me: Row;
    try {
      me = (typeof am === "string" && am ? rt.invoke(store, "authAm_", [token, am]) : rt.invoke(store, "auth_", [token])).result as Row;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: { error: x.message, code: x.code ?? "auth" } };
    }
    if (me.role !== "admin" || me.ai) return { error: { error: "רק מנהלים" } };
    return { me, cfg };
  }
  /** כל עובד מחובר (לא חיבור ה-AI): לכתיבה ליומן מכרטיס ליד / מהיומן, כשהיא דלוקה */
  async function staff(token: unknown) {
    const [members, cfg] = await Promise.all([all("members", rt.columns("members").join(",")), config()]);
    const store: Store = { tables: rt.normalize({ members }), config: cfg };
    let me: Row;
    try {
      me = rt.invoke(store, "auth_", [token]).result as Row;
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { error: { error: x.message, code: x.code ?? "auth" } };
    }
    if (me.ai) return { error: { error: "אין הרשאה" } };
    return { me, cfg };
  }

  /* ───────── Google ───────── */
  async function refreshAccess(cfg: Record<string, string>) {
    const box = await secretGet("gcal_refresh");
    if (!box) throw new GcalAuthError("לא מחובר ליומן Google");
    const refresh = await openToken(box, cfg);
    const r = await f(G.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: opts.clientId ?? "", client_secret: opts.clientSecret ?? "", refresh_token: refresh, grant_type: "refresh_token" }) });
    const j = (await r.json().catch(() => ({}))) as Row;
    if (!r.ok || !j.access_token) {
      if (j.error === "invalid_grant") throw new GcalAuthError("החיבור ליומן Google פג או בוטל. צריך לחבר מחדש בהגדרות");
      throw new GoogleError(r.status, `token: ${String(j.error ?? r.status)}`);
    }
    access = { token: String(j.access_token), exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60000 };
  }
  const g = (cfg: Record<string, string>, method: string, path: string, body?: unknown) => gcall(cfg, G.api, method, path, body);
  async function gcall(cfg: Record<string, string>, base: string, method: string, path: string, body?: unknown, cap?: typeof WRITE_CAP): Promise<{ status: number; json: Row }> {
    // קריאה בלבד: שכבה אחת לכל הקריאות ל-API של גוגל (יומן וגיליונות). כל מה שאינו GET נחסם, מכל מסלול.
    // חריג אחד: נתיב הכתיבה (cap) — ורק מה ש-writeGate מתיר (יצירה / עריכה של אירוע, שאילתת פנוי/תפוס). DELETE אף פעם
    if (method !== "GET" && roOf(cfg)) {
      const why = cap === WRITE_CAP ? writeGate(cfg, method, path, base === G.api ? "calendar" : "sheets") : "read-only";
      if (why) throw new ReadOnlyError(`gcal: read-only (${method}: ${why})`);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!access || access.exp < Date.now()) await refreshAccess(cfg);
      const r = await f(base + path, { method, headers: { Authorization: `Bearer ${access!.token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (r.status === 401 && attempt === 0) {
        access = null; // פג: מרעננים ומנסים שוב פעם אחת
        continue;
      }
      const json = (r.status === 204 ? {} : await r.json().catch(() => ({}))) as Row;
      return { status: r.status, json };
    }
    throw new GoogleError(401, "unauthorized");
  }
  const ok = (r: { status: number; json: Row }, what: string) => {
    if (r.status >= 300) throw new GoogleError(r.status, `${what}: ${r.status} ${String((r.json.error as Row)?.message ?? "")}`);
    return r.json;
  };
  const enc = encodeURIComponent;
  /** קליטת לידים מהגיליון (intake.ts): אותו טוקן, אותו מנעול */
  const intake = makeIntake({
    db,
    config: () => config(),
    setConfig: (v) => setConfig(v),
    all: (t, c, k, fl) => all(t, c, k, fl),
    sheetsGet: (cfg, path) => gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", path),
    sha: (x) => sha(x).slice(0, 24),
    now,
    log,
    ping: (cfg, tables) => {
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables }).catch(log);
    },
  });

  /** 🤖 חוקים אוטומטיים (rules.ts): רק במערכת, בלי גוגל. רצים מה-cron גם בלי חיבור ליומן */
  const rules = makeRules({
    db,
    all: (t, c, k, fl) => all(t, c, k, fl),
    config: () => config(),
    setConfig: (v) => setConfig(v),
    now,
    uid: () => crypto.randomUUID().replace(/-/g, "").slice(0, 16),
    log,
    ping: (cfg, tables) => {
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables }).catch(log);
    },
  });

  /** ייבוא תיקי האירוע (eventImport.ts): אותו טוקן (Sheets קריאה בלבד), אותו מנעול. מצב ניסיון כברירת מחדל */
  const events = makeEventImport({
    db,
    config: () => config(),
    setConfig: (v) => setConfig(v),
    all: (t, c, k, fl) => all(t, c, k, fl),
    sheetsGet: (cfg, path) => gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", path),
    tabsOf: (cfg) => intake.tabsOf(cfg),
    now,
    log,
    sleep: opts.sleep,
    batchId: opts.batchId,
    ping: (cfg, tables) => {
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables }).catch(log);
    },
  });

  /** "📅 תאריכים מאירועים סגורים" (closedDates.ts): אותו טוקן (Sheets קריאה בלבד), אותו מנעול. כותב רק event_date שאושר */
  const closed = makeClosedDates({
    db,
    config: () => config(),
    setConfig: (v) => setConfig(v),
    all: (t, c, k, fl) => all(t, c, k, fl),
    sheetsGet: (cfg, path) => gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", path),
    now,
    log,
    uuid: () => deps.uuid(),
    ping: (cfg, tables) => {
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables }).catch(log);
    },
  });

  /** "📥 ייבוא אירועים סגורים" (closedEvents.ts): אותו טוקן (Sheets קריאה בלבד), אותו מנעול. מנהל בלבד; כסף רק במצב מנהל */
  /** גאנט האירוע מתיק האירוע (ganttSync.ts): קריאה בלבד, אותו טוקן Sheets. cron + "רענן" באירוע */
  const gantt = makeGanttSync({
    db,
    sheetsGet: (cfg, path) => gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", path),
    now,
    log,
    ping: (cfg, tables) => {
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables }).catch(log);
    },
  });

  const closedEv = makeClosedEvents({
    db,
    config: () => config(),
    setConfig: (v) => setConfig(v),
    all: (t, c, k, fl) => all(t, c, k, fl),
    sheetsGet: (cfg, path) => gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", path),
    now,
    uuid: () => deps.uuid(),
    sha: (x) => sha(x),
    ping: (cfg, tables) => {
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables }).catch(log);
    },
  });

  /**
   * "📥 אירועים סגורים" מהשרת עצמו (בלי שמנהל ילחץ), לפי app_config.closed_events_auto:
   *   "check": בדיקה בלבד. נשמרות רק ספירות ושמות עמודות (closed_events_preview), בלי פרטי לקוחות. אחר כך "checked".
   *   "apply": אחרי אישור של אלמוג: אותו אישור כמו במסך, לכל השורות שהבדיקה מציעה (קיים / חדש / להפוך לאירוע),
   *            בלי תאריכים שונים (נשארים הצעה) ובלי "לבדיקה". אחר כך "done". ביטול כמו במסך (7 ימים).
   * ריק / אחר: כלום.
   */
  /**
   * ייבוא תיקי האירוע מהשרת (בלי שמנהל ילחץ), לפי app_config.events_import_auto:
   *   "check": ניסיון (ספירות בלבד), ממשיך בחבילות עד הסוף ואז "checked". "apply": ייבוא אמיתי (אחרי אישור אלמוג) ואז "done".
   */
  async function eventsAuto() {
    const cfg = await config();
    const mode = cfg.events_import_auto;
    if (mode === "sync") {
      // פעם ביום: תיקי אירוע חדשים (קישור שנוסף לאירוע סגור). קובץ שכבר יובא לא נקרא שוב, ומה שנערך במערכת לא נדרס
      if (cfg.events_import_state || (cfg.events_sync_at && now().getTime() - Date.parse(cfg.events_sync_at) < 24 * SYNC_EVERY_MS)) return;
      const r = (await events.step("auto", { dry: false, confirm: true, restart: true, onlyWon: true })) as Row;
      if (!("busy" in r) && !("error" in r)) await setConfig({ events_sync_at: now().toISOString() });
      return;
    }
    if (mode === "check" || mode === "apply") {
      const r = (await events.step("auto", { dry: mode === "check", confirm: mode === "apply", restart: true })) as Row;
      if (!("busy" in r) && !("error" in r)) await setConfig({ events_import_auto: r.done ? (mode === "check" ? "checked" : "done") : mode === "check" ? "checking" : "applying" });
    } else if ((mode === "checking" || mode === "applying") && !cfg.events_import_state) await setConfig({ events_import_auto: mode === "checking" ? "checked" : "done" });
  }

  const SYNC_EVERY_MS = 60 * 60 * 1000;
  const seenSet = (v: string | undefined) => {
    try {
      return new Set<string>((JSON.parse(v || "[]") as unknown[]).map(String));
    } catch {
      return new Set<string>();
    }
  };

  const CE_SYSTEM = { id: "system", name: "📥 ייבוא אירועים סגורים", am: true };
  async function closedAuto() {
    const cfg = await config();
    const mode = cfg.closed_events_auto;
    if (mode === "inspect") return await inspectClosed(cfg);
    if (mode !== "check" && mode !== "apply" && mode !== "sync") return "idle";
    // "sync" (אלמוג 14.12): פעם בשעה, רק שורות שלא ראינו בגיליון. אירוע שנמחק / שונה במערכת לא חוזר ולא נדרס
    if (mode === "sync" && cfg.closed_events_sync_at && now().getTime() - Date.parse(cfg.closed_events_sync_at) < SYNC_EVERY_MS) return "idle";
    const chk = (await closedEv.check(cfg, CE_SYSTEM, "")) as Row;
    if (chk.error) {
      await setConfig({ closed_events_preview: JSON.stringify({ at: now().toISOString(), error: chk.error }) });
      return "error";
    }
    const rows = (chk.rows as Row[]) ?? [];
    const reasons: Record<string, number> = {};
    for (const r of rows) if (r.status === "review") reasons[String(r.reason ?? "?")] = (reasons[String(r.reason ?? "?")] ?? 0) + 1;
    const preview: Row = {
      at: now().toISOString(),
      counts: chk.counts,
      review_reasons: reasons,
      date_suggestions: rows.filter((r) => r.date).length,
      columns: ((chk.columns as Row[]) ?? []).map((c) => ({ header: c.header, field: c.field ?? null })),
      money_columns: chk.money_columns,
    };
    if (mode === "check") {
      // 14.12: רשימה לאימות לפני ייבוא (מי מתחבר למי, מי חדש, מה לבדיקה). נמחקת אחרי הייבוא.
      const pick = (st: string) => rows.filter((r) => r.status === st);
      const review = {
        fuzzy: rows.filter((r) => r.fuzzy).map((r) => `${r.name} → ${r.lead_name}`),
        link: pick("link").filter((r) => !r.fuzzy).map((r) => `${r.name} → ${r.lead_name}`),
        convert: pick("convert").map((r) => `${r.name} → ${r.lead_name}`),
        new: pick("new").map((r) => `${r.name} · ${(r.values as Row)?.event_date ?? "בלי תאריך"}`),
        review: pick("review").map((r) => `${r.name} (${r.reason})`),
      };
      await setConfig({ closed_events_preview: JSON.stringify(preview), closed_events_review: JSON.stringify(review), closed_events_auto: "checked" });
      return "checked";
    }
    if (mode === "sync") {
      const rowKey = (r: Row) => `${String(r.key ?? "")}|${String(r.name ?? "")}`;
      const first = !cfg.closed_events_seen;
      const seen = seenSet(cfg.closed_events_seen);
      const fresh = first ? [] : rows.filter((r) => !seen.has(rowKey(r)) && (r.status === "new" || r.status === "convert" || (r.status === "link" && Object.keys((r.values as Row) ?? {}).length > 0)));
      const res = (fresh.length ? await closedEv.confirm(await config(), CE_SYSTEM, fresh.map((r) => ({ row: Number(r.row), lead_id: (r.lead_id as string) ?? undefined, sig: r.sig as string, take_date: false }))) : { ok: true }) as Row;
      if (res.ok) for (const r of rows) if (r.status !== "review") seen.add(rowKey(r));
      await setConfig({ closed_events_sync_at: now().toISOString(), closed_events_seen: JSON.stringify([...seen]), ...(fresh.length ? { closed_events_preview: JSON.stringify({ ...preview, applied: res, sync: true }) } : {}) });
      return fresh.length ? "applied" : "idle";
    }
    const items = rows.filter((r) => r.status === "link" || r.status === "new" || r.status === "convert").map((r) => ({ row: Number(r.row), lead_id: (r.lead_id as string) ?? undefined, sig: r.sig as string, take_date: false }));
    const res = (items.length ? await closedEv.confirm(await config(), CE_SYSTEM, items) : { ok: true, created: 0, linked: 0, converted: 0 }) as Row;
    await setConfig({ closed_events_preview: JSON.stringify({ ...preview, applied: res }), ...(res.ok ? { closed_events_auto: "done", closed_events_review: "" } : {}) });
    return res.ok ? "applied" : "error";
  }

  /**
   * קטלוג הספקים מגיליון "ספקים להעתקה לתוכנה" (אפיון ב20), לפי app_config.suppliers_import_auto:
   *   "check": בדיקה בלבד (suppliers_import_preview: כמה ייכנסו / כבר קיימים, ושם + סוג לכל ספק). אחר כך "checked".
   *   "apply": אחרי אישור של אלמוג: מכניס רק ספקים חדשים (שם + קטגוריה שעוד אין), טרנזקציה אחת. אחר כך "done".
   * קריאה בלבד מהשיטס, כולל הקישור שמוטמע בטקסט "לינק לוואטסאפ" (hyperlink). ספק קיים לא משתנה.
   */
  /**
   * אולמות (סעיף 56) מהלשונית "אולמות" בקובץ "פורמט קבוע - טבלת אולמות וספקים - REVER", לפי app_config.venues_import_auto:
   *   "check": בדיקה בלבד (venues_import_preview: כמה ייכנסו / כבר קיימים, שמות, עמודות לא מוכרות). אחר כך "checked".
   *   "apply": אחרי אישור: מכניס רק אולמות חדשים (שם + "venue" שעוד אין), טרנזקציה אחת. אולם קיים לא משתנה. אחר כך "done".
   * הקובץ: venues_sheet (קישור או מזהה). קריאה בלבד מהשיטס.
   */
  async function venuesAuto() {
    const cfg = await config();
    const mode = cfg.venues_import_auto;
    if (mode !== "check" && mode !== "apply") return "idle";
    const fileId = String(cfg.venues_sheet || "").match(/[A-Za-z0-9_-]{25,}/)?.[0];
    const out: Row = { at: now().toISOString() };
    try {
      if (!fileId) throw new Error("חסר קישור לקובץ האולמות (venues_sheet)");
      const fields = "sheets(properties(title),data(rowData(values(formattedValue,hyperlink,textFormatRuns(format(link(uri)))))))";
      const r = await gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", `/spreadsheets/${encodeURIComponent(fileId)}?includeGridData=true&fields=${encodeURIComponent(fields)}`);
      if (r.status >= 300) throw new Error("sheets " + r.status);
      const tabs = ((r.json as Row).sheets as Row[]) ?? [];
      const tab = tabs.find((t) => /אולמות/.test(String((t.properties as Row)?.title ?? "")));
      if (!tab) throw new Error("אין לשונית \"אולמות\" בקובץ");
      const rowData = (((tab.data as Row[]) ?? [])[0]?.rowData as Row[]) ?? [];
      const rows: Cell[][] = rowData.map((rd) =>
        ((rd.values as Row[]) ?? []).map((v) => {
          const runs = ((v.textFormatRuns as Row[]) ?? []).map((x) => ((x.format as Row)?.link as Row)?.uri).find(Boolean);
          return { text: String(v.formattedValue ?? ""), link: String(v.hyperlink ?? runs ?? "") || undefined };
        }),
      );
      const parsed = parseVenueSheet(rows);
      const existing = await all("suppliers", "id,name,category,phone,merged_into");
      const plan = planSupplierImport(parsed.items.map((x) => ({ ...x, category: "venue", service: "אולם" })), existing);
      Object.assign(out, { tab: (tab.properties as Row)?.title, rows: parsed.items.length, add: plan.add.length, skipped: plan.skipped.length, unknown_cols: parsed.unknown.slice(0, 20), list: plan.add.map((x) => x.name).slice(0, 120), existing: plan.skipped.map((x) => x.name).slice(0, 60) });
      if (mode === "apply" && plan.add.length) {
        const at = now().toISOString();
        const changes = plan.add.map((x0) => {
          const x = x0 as typeof x0 & Row;
          const id = "sp_" + sha(x.name + "|venue|" + (x.phone ?? "")).slice(0, 12);
          const info: Row = {};
          for (const k of ["sound_light", "bar", "extras", "free_dates", "sales_link"]) if (x[k]) info[k] = x[k];
          const values: Row = { id, category: "venue", name: x.name, active: true, created_at: at, row_rev: 1, ...(Object.keys(info).length ? { venue_info: JSON.stringify(info) } : {}) };
          for (const k of ["region", "location", "capacity", "contact_name", "phone", "instagram", "social_url", "price_per_head", "commission", "click_producer", "notes", "location_type"]) if (x[k] !== undefined && x[k] !== "") values[k] = x[k];
          return { table: "suppliers", op: "insert", id, values };
        });
        const res = await db.rpc("rever_apply", { p_changes: changes, p_order: ["suppliers"] });
        if (res.error) throw new Error("rever_apply: " + res.error.message);
        out.applied = changes.length;
        if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables: ["suppliers"] }).catch(log);
      }
      await setConfig({ venues_import_preview: JSON.stringify(out), venues_import_auto: mode === "apply" ? "done" : "checked" });
      return mode === "apply" ? "applied" : "checked";
    } catch (e) {
      log(e);
      await setConfig({ venues_import_preview: JSON.stringify({ ...out, error: String((e as Error).message ?? e).slice(0, 200) }) });
      return "error";
    }
  }

  async function suppliersAuto() {
    const cfg = await config();
    const mode = cfg.suppliers_import_auto;
    if (mode !== "check" && mode !== "apply" && mode !== "sync") return "idle";
    // "sync" (אלמוג 14.12: כל מה שבשיטס קורה במערכת): פעם בשעה, רק שורות חדשות בגיליון. ספק שנמחק / שונה במערכת לא חוזר
    if (mode === "sync" && cfg.suppliers_sync_at && now().getTime() - Date.parse(cfg.suppliers_sync_at) < SYNC_EVERY_MS) return "idle";
    const fileId = String(cfg.suppliers_sheet || "1dhhI4ImuHiRrN6vHDJcX-wqY0_1nZ34iNgLeN4HRTkU").match(/[A-Za-z0-9_-]{25,}/)?.[0];
    const out: Row = { at: now().toISOString() };
    try {
      if (!fileId) throw new Error("bad link");
      const fields = "sheets(properties(title),data(rowData(values(formattedValue,hyperlink,textFormatRuns(format(link(uri)))))))";
      const r = await gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", `/spreadsheets/${encodeURIComponent(fileId)}?includeGridData=true&fields=${encodeURIComponent(fields)}`);
      if (r.status >= 300) throw new Error("sheets " + r.status);
      const tabs = ((r.json as Row).sheets as Row[]) ?? [];
      const tab = tabs.find((t) => /ספקים/.test(String((t.properties as Row)?.title ?? ""))) ?? tabs[0];
      const rowData = (((tab?.data as Row[]) ?? [])[0]?.rowData as Row[]) ?? [];
      const rows: Cell[][] = rowData.map((rd) =>
        (((rd.values as Row[]) ?? []).map((v) => {
          const runs = ((v.textFormatRuns as Row[]) ?? []).map((x) => ((x.format as Row)?.link as Row)?.uri).find(Boolean);
          return { text: String(v.formattedValue ?? ""), link: String(v.hyperlink ?? runs ?? "") || undefined };
        })),
      );
      const parsed = parseSupplierSheet(rows);
      const existing = await all("suppliers", "id,name,category,phone,merged_into");
      const keyOf = (x: { name: string; category: string; phone?: string }) => `${x.name.trim().toLowerCase()}|${x.category}|${String(x.phone ?? "").replace(/\D/g, "")}`;
      const seenBefore = mode === "sync" ? seenSet(cfg.suppliers_seen) : null;
      const fresh = seenBefore ? parsed.items.filter((x) => !seenBefore.has(keyOf(x))) : parsed.items;
      const plan = planSupplierImport(seenBefore && !cfg.suppliers_seen ? [] : fresh, existing);
      Object.assign(out, { tab: (tab?.properties as Row)?.title, rows: parsed.items.length, add: plan.add.length, skipped: plan.skipped.length, with_phone: plan.add.filter((x) => x.phone).length, list: plan.add.map((x) => `${x.name} · ${x.service || x.category}`).slice(0, 120), existing: plan.skipped.map((x) => x.name).slice(0, 60) });
      if ((mode === "apply" || mode === "sync") && plan.add.length) {
        const at = now().toISOString();
        const changes = plan.add.map((x) => {
          const id = "sp_" + sha(x.name + "|" + x.category + "|" + (x.phone ?? "")).slice(0, 12);
          const values: Row = { id, category: x.category, name: x.name, active: true, created_at: at, row_rev: 1, notes: x.service ? `סוג שירות: ${x.service}` : null };
          for (const k of ["includes", "instagram", "social_url", "phone", "contact_name"] as const) if (x[k]) values[k] = x[k];
          return { table: "suppliers", op: "insert", id, values };
        });
        const res = await db.rpc("rever_apply", { p_changes: changes, p_order: ["suppliers"] });
        if (res.error) throw new Error("rever_apply: " + res.error.message);
        out.applied = changes.length;
        if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables: ["suppliers"] }).catch(log);
      }
      if (mode === "sync") {
        const seen = seenBefore ?? new Set<string>();
        for (const x of parsed.items) seen.add(keyOf(x));
        await setConfig({ suppliers_sync_at: now().toISOString(), suppliers_seen: JSON.stringify([...seen]), ...(plan.add.length ? { suppliers_import_preview: JSON.stringify(out) } : {}) });
        return plan.add.length ? "applied" : "idle";
      }
      await setConfig({ suppliers_import_preview: JSON.stringify(out), suppliers_import_auto: mode === "apply" ? "done" : "checked" });
      return mode === "apply" ? "applied" : "checked";
    } catch (e) {
      log(e);
      await setConfig({ suppliers_import_preview: JSON.stringify({ ...out, error: String((e as Error).message ?? e).slice(0, 200) }) });
      return "error";
    }
  }

  /**
   * "inspect": מבנה הגיליון בלבד, כדי לבנות את ההעתקה של הגאנט (closed_events_structure). בלי שמות / טלפונים / סכומים:
   * הלשוניות (שם וגודל), שורות הכותרת עד שורת הכותרת שזוהתה, ולכל עמודה: כמה מלאות + ערכים שחוזרים 3 פעמים ומעלה
   * (סטטוסים כמו "בוצע" / "V"). עמודות של שם / טלפון / מייל / קישור / כסף: רק כמה מלאות.
   */
  async function inspectClosed(cfg: Record<string, string>) {
    const link = cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET;
    const p = parseSheetLink(link);
    const out: Row = { at: now().toISOString() };
    try {
      if (!p) throw new Error("bad link");
      const meta = await gcall(cfg, G.sheets ?? GOOGLE.sheets, "GET", `/spreadsheets/${encodeURIComponent(p.id)}?fields=${encodeURIComponent("sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))")}`);
      out.tabs = (((meta.json as Row).sheets as Row[]) ?? []).map((x) => {
        const pr = x.properties as Row;
        const g = (pr.gridProperties as Row) ?? {};
        return { title: pr.title, gid: pr.sheetId, rows: g.rowCount, cols: g.columnCount, current: Number(pr.sheetId) === p.gid };
      });
      const rows = await readSheetTab({ sheetsGet: (c: Record<string, string>, path: string) => gcall(c, G.sheets ?? GOOGLE.sheets, "GET", path) } as never, cfg, link);
      const m = detectMapping(rows);
      const sensitive = new Set(["name", "phone", "email", "event_file_url", "price", "fee", "guests"]);
      const cut = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, 40);
      out.header_row = m.header;
      out.head = rows.slice(0, Math.max(0, m.header) + 1).map((r) => r.map(cut));
      const body = rows.slice(m.header + 1);
      out.data_rows = body.filter((r) => r.some((c) => c.trim())).length;
      const width = Math.max(0, ...rows.map((r) => r.length));
      out.columns = Array.from({ length: width }, (_, i) => {
        const col = m.columns.find((c) => c.index === i);
        const vals = body.map((r) => (r[i] ?? "").trim()).filter(Boolean);
        const freq = new Map<string, number>();
        for (const v of vals) freq.set(cut(v), (freq.get(cut(v)) ?? 0) + 1);
        const common = sensitive.has(String(col?.field)) ? [] : [...freq].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 12);
        return { i, header: col?.header ?? "", field: col?.field ?? null, filled: vals.length, common };
      });
    } catch (e) {
      out.error = String((e as Error).message ?? e).slice(0, 200);
    }
    await setConfig({ closed_events_structure: JSON.stringify(out), closed_events_auto: "inspected" });
    return "inspected";
  }

  /* ───────── המרות ───────── */
  type Item = Row & { id: string };
  /** אירוע בגוגל → שדות של פריט ביומן. הקטגוריה = הקטגוריה של היומן שהאירוע בו */
  function fromEvent(e: Row, cat: string) {
    const s = (e.start ?? {}) as Row, en = (e.end ?? {}) as Row;
    const allDay = !!s.date;
    const start = allDay ? israelMidnight(String(s.date)) : iso(s.dateTime);
    const end = allDay ? (en.date ? israelMidnight(String(en.date)) : "") : iso(en.dateTime);
    return {
      title: String(e.summary ?? "").slice(0, 300) || "(ללא כותרת)", start, ends_at: end || null, all_day: allDay, location: String(e.location ?? "").slice(0, 300) || null, cat,
      // תוכן מגוגל (קריאה בלבד: לא ב-itemBody, ולכן לא נכתב לגוגל ולא משנה את "מה שסונכרן")
      description: cleanDescription(e.description) || null,
      creator_email: personEmail(e.creator) || null,
      organizer_email: personEmail(e.organizer) || null,
      html_link: safeHtmlLink(e.htmlLink) || null,
      recurring_event_id: String(e.recurringEventId ?? "").slice(0, 300) || null,
    };
  }
  /** פריט ביומן → גוף אירוע בגוגל (גם הבסיס ל"התוכן שסונכרן"). בלי צבע: הצבע הוא של היומן */
  function itemBody(it: Row): Row {
    const start = iso(it.start);
    const allDay = it.all_day === true || it.all_day === "TRUE";
    const endIso = iso(it.ends_at) && +new Date(iso(it.ends_at)) > +new Date(start) ? iso(it.ends_at) : new Date(+new Date(start) + (allDay ? 86400000 : 3600000)).toISOString();
    return {
      summary: String(it.title ?? ""),
      location: it.location ? String(it.location) : "",
      start: allDay ? { date: israelDay(start) } : { dateTime: start, timeZone: TZ },
      end: allDay ? { date: israelDay(endIso) } : { dateTime: endIso, timeZone: TZ },
    };
  }
  /** משימת צוות עם תאריך יעד → אירוע של יום שלם (חייב להתאים ל-agendaItems) */

  /** תאריך חתונה של אירוע סגור → אירוע של יום שלם */
  function leadBody(l: Row): Row {
    const day = String(l.event_date).slice(0, 10);
    return {
      summary: `${l.event_type || "אירוע"}: ${l.name}`,
      location: l.venue ? String(l.venue) : "",
      description: `כרטיס האירוע במערכת: ${opts.siteUrl.replace(/\/$/, "")}/events/view?id=${encodeURIComponent(String(l.id))}`,
      start: { date: day },
      end: { date: nextDay(day) },
    };
  }
  const bodyHash = (b: Row) => sha(JSON.stringify(b));
  const tokenKey = (cal: string) => "gcal_sync:" + sha("cal:" + cal).slice(0, 16);

  /* ───────── היומנים בחשבון + הבחירה (יומן → קטגוריה) ───────── */
  async function calendarList(cfg: Record<string, string>) {
    const out: Row[] = [];
    let page = "";
    do {
      const j = ok(await g(cfg, "GET", `/users/me/calendarList?maxResults=250${page ? "&pageToken=" + enc(page) : ""}`), "calendarList");
      out.push(...((j.items as Row[]) ?? []));
      page = String(j.nextPageToken ?? "");
    } while (page);
    return out.map((c) => ({ id: String(c.id), summary: String(c.summaryOverride ?? c.summary ?? ""), color: String(c.backgroundColor ?? ""), access: String(c.accessRole ?? ""), primary: !!c.primary }));
  }
  /**
   * שמירת הבחירה בהגדרות (settings.calendar_cats): לכל קטגוריה היומן שלה (או בלי), השם והצבע של היומן.
   * mapping: מזהה יומן → מזהה קטגוריה ("" = לא לסנכרן). defaultCat: לאן נכתבות פגישות בקטגוריה בלי יומן
   */
  async function saveMapping(cfg: Record<string, string>, mapping: Record<string, string>, defaultCat?: string) {
    const cals = await calendarList(cfg);
    const settingsRow = (await all("settings", "id,calendar_cats"))[0] ?? { id: "main" };
    let cats: Row[] = [];
    try {
      cats = JSON.parse(String(settingsRow.calendar_cats || "[]"));
    } catch {
      cats = [];
    }
    if (!Array.isArray(cats) || !cats.length) cats = [{ id: "event", label: "אירוע", color: "green" }, { id: "meeting", label: "פגישה", color: "violet" }, { id: "followup", label: "פולואפ", color: "orange" }, ...DEFAULT_EXTRA_CATS];
    const used = new Set<string>();
    cats = cats.map((c) => {
      const { gcal_calendar_id: _a, gcal_calendar_name: _b, gcal_default: _d, ...rest } = c;
      void _a, _b, _d;
      const cal = cals.find((x) => mapping[x.id] === c.id && !used.has(x.id) && x.access === "owner"); // רק יומן בבעלות (ההרשאה events.owned)
      if (!cal) return rest;
      used.add(cal.id);
      return { ...rest, color: nearestCalColor(cal.color), gcal_calendar_id: cal.id, gcal_calendar_name: cal.summary.slice(0, 100), ...(defaultCat === c.id ? { gcal_default: true } : {}) };
    });
    const { error } = await db.from("settings").update({ calendar_cats: JSON.stringify(cats) }).eq("id", String(settingsRow.id));
    if (error) throw new Error(`settings: ${error.message}`);
    return cats;
  }

  /* ───────── הסנכרון ───────── */
  /**
   * dry: מחשבים מה היה קורה (stats.plan) בלי לכתוב כלום, לא בגוגל ולא אצלנו.
   * allowDeletes: מנהל אישר מחיקות שנעצרו (יותר מ-MAX_DELETES בבת אחת)
   */
  async function sync(trigger: string, o: { dry?: boolean; allowDeletes?: boolean; full?: boolean } = {}) {
    const runStart = now().toISOString();
    if (!(await db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: LOCK_SECONDS })).data) return { busy: true };
    const stats = {
      pulled: { created: 0, updated: 0, deleted: 0 },
      pushed: { created: 0, updated: 0, deleted: 0 },
      conflicts: [] as string[],
      skipped: [] as string[],
      trigger,
      dry: false,
      held: { local: 0, google: 0, creates: 0, by_cal: [] as { cal: string; name: string; n: number; reason: "gone" | "unmapped"; sample: string[] }[] },
      mode: "full" as "full" | "changes",
      relinked: 0,
      /** פגישות מגוגל שקושרו לזוג לפי טלפון (רק במערכת) */
      linked: 0,
      backfill: false, // ריצה שממלאת את התוכן מגוגל (DETAILS_V)
      guard: [] as string[],
      plan: [] as string[],
      read_only: false,
      not_sent: 0, // קריאה בלבד: כמה פריטים לא נשלחו לגוגל (מספר בלבד)
    };
    let cfg: Record<string, string> = {};
    // המנעול מתארך כל 30 שניות; אם אבד (פג ומישהו אחר לקח) עוצרים, לא רצים במקביל
    let renewedAt = Date.now();
    const renew = async () => {
      if (Date.now() - renewedAt < 30_000) return;
      const r = await db.rpc("rever_renew_lock", { p_key: "gcal-sync", p_seconds: LOCK_SECONDS });
      if (r.error) log(r.error);
      else if (r.data === false) throw new Error("gcal-sync: lock lost");
      renewedAt = Date.now();
    };
    try {
      cfg = await config();
      if (!cfg.SECRET) throw new GcalAuthError("לא מחובר ליומן Google");
      const dry = !!o.dry || cfg.gcal_dry_run === "1";
      stats.dry = dry;
      const ro = roOf(cfg);
      stats.read_only = ro;
      // "0" שנשאר במסד מפעם (לפני שהסנכרון ננעל לקריאה בלבד): מתקנים, כדי שגם השרת (Code.gs) והמסכים יראו קריאה בלבד
      if (ro && cfg.gcal_read_only === "0") await setConfig({ gcal_read_only: "1" });
      const plan = (x: string) => void (dry && stats.plan.length < 200 && stats.plan.push(x));
      /** כתיבה לגוגל: במצב ניסיון לא נשלחת (תשובה מדומה) */
      const gw = async (method: "POST" | "PATCH" | "DELETE", path: string, body?: Row) => {
        await renew();
        if (!usable.has(calOfPath(path))) throw new Error("gcal: blocked calendar"); // הגנה אחרונה: לא כותבים ליומן מחוץ לרשימה
        if (!dry) return g(cfg, method, path, body);
        plan(`${method} ${decodeURIComponent(path.split("/events")[0].replace("/calendars/", ""))}: ${String(body?.summary ?? "")}`.trim());
        return { status: 200, json: { id: "dry-" + deps.uuid(), etag: "" } as Row };
      };
      const settings = (await all("settings", "id,calendar_cats,sync_at"))[0] ?? {};
      const cm0 = gcalCalMap(String(settings.calendar_cats ?? ""));
      // יומן ניסיון (לסנכרון הראשון): הכל נכתב ונקרא רק ממנו, כאילו הוא היומן של כל הקטגוריות
      const testCal = cfg.gcal_test_cal || "";
      const cm = testCal
        ? { ...cm0, calendars: [testCal], calOfCat: (cat: string) => (cm0.calOfCat(cat) ? testCal : undefined), catOfCal: (cal: string) => (cal === testCal ? "event" : undefined) }
        : cm0;
      const synced = new Set(cm.calendars);
      // רשימה סגורה: נוגעים רק ביומנים הממופים (או ביומן הניסיון) שבבעלות החשבון. כל יומן אחר נחסם, גם אם הגיע מההגדרות
      const accountCals = await calendarList(cfg);
      const usable = new Set(cm.calendars.filter((c) => accountCals.some((x) => x.id === c && x.access === "owner")));
      for (const c of cm.calendars) {
        if (usable.has(c)) continue;
        if (accountCals.some((x) => x.id === c)) stats.guard.push(`היומן ${c} לא בבעלות החשבון: לא קוראים ולא כותבים אליו`);
        else stats.skipped.push(c);
      }
      const calOfPath = (path: string) => decodeURIComponent(path.split("/")[2] ?? "");
      const wedCal = cm.calOfCat("event");
      /**
       * ביומן "רבר הפקה" (היומן של "אירוע") יש גם משימות ושיחות: רק כותרת "אירוע …" היא יום חתונה.
       * השאר: קטגוריית "משימות" (אם קיימת). ביומנים האחרים: הקטגוריה של היומן
       */
      const catFor = (cal: string, title: unknown) => {
        const base = cm.catOfCal(cal)!;
        if (base !== "event" || isEventTitle(title)) return base;
        return TASKS_CAT; // "משימות" קבועה (BUILTIN_CATS): קיימת גם אם נמחקה בטעות מההגדרות
      };
      const kindFor = (cal: string, title: unknown) => (cal === wedCal && isEventTitle(title) ? "event" : "meeting");
      /** יום חתונה שנרשם ידנית ב"רבר הפקה": המערכת לא דורסת אותו (לא כותבת אליו, וגוגל תמיד קובע) */
      const lockedIn = (cal: unknown, it: Row) => it.source === "google" && cal === wedCal && isEventTitle(it.title);
      const ITEM_COLS = "id,kind,title,start,ends_at,location,lead_id,cat,gcal_id,row_rev,source,all_day,updated_at,description,creator_email,organizer_email,html_link,recurring_event_id";
      const LEAD_COLS = "id,name,event_type,status,event_date,venue,archived_at,deleted_at";
      const TASK_COLS = "id,title,due,status,who";
      const MAP_COLS = "key,cal,gcal_id,etag,local_hash";
      /**
       * ריצה מלאה: הכל (בעמודים). אחרת: רק מה שהשתנה מאז הריצה הקודמת (sync_at, מחיקות מ-row_deletes),
       * ומהמיפוי רק מה שנוגע לשורות האלה ולאירועים שהשתנו בגוגל. כך ריצה רגילה נוגעת בעשרות שורות בכל גודל של מסד.
       * מלאה כשאין נקודת התחלה / עברו 24 שעות / ההגדרות או יומן הניסיון השתנו / יש משהו שנעצר / מנהל אישר
       */
      const sinceMs = Date.parse(cfg.gcal_push_since ?? "");
      const fullRun =
        !!o.full || !!o.allowDeletes || !!cfg.gcal_held || !Number.isFinite(sinceMs) || now().getTime() - sinceMs > FULL_EVERY_MS ||
        Date.parse(String(settings.sync_at ?? "")) > sinceMs || (cfg.gcal_last_mode ?? "") !== testCal;
      stats.mode = fullRun ? "full" : "changes";
      /** מילוי חד-פעמי של התוכן מגוגל (DETAILS_V): קריאה מלאה של כל יומן, ועדכון גם של אירועים בלי שינוי */
      const backfill = (cfg.gcal_details_v ?? "") !== DETAILS_V;
      stats.backfill = backfill;
      const items = new Map<string, Item>();
      const map = new Map<string, Row>();
      const putItems = (rows: Row[]) => rows.forEach((r) => items.set(String(r.id), r as Item));
      const putMap = (rows: Row[]) => rows.forEach((m) => map.set(String(m.key), m));
      /** בריצת שינויים: המפתחות שהמקור שלהם השתנה / נמחק. רק בהם מחליטים על מחיקה בגוגל */
      const scope = new Set<string>();
      let leads: Row[], tasks: Row[];
      if (fullRun) {
        putItems(await all("calendar_items", ITEM_COLS));
        leads = await all("leads", LEAD_COLS);
        tasks = await all("tasks", TASK_COLS);
        putMap(await all("gcal_map", MAP_COLS));
      } else {
        const sq = new Date(sinceMs - 60_000).toISOString(); // חפיפה של דקה
        const changed = (t: string, cols: string) => all(t, cols, "id", (q) => q.gt("sync_at", sq));
        const changedItems = await changed("calendar_items", ITEM_COLS);
        putItems(changedItems);
        putItems(await all("calendar_items", ITEM_COLS, "id", (q) => q.eq("source", "google").eq("kind", "event"))); // ימי חתונה ידניים (נגד כפילות)
        leads = await changed("leads", LEAD_COLS);
        tasks = await changed("tasks", TASK_COLS);
        const { data: dels, error } = await db.from("row_deletes").select("tbl,row_id").gt("at", sq).in("tbl", ["calendar_items", "leads", "tasks"]).limit(20_000);
        if (error) throw new Error(`row_deletes: ${error.message}`);
        const prefix: Record<string, string> = { calendar_items: "item:", leads: "lead:", tasks: "task:" };
        for (const d of (dels ?? []) as Row[]) scope.add(prefix[String(d.tbl)] + String(d.row_id));
        for (const r of changedItems) scope.add("item:" + r.id);
        for (const r of leads) scope.add("lead:" + r.id);
        for (const r of tasks) scope.add("task:" + r.id);
        putMap(await allIn("gcal_map", MAP_COLS, "key", [...scope]));
      }
      /** בריצת שינויים: המיפוי והפריטים של אירועים שהגיעו מגוגל (לפי מזהה האירוע, בקבוצות של 100) */
      const reverKey = (e: Row) => {
        const k = ((e.extendedProperties as Row | undefined)?.private as Row | undefined)?.rever;
        return typeof k === "string" && /^(item|lead|task):/.test(k) ? k : "";
      };
      const loadForEvents = async (cal: string, evs: Row[], wholeCal: boolean) => {
        if (fullRun) return;
        putMap(wholeCal ? await all("gcal_map", MAP_COLS, "key", (q) => q.eq("cal", cal)) : await allIn("gcal_map", MAP_COLS, "gcal_id", evs.map((e) => String(e.id))));
        putMap(await allIn("gcal_map", MAP_COLS, "key", evs.map(reverKey)));
        const need = [...map.values()].filter((m) => m.cal === cal && String(m.key).startsWith("item:") && !items.has(String(m.key).slice(5))).map((m) => String(m.key).slice(5));
        putItems(await allIn("calendar_items", ITEM_COLS, "id", need));
      };
      const byG = () => new Map([...map.values()].map((m) => [`${m.cal}|${m.gcal_id}`, m]));
      const mapPut = async (m: Row) => {
        map.set(String(m.key), m);
        if (dry) return;
        const { error } = await db.from("gcal_map").upsert({ ...m, updated: now().toISOString() }, { onConflict: "key" });
        if (error) throw new Error(`gcal_map: ${error.message}`);
      };
      const mapDel = async (key: string) => {
        map.delete(key);
        if (dry) return;
        const { error } = await db.from("gcal_map").delete().eq("key", key);
        if (error) throw new Error(`gcal_map: ${error.message}`);
      };
      const itemSave = async (id: string, values: Row, isNew: boolean) => {
        const prev = items.get(id);
        const row = { ...(prev ?? {}), ...values, id, row_rev: (Number(prev?.row_rev) || 0) + 1 } as Item;
        if (dry) {
          plan(`${isNew ? "חדש במערכת" : "עדכון במערכת"}: ${String(row.title ?? "")}`);
          items.set(id, row);
          return row;
        }
        // חדש: on conflict (gcal_id) do nothing. המסד לא מקבל אירוע גוגל פעמיים (מיגרציה 021)
        const q = isNew ? db.from("calendar_items").upsert(row, { onConflict: "gcal_id", ignoreDuplicates: true }) : db.from("calendar_items").update({ ...values, row_rev: row.row_rev }).eq("id", id);
        const { error } = await q;
        if (error) throw new Error(`calendar_items: ${error.message}`);
        items.set(id, row);
        return row;
      };
      const itemDel = async (id: string) => {
        const it = items.get(id);
        items.delete(id);
        if (dry) return void plan(`נמחק במערכת: ${String(it?.title ?? id)}`);
        const { error } = await db.from("calendar_items").delete().eq("id", id);
        if (error) throw new Error(`calendar_items: ${error.message}`);
      };
      const conflict = async (it: Item | undefined, text: string) => {
        stats.conflicts.push(text);
        if (it?.lead_id && !dry) await db.from("activities").insert({ id: deps.uuid(), lead_id: it.lead_id, kind: "note", text: "📅 " + text, at: now().toISOString() });
      };
      let localChanged = false;
      /** מחיקות במערכת (מה שנמחק בגוגל): נאספות, ומבוצעות בסוף רק אם הן לא "יותר מדי בבת אחת" */
      const localDel: { id: string; key: string; cal?: string; reason?: "gone" | "unmapped"; note?: { lead_id: string; text: string } }[] = [];
      const tokens: Record<string, string> = {};

      // יומן שהפסיקו לסנכרן: מה שנמשך ממנו יוצא מהמערכת, והמיפוי נמחק. ביומן עצמו בגוגל לא נוגעים (רק בריצה מלאה: שינוי הגדרות = מלאה)
      for (const m of fullRun ? [...map.values()] : []) {
        if (synced.has(String(m.cal))) continue;
        const it = String(m.key).startsWith("item:") ? items.get(String(m.key).slice(5)) : undefined;
        if (it && it.source === "google") localDel.push({ id: it.id, key: String(m.key), cal: String(m.cal), reason: "unmapped" });
        else await mapDel(String(m.key));
      }

      // ── גוגל → מערכת: כל יומן מסונכרן, עם syncToken משלו ──
      const fullTo = new Date(now().getTime() + FULL_DAYS_AHEAD * 86400000).toISOString();
      const fullFrom0 = new Date(now().getTime() - FULL_DAYS_BACK * 86400000).toISOString();
      /** אירוע חדש מחוץ לטווח (90 יום אחורה עד 12 חודשים קדימה): לא נכנס. מופעים של אירוע חוזר בלי סוף נעצרים כאן */
      const inWindow = (e: Row) => {
        const st = (e.start ?? {}) as Row;
        const at = String(st.dateTime ?? (st.date ? st.date + "T00:00:00Z" : ""));
        return !!at && at >= fullFrom0.slice(0, 10) && at <= fullTo;
      };
      for (const cal of cm.calendars) {
        if (!usable.has(cal)) continue;
        await renew();
        const tk = tokenKey(cal);
        let token = backfill ? "" : cfg[tk] || "";
        let events: Row[] = [];
        let next = "";
        let missing = false;
        const fullFrom = new Date(now().getTime() - FULL_DAYS_BACK * 86400000).toISOString();
        for (let round = 0; round < 2; round++) {
          events = [];
          let page = "";
          let gone = false;
          do {
            const q = new URLSearchParams({ maxResults: "250", showDeleted: "true", singleEvents: "true" });
            if (token) q.set("syncToken", token);
            else {
              q.set("timeMin", fullFrom);
              q.set("timeMax", fullTo);
            }
            if (page) q.set("pageToken", page);
            const r = await g(cfg, "GET", `/calendars/${enc(cal)}/events?${q}`);
            if (r.status === 410) {
              gone = true; // syncToken פג: סנכרון מלא
              break;
            }
            if (r.status === 404 || r.status === 403) {
              missing = true; // היומן נמחק / השיתוף הוסר
              break;
            }
            const j = ok(r, "events");
            events.push(...((j.items as Row[]) ?? []));
            page = String(j.nextPageToken ?? "");
            next = String(j.nextSyncToken ?? next);
          } while (page);
          if (!gone || missing) break;
          token = "";
        }
        if (missing) {
          stats.skipped.push(cal);
          continue;
        }
        const full = !token;
        await loadForEvents(cal, events, full);
        const seen = new Set<string>();
        const gmap = byG();
        for (const e of events) {
          const gid = String(e.id);
          seen.add(gid);
          const m = gmap.get(`${cal}|${gid}`);
          const cancelled = e.status === "cancelled";
          // ההד של מה שכתבנו / בלי שינוי. במילוי התוכן מגוגל: פריטים ביומן עוברים בכל זאת (תאריכי חתונה / משימות לא: המערכת קובעת)
          if (m && e.etag && e.etag === m.etag && !(backfill && String(m.key).startsWith("item:"))) continue;
          if (m && /^(lead|task):/.test(String(m.key))) {
            // תאריך חתונה: המערכת קובעת. שינוי / מחיקה בגוגל = נכתב מחדש בשלב הבא
            if (cancelled) await mapDel(String(m.key));
            else await mapPut({ ...m, etag: String(e.etag ?? ""), local_hash: "" });
            continue;
          }
          if (m) {
            const id = String(m.key).slice(5);
            const it = items.get(id);
            if (!it) continue; // נמחק במערכת: יימחק בגוגל בשלב הבא
            if (cancelled) {
              localDel.push({ id, key: String(m.key), cal, reason: "gone", ...(it.lead_id ? { note: { lead_id: String(it.lead_id), text: `📅 "${it.title}" נמחק ביומן Google` } } : {}) });
              continue;
            }
            const localEdited = bodyHash(itemBody(it)) !== m.local_hash && !lockedIn(cal, it);
            if (localEdited) {
              // קריאה בלבד: אין כתיבה לגוגל, אז גוגל תמיד גובר
              const googleLater = ro || Date.parse(String(e.updated ?? 0)) > Date.parse(String(it.updated_at ?? 0));
              await conflict(it, `"${it.title}" השתנה גם ביומן Google וגם במערכת. נשמרה הגרסה ${googleLater ? "של Google" : "של המערכת"} (המאוחרת)`);
              if (!googleLater) {
                await mapPut({ ...m, etag: String(e.etag ?? "") }); // המערכת גוברת: נכתב לגוגל בשלב הבא
                continue;
              }
            }
            // פריט מהמערכת שנערך בגוגל: הקטגוריה שלו נשארת (אולי נכתב ליומן ברירת המחדל); מגוגל: הקטגוריה של היומן
            const fromG = it.source === "google";
            const row = await itemSave(id, { ...fromEvent(e, fromG ? catFor(cal, e.summary) : String(it.cat || catFor(cal, e.summary))), ...(fromG ? { kind: kindFor(cal, e.summary) } : {}), updated_at: String(e.updated ?? now().toISOString()) }, false);
            await mapPut({ ...m, etag: String(e.etag ?? ""), local_hash: bodyHash(itemBody(row)) });
            stats.pulled.updated++;
            localChanged = true;
            continue;
          }
          if (cancelled) continue;
          // אירוע שהמערכת כתבה (מסומן rever=<מפתח>) בלי מיפוי: מקשרים מחדש, לא מייבאים כפריט חדש.
          // אם המפתח כבר ממופה לאירוע אחר, זה עותק כפול בגוגל: לא נכנס למערכת
          const rk = reverKey(e);
          if (rk) {
            if (!map.has(rk)) {
              await mapPut({ key: rk, cal, gcal_id: gid, etag: String(e.etag ?? ""), local_hash: "" });
              stats.relinked++;
            }
            continue;
          }
          if (!inWindow(e)) continue;
          // אירוע חדש ביומן המסונכרן. כבר מקושר לפריט (מיפוי שאבד / ריצה מקבילה)? מקשרים אליו, לא יוצרים עוד אחד
          if (!dry) {
            const { data: had, error: hadErr } = await db.from("calendar_items").select(ITEM_COLS).eq("gcal_id", gid).maybeSingle();
            if (hadErr) throw new Error(`calendar_items: ${hadErr.message}`);
            if (had) {
              putItems([had as Row]);
              await mapPut({ key: "item:" + (had as Row).id, cal, gcal_id: gid, etag: String(e.etag ?? ""), local_hash: bodyHash(itemBody(had as Row)) });
              continue;
            }
          }
          const id = "g" + sha(cal + "|" + gid).slice(0, 20);
          const row = await itemSave(id, { kind: kindFor(cal, e.summary), ...fromEvent(e, catFor(cal, e.summary)), lead_id: null, source: "google", gcal_id: gid, updated_at: String(e.updated ?? now().toISOString()) }, !items.has(id));
          await mapPut({ key: "item:" + id, cal, gcal_id: gid, etag: String(e.etag ?? ""), local_hash: bodyHash(itemBody(row)) });
          stats.pulled.created++;
          localChanged = true;
        }
        // סנכרון מלא: אירוע מגוגל שכבר לא קיים שם (ובטווח שנבדק) = נמחק גם במערכת
        if (full) {
          const gone = [...map.values()].filter((m) => {
            if (m.cal !== cal || !String(m.key).startsWith("item:") || seen.has(String(m.gcal_id))) return false;
            const it = items.get(String(m.key).slice(5));
            return !!it && it.source === "google" && iso(it.start) >= fullFrom;
          });
          // גוגל החזיר יומן ריק לגמרי אבל אצלנו יש ממנו אירועים: לא מוחקים (תקלה / הרשאה, לא מחיקה של הכל)
          if (gone.length && !events.length) stats.guard.push(`היומן ${cal} חזר ריק מגוגל: ${gone.length} אירועים לא נמחקו`);
          else for (const m of gone) localDel.push({ id: String(m.key).slice(5), key: String(m.key), cal, reason: "gone" });
        }
        if (next) tokens[tk] = next;
      }

      // מחיקות במערכת: יותר מדי בבת אחת = לא מוחקים אף אחת (ולא מתקדמים ב-syncToken, כדי שאישור יבצע אותן)
      // יומן שהוסר מהמיפוי (אולי בטעות: קטגוריה שנמחקה / שמירה חלקית): לא מוחקים בלי אישור מפורש, גם אם אלה מעט פריטים
      const unmappedN = localDel.filter((d) => d.reason === "unmapped").length;
      const holdLocal = (localDel.length > MAX_DELETES || unmappedN > 0) && !o.allowDeletes;
      if (holdLocal) {
        stats.held.local = localDel.length;
        // אבחון: כמה מכל יומן ולמה, ודוגמה של עד 5 מזהים (בלי כותרות)
        const by = new Map<string, { cal: string; name: string; n: number; reason: "gone" | "unmapped"; sample: string[] }>();
        for (const d of localDel) {
          const k = `${d.cal ?? ""}|${d.reason ?? "gone"}`;
          const b = by.get(k) ?? { cal: d.cal ?? "", name: accountCals.find((c) => c.id === d.cal)?.summary.slice(0, 100) ?? "", n: 0, reason: d.reason ?? "gone", sample: [] };
          b.n++;
          if (b.sample.length < 5) b.sample.push(d.id);
          by.set(k, b);
        }
        stats.held.by_cal = [...by.values()].sort((a, b) => b.n - a.n);
        for (const d of localDel) items.delete(d.id); // לא נכתבים חזרה לגוגל בריצה הזו
      } else {
        for (const d of localDel) {
          await itemDel(d.id);
          await mapDel(d.key);
          if (d.note && !dry) await db.from("activities").insert({ id: deps.uuid(), lead_id: d.note.lead_id, kind: "note", text: d.note.text, at: now().toISOString() });
          stats.pulled.deleted++;
          localChanged = true;
        }
        if (!dry)
          for (const [tk, next] of Object.entries(tokens)) {
            cfg[tk] = next;
            await setConfig({ [tk]: next });
          }
      }
      const heldKeys = new Set(holdLocal ? localDel.map((d) => d.key) : []);

      // ── קישור פגישות לזוג לפי טלפון בכותרת / בתיאור (רק במערכת: lead_id, לא נכתב לגוגל) ──
      // רק פגישות (meeting / existing_client) בלי קישור, ורק כשהטלפון מוביל לליד אחד בדיוק. שם בלבד = הצעה במסך, לא כאן
      const unlinked = [...items.values()].filter((it) => it.source === "google" && !it.lead_id && LINK_CATS.includes(String(it.cat ?? "")));
      if (unlinked.length) {
        const idx = phoneIndex((await all("leads", "id,phone,deleted_at")) as { id: unknown; phone?: unknown; deleted_at?: unknown }[]);
        for (const it of unlinked) {
          const lid = linkByPhone(it as Row, idx);
          if (!lid) continue;
          await itemSave(String(it.id), { lead_id: lid }, false);
          stats.linked++;
          localChanged = true;
          if (!dry) await db.from("activities").insert({ id: deps.uuid(), lead_id: lid, kind: "note", text: `📅 פגישה מהיומן קושרה לפי הטלפון: ${String(it.title ?? "")}`, at: now().toISOString() });
        }
      }

      // ── מערכת → גוגל: כל פריט ליומן של הקטגוריה שלו; תאריכי חתונה ליומן של "אירוע" ──
      const wanted = new Map<string, { cal: string; body: Row; keep?: boolean }>();
      for (const it of items.values()) {
        const m = map.get("item:" + it.id);
        if (it.source === "google") {
          if (m) wanted.set("item:" + it.id, { cal: String(m.cal), body: itemBody(it), keep: lockedIn(m.cal, it) }); // נשאר ביומן שהגיע ממנו ("אירוע …": לא נכתב)
          continue;
        }
        const cal = cm.calOfCat(String(it.cat || it.kind || "meeting"));
        if (cal) wanted.set("item:" + it.id, { cal, body: itemBody(it) });
      }
      if (wedCal) {
        // ימי חתונה שכבר רשומים ידנית ב"רבר הפקה" ("אירוע X ו-Y" באותו יום): לא מוסיפים כפילות
        const manual = [...items.values()].filter((it) => lockedIn(map.get("item:" + it.id)?.cal, it));
        for (const l of leads) {
          if (l.status !== "won" || !l.event_date || l.archived_at || l.deleted_at) continue; // בסל המחזור = כמו שנמחק
          const day = String(l.event_date).slice(0, 10);
          if (manual.some((it) => israelDay(iso(it.start)) === day && sameWedding(it.title, l.name))) continue;
          wanted.set("lead:" + l.id, { cal: wedCal, body: leadBody(l) });
        }
      }
      // משימות צוות: לא נשלחות לגוגל בכלל (הוסר. גם בלי "קריאה בלבד" זה היה כותב מאות משימות מהתבנית ליומן)
      const gDelete = async (m: Row) => {
        const r = await gw("DELETE", `/calendars/${enc(String(m.cal))}/events/${enc(String(m.gcal_id))}`);
        if (r.status >= 300 && r.status !== 404 && r.status !== 410) ok(r, "delete event");
      };
      // ── מחיקות בגוגל: נמחק במערכת / הקטגוריה כבר לא מסונכרנת / האירוע כבר לא סגור / בלי תאריך / בארכיון / משימה שבוצעה ──
      const gDel: Row[] = [];
      for (const m of [...map.values()]) {
        if (wanted.has(String(m.key)) || heldKeys.has(String(m.key)) || !usable.has(String(m.cal))) continue;
        if (!fullRun && !scope.has(String(m.key))) continue; // ריצת שינויים: מוחקים רק מה שהמקור שלו השתנה / נמחק
        if (String(m.key).startsWith("item:") && m.cal === wedCal) {
          // נמחק במערכת, ביומן "רבר הפקה": יום חתונה ידני ("אירוע …") לא נמחק מגוגל
          const r = await g(cfg, "GET", `/calendars/${enc(String(m.cal))}/events/${enc(String(m.gcal_id))}`);
          if (r.status < 300 && isEventTitle(r.json.summary) && r.json.status !== "cancelled") {
            await mapDel(String(m.key));
            continue;
          }
        }
        gDel.push(m);
      }
      // מעבר יומן (הקטגוריה הוחלפה) = מחיקה ביומן הקודם: נספר בתקרה
      const moves = [...wanted].filter(([key, w]) => {
        const m = map.get(key);
        return !!m && !w.keep && !heldKeys.has(key) && m.cal !== w.cal && usable.has(String(m.cal)) && usable.has(w.cal);
      });
      // המערכת "ריקה" (אין אף פריט, חתונה או משימה) אבל בגוגל יש מה שכתבנו: לא מוחקים כלום (טעינה שנכשלה, לא מחיקה של הכל)
      const sourceEmpty = fullRun && items.size === 0 && ![...wanted.keys()].some((k) => /^(lead|task):/.test(k));
      const holdGoogle = !o.allowDeletes && gDel.length + moves.length > MAX_DELETES;
      if (holdGoogle) stats.held.google = gDel.length + moves.length;
      // יצירות בגוגל (חדש + מעבר יומן): יותר מ-MAX_CREATES בבת אחת = חשד לכפילות, לא כותבים
      const creates = [...wanted].filter(([key, w]) => !w.keep && !heldKeys.has(key) && usable.has(w.cal) && (!map.get(key) || map.get(key)!.cal !== w.cal));
      const holdCreates = !o.allowDeletes && creates.length > MAX_CREATES;
      if (holdCreates) stats.held.creates = creates.length;
      const movesHeld = new Set(holdGoogle || holdCreates ? moves.map(([k]) => k) : []);
      if (ro) {
        // קריאה בלבד: שום יצירה / עדכון / מחיקה / העברה בגוגל. רק סופרים מה לא נשלח
        for (const [key, w] of wanted) {
          if (w.keep || heldKeys.has(key) || !usable.has(w.cal)) continue;
          const m = map.get(key);
          if (!m || m.cal !== w.cal || m.local_hash !== bodyHash(w.body)) stats.not_sent++;
        }
        stats.not_sent += gDel.length;
        stats.held.google = 0;
        stats.held.creates = 0;
      }

      for (const [key, w] of ro ? [] : wanted) {
        if (heldKeys.has(key) || movesHeld.has(key)) continue;
        if (!usable.has(w.cal)) continue; // יומן מחוץ לרשימה: לא כותבים
        let m = map.get(key);
        if (m && !usable.has(String(m.cal))) continue;
        if (!m && holdCreates) continue;
        if (!m) {
          // לפני יצירה: אולי כבר קיים בגוגל (מיפוי שאבד, ריצה שנקטעה). מחפשים לפי rever=<מפתח> ומקשרים במקום ליצור עוד אחד
          const look = await g(cfg, "GET", `/calendars/${enc(w.cal)}/events?${new URLSearchParams({ privateExtendedProperty: "rever=" + key, maxResults: "5", singleEvents: "true" })}`);
          const found = look.status < 300 ? ((look.json.items as Row[]) ?? []).find((x) => x.status !== "cancelled") : undefined;
          if (found) {
            m = { key, cal: w.cal, gcal_id: String(found.id), etag: String(found.etag ?? ""), local_hash: "" };
            stats.relinked++;
          }
        }
        const h = bodyHash(w.body);
        if (w.keep) continue; // יום חתונה ידני: גוגל קובע
        if (m && m.local_hash === h && m.cal === w.cal) continue; // בלי שינוי מאז הסנכרון האחרון
        if (m && m.cal !== w.cal) {
          // הקטגוריה הוחלפה: עובר ליומן של הקטגוריה החדשה (נמחק מהקודם, שגם הוא מסונכרן)
          await gDelete(m);
          await mapDel(key);
          m = undefined;
        }
        const body = { ...w.body, extendedProperties: { private: { rever: key } } };
        let res: Row | null = null;
        if (m) {
          const r = await gw("PATCH", `/calendars/${enc(String(m.cal))}/events/${enc(String(m.gcal_id))}`, body);
          if (r.status === 404 || r.status === 410) await mapDel(key); // נמחק בגוגל: נוצר מחדש
          else {
            res = ok(r, "update event");
            stats.pushed.updated++;
          }
        }
        if (!res) {
          res = ok(await gw("POST", `/calendars/${enc(w.cal)}/events`, body), "create event");
          stats.pushed.created++;
          if (key.startsWith("item:")) {
            await itemSave(key.slice(5), { gcal_id: String(res.id) }, false);
            localChanged = true;
          }
        }
        await mapPut({ key, cal: w.cal, gcal_id: String(res.id), etag: String(res.etag ?? ""), local_hash: h });
      }
      if (ro) {
        /* קריאה בלבד: לא מוחקים בגוגל */
      } else if (gDel.length && sourceEmpty) stats.guard.push(`המערכת חזרה ריקה: ${gDel.length} אירועים בגוגל לא נמחקו`);
      else if (!holdGoogle)
        for (const m of gDel) {
          await gDelete(m);
          await mapDel(String(m.key));
          stats.pushed.deleted++;
        }
      const held = stats.held.local + stats.held.google + stats.held.creates;

      if (dry) {
        // מצב ניסיון: רק התוצאה נשמרת (להצגה בהגדרות), שום דבר אחר
        await setConfig({ gcal_last_dry: JSON.stringify({ at: now().toISOString(), ...stats, conflicts: stats.conflicts.slice(0, 10) }) });
        return { ok: true, ...stats };
      }
      const unmappedHeld = stats.held.by_cal.filter((b) => b.reason === "unmapped");
      const calName = (id: string) => accountCals.find((c) => c.id === id)?.summary || id;
      const err = stats.skipped.length
        ? "יומן שנבחר לסנכרון לא נמצא בחשבון (נמחק או שהשיתוף הוסר). בחרו מחדש בהגדרות"
        : unmappedHeld.length
          ? unmappedHeld.map((b) => `היומן "${calName(b.cal)}" הוסר מהמיפוי: ${b.n} פגישות יוסרו מהמערכת – לאשר?`).join(" · ") + " (אם זו טעות: מחברים אותו שוב לקטגוריה בהגדרות → חיבור יומן Google)"
          : held
          ? stats.held.creates
            ? `חשד לכפילות: הסנכרון עצר ${stats.held.creates} יצירות ביומן Google (יותר מ-${MAX_CREATES} בבת אחת). בסנכרון הראשון זה צפוי: בדקו ב"בדיקה בלי לשנות" ואשרו בהגדרות`
            : `הסנכרון עצר ${held} מחיקות (יותר מ-${MAX_DELETES} בבת אחת). בדקו שזה מכוון ואשרו בהגדרות`
          : null;
      // נקודת ההתחלה של הריצה הבאה: רק אם כלום לא נעצר (אחרת הבאה מלאה ומנסה שוב)
      await setConfig({
        gcal_last_sync: now().toISOString(),
        gcal_last_result: JSON.stringify({ ...stats, conflicts: stats.conflicts.slice(0, 10), plan: [] }),
        gcal_error: err,
        gcal_held: held ? String(held) : null,
        ...(held ? {} : { gcal_push_since: runStart, gcal_last_mode: testCal }),
        ...(backfill && !stats.skipped.length ? { gcal_details_v: DETAILS_V } : {}),
      });
      // משימות / פולואפ מהיומן → משימות צוות (רק אצלנו, אף פעם לא לגוגל). שגיאה כאן לא מפילה את הסנכרון
      const auto_tasks = await autoTasks(cfg).catch((e) => (log(e), 0));
      if ((localChanged || auto_tasks) && opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables: auto_tasks ? ["calendar_items", "tasks"] : ["calendar_items"] }).catch(log);
      return { ok: true, ...stats, auto_tasks };
    } catch (e) {
      const msg = e instanceof GcalAuthError ? e.message : "הסנכרון עם Google נכשל. ננסה שוב בעוד כמה דקות";
      if (!(e instanceof GcalAuthError)) log(e);
      await setConfig({ gcal_error: msg, gcal_error_at: now().toISOString() }).catch(log);
      return { error: msg };
    } finally {
      await db.rpc("rever_unlock", { p_key: "gcal-sync" });
    }
  }

  /** משימות / פולואפ מהיומן → משימות צוות (autoTasks.ts) */
  const autoTasks = (cfg: Record<string, string>) => runAutoTasks({ db, all: (t, c) => all(t, c), allIn, setConfig, now }, cfg);

  /* ───────── חיבור ───────── */
  function connectUrl(me: Row, cfg: Record<string, string>, write = false) {
    const payload = b64u(te.encode(JSON.stringify({ m: me.id, v: Number(me.pin_ver) || 0, exp: Date.now() + 10 * 60000, n: deps.uuid() })));
    const state = payload + "." + sign("gcal-state:" + payload, cfg.SECRET);
    // בלי include_granted_scopes: ההרשאה החדשה היא רק מה שב-SCOPE (לא מצטרפת להרשאת כתיבה ישנה)
    // write: חיבור "שדרוג" (רק כשמנהל הפעיל כתיבה ב"מתקדם"): הרשאות הקריאה + אירועים + פנוי/תפוס. אף פעם לא calendar המלא
    const q = new URLSearchParams({ client_id: opts.clientId ?? "", redirect_uri: redirectUri, response_type: "code", scope: write ? `${SCOPE} ${WRITE_SCOPE}` : SCOPE, access_type: "offline", prompt: "consent", state });
    return `${G.auth}?${q}`;
  }
  async function callback(url: URL): Promise<Response> {
    const back = (status: string) => new Response(null, { status: 302, headers: { Location: `${opts.siteUrl.replace(/\/$/, "")}/settings?gcal=${status}`, "Cache-Control": "no-store" } });
    try {
      const cfg = await config();
      const [payload, sig] = String(url.searchParams.get("state") ?? "").split(".");
      if (!payload || !sig || !cfg.SECRET || !safeEq(sign("gcal-state:" + payload, cfg.SECRET), sig)) return back("denied");
      const st = JSON.parse(new TextDecoder().decode(unb64u(payload))) as { m: string; v: number; exp: number; n?: string };
      if (!(st.exp > Date.now())) return back("expired");
      // state לשימוש אחד: המזהה (n) נרשם ב-rate_hits (נמחק אחרי 10 דקות, כמו תוקף ה-state). פעם שנייה = נדחה
      if (!st.n) return back("denied");
      const once = await db.rpc("rever_hit", { p_key: "gcal-state:" + String(st.n).slice(0, 64), p_limit: 1 });
      if (once.error || once.data === false) return back("denied");
      const { data: m } = await db.from("members").select("id,name,role,active,pin_ver").eq("id", st.m).maybeSingle();
      const member = m as Row | null;
      if (!member || member.active === false || member.role !== "admin" || (Number(member.pin_ver) || 0) !== st.v) return back("denied");
      if (url.searchParams.get("error") || !url.searchParams.get("code")) return back("cancelled");
      const r = await f(G.token, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: String(url.searchParams.get("code")), client_id: opts.clientId ?? "", client_secret: opts.clientSecret ?? "", redirect_uri: redirectUri, grant_type: "authorization_code" }) });
      const j = (await r.json().catch(() => ({}))) as Row;
      if (!r.ok || !j.refresh_token) {
        log(new Error(`gcal token exchange: ${r.status} ${String(j.error ?? "no refresh_token")}`));
        return back("error");
      }
      access = { token: String(j.access_token), exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60000 };
      // חשבון אחר מזה שהיה מחובר: מתחילים מאפס (המיפוי שייך לחשבון הקודם)
      const list = await calendarList(cfg); // גם לזיהוי החשבון (בלי לגעת ביומן האישי)
      const primary = String(list.find((c) => c.primary)?.id ?? "").toLowerCase();
      // ALLOWED_GOOGLE_EMAILS: רק חשבון מהרשימה (מזהה היומן הראשי = כתובת החשבון). אחר = לא נשמר, וההרשאה מבוטלת בגוגל
      if (allowed.length && !allowed.includes(primary)) {
        access = null;
        await f(`${G.revoke}?token=${enc(String(j.refresh_token))}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }).catch(log);
        log(new Error("gcal: account not in ALLOWED_GOOGLE_EMAILS"));
        return back("wrong_account");
      }
      await secretSet("gcal_refresh", await sealToken(String(j.refresh_token), cfg));
      const account = sha("acct:" + String(list.find((c) => c.primary)?.id ?? list[0]?.id ?? ""));
      const sameAccount = !!cfg.gcal_account && cfg.gcal_account === account;
      if (cfg.gcal_account && cfg.gcal_account !== account) {
        for (const row of await all("gcal_map", "key")) await db.from("gcal_map").delete().eq("key", String(row.key));
        const stale = Object.keys(cfg).filter((k) => k.startsWith("gcal_sync:"));
        await setConfig(Object.fromEntries(stale.map((k) => [k, null])));
        await saveMapping(cfg, {}); // הבחירה הקודמת שייכת לחשבון הקודם
      }
      // עוד לא נבחרו יומנים: ברירת המחדל = "רבר הפקה" (היומן הראשי) + שלושת יומני הפגישות לפי השם (אפשר לשנות בהגדרות)
      const settingsRow = (await all("settings", "id,calendar_cats"))[0] ?? {};
      if (!gcalCalMap(String(settingsRow.calendar_cats ?? "")).calendars.length || (cfg.gcal_account && cfg.gcal_account !== account)) {
        await saveMapping(cfg, defaultCalMapping(list));
      }
      // בלי סנכרון ברקע: אחרי חיבור "מצב ניסיון" דלוק עד שמנהל מכבה אותו (בדיקה, יומן ניסיון, ורק אז אמיתי).
      // הסנכרון רץ מה-cron או מהכפתור, עם מנעול
      // חיבור מחדש לאותו חשבון (למשל כדי לצמצם הרשאות): מצב הניסיון נשאר כמו שהיה
      await setConfig({ gcal_account: account, gcal_connected_by: String(member.name), gcal_connected_at: now().toISOString(), gcal_error: null, gcal_scope: String(j.scope ?? SCOPE).slice(0, 1000), ...(sameAccount ? {} : { gcal_dry_run: "1" }) });
      return back("connected");
    } catch (e) {
      log(e);
      return back("error");
    }
  }
  async function disconnect(cfg: Record<string, string>) {
    const box = await secretGet("gcal_refresh");
    if (box) {
      try {
        const token = await openToken(box, cfg);
        await f(`${G.revoke}?token=${enc(token)}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      } catch (e) {
        log(e); // הביטול בגוגל לא הצליח: עדיין מוחקים אצלנו
      }
    }
    access = null;
    await secretSet("gcal_refresh", null);
    await setConfig({ gcal_connected_by: null, gcal_connected_at: null, gcal_error: null, gcal_scope: null });
  }
  async function status(cfg: Record<string, string>) {
    const connected = !!(await secretGet("gcal_refresh"));
    let last: unknown = null;
    try {
      last = cfg.gcal_last_result ? JSON.parse(cfg.gcal_last_result) : null;
    } catch {
      /* */
    }
    let dry: unknown = null;
    try {
      dry = cfg.gcal_last_dry ? JSON.parse(cfg.gcal_last_dry) : null;
    } catch {
      /* */
    }
    // "X מחיקות ממתינות מיומן Y": שם היומן מההגדרות (בלי פנייה לגוגל)
    const byCal = (((last as Row | null)?.held as Row | undefined)?.by_cal as Row[] | undefined) ?? [];
    let names: Record<string, string> = {};
    if (byCal.length && Number(cfg.gcal_held)) {
      const st = (await all("settings", "id,calendar_cats"))[0] ?? {};
      try {
        for (const c of JSON.parse(String(st.calendar_cats || "[]")) as Row[]) if (c.gcal_calendar_id) names[String(c.gcal_calendar_id)] = String(c.gcal_calendar_name || c.label || "");
      } catch {
        names = {};
      }
    }
    const held_detail = Number(cfg.gcal_held)
      ? byCal.map((b) => ({ cal: String(b.cal), name: names[String(b.cal)] || String(b.name || "") || String(b.cal), n: Number(b.n) || 0, reason: b.reason === "unmapped" ? "unmapped" : "gone", sample: ((b.sample as unknown[]) ?? []).map(String).slice(0, 5) }))
      : [];
    return {
      held_detail,
      ok: true,
      configured: !!(opts.clientId && opts.clientSecret),
      connected,
      connected_by: cfg.gcal_connected_by ?? null,
      connected_at: cfg.gcal_connected_at ?? null,
      last_sync: cfg.gcal_last_sync ?? null,
      last_result: last,
      error: cfg.gcal_error ?? null,
      dry_run: cfg.gcal_dry_run === "1",
      read_only: roOf(cfg),
      // חיבור ישן עם הרשאת כתיבה: ההגדרות מציעות לחבר מחדש (הכל ממילא קריאה בלבד). כשהכתיבה הופעלה: ההרשאה צפויה
      wide_scope: connected ? wideScope(cfg.gcal_scope) && !(writeModeOf(cfg) === "create_edit" && hasWriteScope(cfg.gcal_scope)) : false,
      granted_scope: connected ? String(cfg.gcal_scope ?? "") : null,
      write: writeStatus(cfg, connected),
      test_cal: cfg.gcal_test_cal ?? null,
      held: Number(cfg.gcal_held) || 0,
      last_dry: dry,
      max_deletes: MAX_DELETES,
      intake: intake.status(cfg),
      events_import: events.status(cfg),
      closed_dates: closed.status(cfg),
      closed_events: closedEv.status(cfg),
    };
  }

  /* ───────── כתיבה ליומן (write.ts): כבוי כברירת מחדל ───────── */
  function writeStatus(cfg: Record<string, string>, connected: boolean) {
    const log = parseLog(cfg.gcal_write_log);
    return {
      mode: writeModeOf(cfg),
      state: connected ? writeState(cfg) : "off",
      scope_ok: connected && hasWriteScope(cfg.gcal_scope),
      dry: writeDry(cfg),
      since: cfg.gcal_write_since ?? null,
      live_at: cfg.gcal_write_live_at ?? null,
      live_by: cfg.gcal_write_live_by ?? null,
      preview: log.filter((e) => e.dry).slice(-30).reverse().map((e) => ({ at: e.at, by: e.by, op: e.op, line: previewLine(e) })),
      written: log.filter((e) => !e.dry).length,
    };
  }
  /** היומן בגוגל של קטגוריה (מההגדרות), רק אם הוא ממופה ובבעלות החשבון */
  async function writableCal(cfg: Record<string, string>, cat: string) {
    const st = (await all("settings", "id,calendar_cats"))[0] ?? {};
    const cm = gcalCalMap(String(st.calendar_cats ?? ""));
    const cal = cm.calendars.includes(cm.calOfCat(cat) ?? "") ? cm.calOfCat(cat) : undefined;
    if (!cal) return null;
    const meta = (await calendarList(cfg)).find((c) => c.id === cal);
    return meta && meta.access === "owner" ? { cal, name: meta.summary, cm } : null;
  }
  /** כתיבה אחת, במנעול של הסנכרון (כדי שהסנכרון לא ייבא את האירוע באמצע) */
  async function withLock<T>(fn: () => Promise<T>): Promise<T | { busy: true }> {
    for (let i = 0; i < 6; i++) {
      if ((await db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: LOCK_SECONDS })).data) {
        try {
          return await fn();
        } finally {
          await db.rpc("rever_unlock", { p_key: "gcal-sync" });
        }
      }
      await (opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))))(400);
    }
    return { busy: true };
  }
  async function logWrite(cfg: Record<string, string>, e: WriteLogEntry) {
    const fresh = await config();
    const log = [...parseLog(fresh.gcal_write_log), e].slice(-WRITE_LOG_KEEP);
    await setConfig({ gcal_write_log: JSON.stringify(log) });
    cfg.gcal_write_log = JSON.stringify(log);
  }
  /** האם מותר לעובד הזה לכתוב עכשיו: "" = כן. מצב ניסיון = מנהלים בלבד */
  function canWrite(cfg: Record<string, string>, me: Row): string {
    const ws = writeState(cfg);
    if (ws === "off" || ws === "no_scope") return WRITE_OFF;
    if (ws === "dry" && me.role !== "admin") return WRITE_OFF;
    if (cfg.gcal_test_cal) return "יומן ניסיון פעיל בסנכרון: הכתיבה ליומן מושהית עד שמסירים אותו";
    return overCap(parseLog(cfg.gcal_write_log), String(me.id), now());
  }
  async function eventCreate(a: { me: Row; cfg: Record<string, string> }, body: Row) {
    const cfg = a.cfg;
    const no = canWrite(cfg, a.me);
    if (no) return { error: no };
    if (!(await secretGet("gcal_refresh"))) return { error: "לא מחובר ליומן Google" };
    const day = String(body.date ?? ""), time = String(body.time ?? "");
    const minutes = Math.round(Number(body.minutes) || 60);
    const start = israelTime(day, time);
    if (!start || minutes < 15 || minutes > 480) return { error: "תאריך / שעה / משך לא תקינים" };
    const end = new Date(Date.parse(start) + minutes * 60000).toISOString();
    const { data: lead } = await db.from("leads").select("id,name,phone,deleted_at").eq("id", String(body.lead_id ?? "")).maybeSingle();
    if (!lead || (lead as Row).deleted_at) return { error: "הליד לא נמצא" };
    const L = lead as Row;
    const cat = String(body.cat ?? "");
    const wc = await writableCal(cfg, cat);
    if (!wc) return { error: "לקטגוריה הזו אין יומן ב-Google שאפשר לכתוב אליו" };
    const title = (typeof body.title === "string" && body.title.trim() ? body.title : `פגישה: ${L.name ?? ""}`).trim().slice(0, 300);
    const cardUrl = `${opts.siteUrl.replace(/\/$/, "")}/leads/view?id=${enc(String(L.id))}`;
    const gbody = meetingBody({ title, start, end, phone: L.phone ? String(L.phone) : null, cardUrl, notes: typeof body.notes === "string" ? body.notes : null });
    const entry: WriteLogEntry = { at: now().toISOString(), by: String(a.me.name ?? ""), by_id: String(a.me.id), op: "create", dry: writeDry(cfg), cal: wc.cal, cal_name: wc.name, title, start, end, lead_id: String(L.id) };
    const r = await withLock(async () => {
      if (entry.dry) {
        await logWrite(cfg, entry);
        return { ok: true, dry: true, preview: previewLine(entry) };
      }
      const ev = ok(await gcall(cfg, G.api, "POST", `/calendars/${enc(wc.cal)}/events`, gbody, WRITE_CAP), "create event");
      const gid = String(ev.id);
      // כמו ייבוא מגוגל (אותו מזהה, אותו מיפוי): הסנכרון הבא רואה אותו כקיים, ומכאן גוגל קובע
      const id = "g" + sha(wc.cal + "|" + gid).slice(0, 20);
      const row = { id, kind: "meeting", ...fromEvent(ev, cat), lead_id: String(L.id), source: "google", gcal_id: gid, updated_at: String(ev.updated ?? now().toISOString()), row_rev: 1 };
      const ins = await db.from("calendar_items").upsert(row, { onConflict: "gcal_id", ignoreDuplicates: true });
      if (ins.error) log(ins.error);
      else {
        await db.from("gcal_map").upsert({ key: "item:" + id, cal: wc.cal, gcal_id: gid, etag: String(ev.etag ?? ""), local_hash: bodyHash(itemBody(row)), updated: now().toISOString() }, { onConflict: "key" });
        await db.from("activities").insert({ id: deps.uuid(), lead_id: String(L.id), kind: "note", text: `📅 נקבעה פגישה ביומן Google: ${title} · ${previewLine(entry).split(" · ").slice(1).join(" · ")}`, at: now().toISOString(), by: String(a.me.name ?? "") });
      }
      await logWrite(cfg, { ...entry, item_id: id, gcal_id: gid });
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables: ["calendar_items", "activities"] }).catch(log);
      return { ok: true, dry: false, id, html_link: safeHtmlLink(ev.htmlLink) || null };
    });
    return "busy" in r ? { error: "סנכרון רץ כרגע. נסו שוב בעוד דקה" } : r;
  }
  async function eventPatch(a: { me: Row; cfg: Record<string, string> }, body: Row) {
    const cfg = a.cfg;
    const no = canWrite(cfg, a.me);
    if (no) return { error: no };
    const id = String(body.id ?? "");
    const { data: it0 } = await db.from("calendar_items").select("*").eq("id", id).maybeSingle();
    const it = it0 as Row | null;
    if (!it || it.source !== "google" || !it.gcal_id) return { error: "הפריט לא נמצא ביומן Google" };
    const { data: m0 } = await db.from("gcal_map").select("key,cal,gcal_id,etag").eq("key", "item:" + id).maybeSingle();
    const m = m0 as Row | null;
    if (!m || String(m.gcal_id) !== String(it.gcal_id)) return { error: "הפריט עוד לא סונכרן. נסו שוב אחרי הסנכרון הבא" };
    const cat = String(it.cat ?? "");
    const wc = await writableCal(cfg, cat);
    if (!wc || wc.cal !== String(m.cal)) return { error: "היומן של הפריט הזה לא פתוח לכתיבה מהמערכת" };
    const allDay = it.all_day === true || it.all_day === "TRUE";
    const p: { title?: string; start?: string; end?: string; notes?: string } = {};
    if (typeof body.title === "string") {
      if (!body.title.trim()) return { error: "חסרה כותרת" };
      p.title = body.title;
    }
    if (typeof body.notes === "string") p.notes = body.notes;
    if (body.date || body.time || body.minutes) {
      if (allDay) return { error: "פריט של יום שלם: את הזמן משנים בגוגל" };
      const start = israelTime(String(body.date ?? ""), String(body.time ?? ""));
      const minutes = Math.round(Number(body.minutes) || 0);
      if (!start || minutes < 15 || minutes > 480) return { error: "תאריך / שעה / משך לא תקינים" };
      p.start = start;
      p.end = new Date(Date.parse(start) + minutes * 60000).toISOString();
    }
    const gbody = patchBody(p);
    if (!Object.keys(gbody).length) return { error: "אין מה לשמור" };
    const start = p.start ?? iso(it.start), end = p.end ?? iso(it.ends_at);
    const entry: WriteLogEntry = { at: now().toISOString(), by: String(a.me.name ?? ""), by_id: String(a.me.id), op: "edit", dry: writeDry(cfg), cal: wc.cal, cal_name: wc.name, title: String(p.title ?? it.title ?? "").trim(), start, end, lead_id: it.lead_id ? String(it.lead_id) : null, item_id: id, gcal_id: String(it.gcal_id) };
    const r = await withLock(async () => {
      if (entry.dry) {
        await logWrite(cfg, entry);
        return { ok: true, dry: true, preview: previewLine(entry) };
      }
      const ev = ok(await gcall(cfg, G.api, "PATCH", `/calendars/${enc(wc.cal)}/events/${enc(String(it.gcal_id))}`, gbody, WRITE_CAP), "patch event");
      const values = { ...fromEvent(ev, cat), updated_at: String(ev.updated ?? now().toISOString()), row_rev: (Number(it.row_rev) || 0) + 1 };
      const up = await db.from("calendar_items").update(values).eq("id", id);
      if (up.error) log(up.error);
      await db.from("gcal_map").update({ etag: String(ev.etag ?? ""), local_hash: bodyHash(itemBody({ ...it, ...values })), updated: now().toISOString() }).eq("key", "item:" + id);
      if (it.lead_id) await db.from("activities").insert({ id: deps.uuid(), lead_id: String(it.lead_id), kind: "note", text: `📅 עודכן ביומן Google: ${entry.title}`, at: now().toISOString(), by: String(a.me.name ?? "") });
      await logWrite(cfg, entry);
      if (opts.realtime && cfg.SECRET) opts.realtime.broadcast(officeTopicOf(cfg.SECRET), "changed", { tables: ["calendar_items", "activities"] }).catch(log);
      return { ok: true, dry: false };
    });
    return "busy" in r ? { error: "סנכרון רץ כרגע. נסו שוב בעוד דקה" } : r;
  }
  /** שלב 2 (לא במסך): שעות פנויות לכל היומנים שנבחרו (freeBusy.query: שאילתה, לא כותבת) */
  async function suggestSlots(cfg: Record<string, string>, body: Row) {
    if (writeModeOf(cfg) !== "create_edit") return { error: WRITE_OFF };
    const cals = Array.isArray(body.calendars) ? (body.calendars as unknown[]).map(String).filter(Boolean).slice(0, 20) : [];
    const days = Array.isArray(body.days) ? (body.days as unknown[]).map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 14) : [];
    if (!cals.length || !days.length) return { error: "חסרים יומנים / ימים" };
    const timeMin = israelTime(days[0], "00:00"), timeMax = new Date(Date.parse(israelTime(days[days.length - 1], "00:00")) + 86400000).toISOString();
    const fb = ok(await gcall(cfg, G.api, "POST", "/freeBusy", { timeMin, timeMax, timeZone: TZ, items: cals.map((id) => ({ id })) }, WRITE_CAP), "freeBusy");
    const busy: Busy[] = [];
    const unknown: string[] = [];
    for (const [id, c] of Object.entries((fb.calendars ?? {}) as Record<string, Row>)) {
      if ((c.errors as unknown[] | undefined)?.length) unknown.push(id); // אין גישה ליומן הזה: לא מניחים שהוא פנוי
      for (const b of (c.busy as Busy[] | undefined) ?? []) busy.push({ start: String(b.start), end: String(b.end) });
    }
    if (unknown.length) return { ok: true, slots: [], unknown };
    return { ok: true, slots: freeSlots(busy, { days, minutes: Number(body.minutes) || 60, from: typeof body.from === "string" ? body.from : undefined, to: typeof body.to === "string" ? body.to : undefined, now: now() }), unknown };
  }

  /* ───────── HTTP ───────── */
  return {
    sync,
    intake,
    events,
    async handle(req: Request): Promise<Response> {
      const cors = corsHeaders(req.headers.get("origin"), !!opts.devOrigins);
      const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      const url = new URL(req.url);
      try {
        if (req.method === "GET" && url.pathname.endsWith("/auth/callback")) return await callback(url);
        if (req.method !== "POST") return json({ error: "בקשה לא תקינה" }, 405);
        if (url.pathname.endsWith("/cron")) {
          const got = req.headers.get("x-cron-secret") ?? "";
          if (!opts.cronSecret || !safeEq(got, opts.cronSecret)) return json({ error: "unauthorized" }, 401);
          // חוקים אוטומטיים: לפני הכל ובלי תלות בגוגל (מנעול משלהם). שגיאה בחוקים לא עוצרת את הסנכרון
          const rl = await rules.run("cron").catch((e) => (log(e), { error: true }));
          if (!(await secretGet("gcal_refresh"))) return json({ ok: true, skipped: "not connected", rules: "error" in rl ? "error" : "busy" in rl ? "busy" : "ok" });
          const r = await sync("cron");
          const ir = await intake.run("cron"); // אחרי היומן, באותו מנעול
          const er = await events.step("cron"); // ייבוא תיקי אירוע שהתחיל: ממשיכים חבילה אחת בכל ריצה עד הסוף
          await eventsAuto().catch(log); // ייבוא תיקי אירוע מהשרת: רק כשאלמוג ביקש (events_import_auto)
          await closedAuto().catch(log); // אירועים סגורים מהשרת: רק כשאלמוג ביקש (closed_events_auto)
          await gantt.step(await config()).catch(log); // גאנט מתיקי האירוע (קריאה בלבד)
          await suppliersAuto().catch(log); // קטלוג הספקים מהגיליון: רק כשאלמוג ביקש (suppliers_import_auto)
          await venuesAuto().catch(log); // אולמות מהגיליון: רק כשביקשו (venues_import_auto)
          return json({ ok: !("error" in r) && !("error" in ir), busy: "busy" in r, intake: "busy" in ir ? "busy" : "error" in ir ? "error" : "ok", events_import: "busy" in er ? "busy" : "error" in er ? "error" : "idle" in er ? "idle" : "ok" });
        }
        if (url.pathname.endsWith("/intake-now")) {
          const got = req.headers.get("x-intake-secret") ?? "";
          if (!opts.intakeSecret || !safeEq(got, opts.intakeSecret)) return json({ error: "unauthorized" }, 401);
          // הסנכרון של כל 5 דקות תופס את אותו מנעול: מנסים שוב כמה פעמים. לא הצליח = הריצה הבאה (עד 5 דקות) קולטת
          const wait = opts.intakeRetryMs ?? 2500;
          let ir: Row = { busy: true };
          for (let i = 0; i < 5 && "busy" in ir; i++) {
            if (i) await new Promise((r) => setTimeout(r, wait));
            ir = (await intake.run("push")) as Row;
          }
          const created = Number((ir as Row).created) || 0;
          return json({ ok: !("error" in ir), intake: "busy" in ir ? "busy" : "error" in ir ? "error" : "skipped" in ir ? "skipped" : "ok", created });
        }
        const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "?").slice(0, 64);
        const hit = await db.rpc("rever_hit", { p_key: `gcal:${ip}:${Math.floor(Date.now() / 60000)}`, p_limit: 60 });
        if (hit.data === false) return json({ error: "יותר מדי בקשות כרגע. נסו שוב בעוד דקה" }, 429);
        let body: Row = {};
        try {
          body = JSON.parse(await req.text());
        } catch {
          return json({ error: "בקשה לא תקינה" }, 400);
        }
        const action = url.pathname.endsWith("/auth/start") ? "gcal_connect" : String(body.action ?? "");
        // כתיבה ליומן מכרטיס ליד / מהיומן: כל עובד, רק כשהכתיבה דלוקה (במצב ניסיון: מנהלים). eventCreate / eventPatch בודקים
        // 🤖 חוקים אוטומטיים: מנהל, או עובד עם הרשאת "חוקים אוטומטיים"
        if (action.startsWith("rules_")) {
          const s = await staff(body.token);
          if ("error" in s) return json(s.error);
          const me = s.me as unknown as Who;
          if (!canRules(me)) return json({ error: "אין הרשאה לחוקים אוטומטיים" });
          if (action === "rules_list") return json(await rules.list());
          if (action === "rules_save") return json(await rules.save(me, body));
          if (action === "rules_delete") return json(await rules.remove(me, String(body.id ?? "")));
          if (action === "rules_run") return json(await rules.run("manual", { ruleId: String(body.id ?? ""), by: me.name }));
          if (action === "rules_undo") return json(await rules.undo(me, String(body.run_id ?? "")));
          return json({ error: "בקשה לא תקינה" }, 400);
        }
        // "היומן לא סונכרן מאז…" בראש היומן: כל עובד מחובר. רק מתי סונכרן והאם יש תקלה (בלי פרטי התקלה / החיבור)
        if (action === "gcal_freshness") {
          const s = await staff(body.token);
          if ("error" in s) return json(s.error);
          return json({ ok: true, connected: !!(await secretGet("gcal_refresh")), last_sync: s.cfg.gcal_last_sync ?? null, error: !!s.cfg.gcal_error });
        }
        // "🔄 רענן" גאנט באירוע: כל עובד מחובר (קריאה בלבד מהשיטס, הכתיבה רק לעותק במערכת)
        if (action === "gantt_refresh") {
          const s = await staff(body.token);
          if ("error" in s) return json(s.error);
          if (!(await secretGet("gcal_refresh"))) return json({ error: "החיבור ל-Google לא פעיל. מנהל צריך לחבר אותו בהגדרות" });
          return json(await gantt.refresh(s.cfg, String(body.id ?? "")));
        }
        if (action === "gcal_event_create" || action === "gcal_event_patch") {
          const s = await staff(body.token);
          if ("error" in s) return json(s.error);
          return json(action === "gcal_event_create" ? await eventCreate(s, body) : await eventPatch(s, body));
        }
        const a = await admin(body.token, body.am);
        if ("error" in a) return json(a.error);
        if (action === "gcal_status") return json(await status(a.cfg));
        if (action === "gcal_connect") {
          if (!opts.clientId || !opts.clientSecret) return json({ error: "חסרים פרטי החיבור של Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). ראו docs/GOOGLE-CALENDAR.md" });
          return json({ ok: true, url: connectUrl(a.me, a.cfg) });
        }
        if (action === "gcal_calendars") {
          // היומנים בחשבון + מה נבחר לכל אחד (לבחירה בהגדרות). רק יומנים שאפשר לכתוב בהם ניתנים לסנכרון
          const cals = await calendarList(a.cfg);
          const settingsRow = (await all("settings", "id,calendar_cats"))[0] ?? {};
          const cm = gcalCalMap(String(settingsRow.calendar_cats ?? ""));
          const sug = defaultCalMapping(cals);
          return json({ ok: true, calendars: cals.map((c) => ({ id: c.id, summary: c.summary, color: c.color, primary: c.primary, writable: c.access === "owner", cat: cm.catOfCal(c.id) ?? "", suggested: sug[c.id] ?? "" })) });
        }
        if (action === "gcal_map_save") {
          const mapping = body.mapping && typeof body.mapping === "object" ? (body.mapping as Record<string, string>) : {};
          const clean: Record<string, string> = {};
          const cats = new Set<string>();
          for (const [cal, cat] of Object.entries(mapping)) {
            if (typeof cat !== "string" || !cat || cats.has(cat)) continue; // קטגוריה אחת ליומן, יומן אחד לקטגוריה
            cats.add(cat);
            clean[cal] = cat;
          }
          const cals = await saveMapping(a.cfg, clean, typeof body.default_cat === "string" ? body.default_cat : undefined);
          return json({ ok: true, calendar_cats: cals });
        }
        if (action === "gcal_sync") {
          // dry: "בדיקה בלי לשנות" (מה היה קורה). allow_deletes: אישור מחיקות שנעצרו
          const r = await sync("manual", { dry: body.dry === true, allowDeletes: body.allow_deletes === true });
          return json("busy" in r ? { error: "סנכרון כבר רץ. נסו שוב בעוד דקה" } : r);
        }
        if (action === "gcal_options_save") {
          // מצב ניסיון קבוע (גם הסנכרון האוטומטי לא כותב) + יומן ניסיון לסנכרון הראשון
          const test = typeof body.test_cal === "string" ? body.test_cal.trim().slice(0, 300) : "";
          if (test && !(await calendarList(a.cfg)).some((c) => c.id === test && c.access === "owner")) return json({ error: "יומן הניסיון לא נמצא בחשבון (או שהוא לא בבעלות החשבון)" });
          await setConfig({ gcal_dry_run: body.dry_run === true ? "1" : null, gcal_test_cal: test || null });
          return json({ ok: true });
        }
        if (action === "gcal_reconnect") {
          // חיבור ישן עם הרשאת כתיבה: מבטלים אותו בגוגל ומתחברים מחדש עם הרשאות קריאה בלבד (המיפוי והמצב נשארים)
          if (!opts.clientId || !opts.clientSecret) return json({ error: "חסרים פרטי החיבור של Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). ראו docs/GOOGLE-CALENDAR.md" });
          await disconnect(a.cfg);
          return json({ ok: true, url: connectUrl(a.me, a.cfg) });
        }
        if (action === "gcal_write_mode_save") {
          // "מתקדם": off (ברירת מחדל) | create_edit. אין מצב מחיקה. הפעלה = הקלדת אישור, ומתחילה במצב ניסיון
          const mode = String(body.mode ?? "");
          if (mode === "off") {
            await setConfig({ gcal_write_mode: "off", gcal_write_dry: null, gcal_write_live_at: null, gcal_write_live_by: null });
          } else if (mode === "create_edit") {
            if (String(body.confirm_text ?? "").trim() !== WRITE_CONFIRM) return json({ error: `כדי להפעיל צריך להקליד: ${WRITE_CONFIRM}` });
            await setConfig({ gcal_write_mode: "create_edit", gcal_write_dry: "1", gcal_write_since: now().toISOString(), gcal_write_live_at: null, gcal_write_live_by: null });
          } else return json({ error: "מצב לא מוכר. אפשר רק: כבוי / יצירה ועריכה" });
          await db.from("settings").update({ id: "main" }).eq("id", "main"); // הדגל עובר למסכים דרך שורת ההגדרות
          if (opts.realtime && a.cfg.SECRET) opts.realtime.broadcast(officeTopicOf(a.cfg.SECRET), "changed", { tables: ["settings"] }).catch(log);
          return json({ ok: true, write: writeStatus(await config(), !!(await secretGet("gcal_refresh"))) });
        }
        if (action === "gcal_connect_write") {
          // חיבור "שדרוג" עם הרשאת כתיבה: רק אחרי שהכתיבה הופעלה ב"מתקדם"
          if (!opts.clientId || !opts.clientSecret) return json({ error: "חסרים פרטי החיבור של Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). ראו docs/GOOGLE-CALENDAR.md" });
          if (writeModeOf(a.cfg) !== "create_edit") return json({ error: "קודם מפעילים כתיבה ליומן ב'מתקדם'" });
          return json({ ok: true, url: connectUrl(a.me, a.cfg, true) });
        }
        if (action === "gcal_write_go_live") {
          // סוף מצב הניסיון: רק עם הרשאת כתיבה, ורק עם הקלדת אישור
          const ws = writeState(a.cfg);
          if (ws === "off") return json({ error: "קודם מפעילים כתיבה ליומן ב'מתקדם'" });
          if (ws === "no_scope") return json({ error: "החיבור לגוגל עוד בלי הרשאת כתיבה. מתחברים קודם עם 'חיבור עם הרשאת כתיבה'" });
          if (String(body.confirm_text ?? "").trim() !== LIVE_CONFIRM) return json({ error: `כדי להתחיל צריך להקליד: ${LIVE_CONFIRM}` });
          await setConfig({ gcal_write_dry: "0", gcal_write_live_at: now().toISOString(), gcal_write_live_by: String(a.me.name ?? "") });
          await db.from("settings").update({ id: "main" }).eq("id", "main");
          if (opts.realtime && a.cfg.SECRET) opts.realtime.broadcast(officeTopicOf(a.cfg.SECRET), "changed", { tables: ["settings"] }).catch(log);
          return json({ ok: true, write: writeStatus(await config(), true) });
        }
        if (action === "gcal_write_back_to_dry") {
          if (writeModeOf(a.cfg) !== "create_edit") return json({ error: "הכתיבה ליומן כבויה" });
          await setConfig({ gcal_write_dry: "1", gcal_write_live_at: null, gcal_write_live_by: null });
          await db.from("settings").update({ id: "main" }).eq("id", "main");
          return json({ ok: true });
        }
        if (action === "gcal_free_slots") return json(await suggestSlots(a.cfg, body)); // שלב 2: לא במסך עדיין
        if (action === "gcal_wedding_preview") {
          // שלב 2 (תצוגה בלבד, לא נכתב): איך ייראה יום החתונה של ליד שנסגר
          const { data: l } = await db.from("leads").select("id,name,status,event_type,event_date,venue,deleted_at").eq("id", String(body.lead_id ?? "")).maybeSingle();
          const pv = l ? weddingPreview(l as Parameters<typeof weddingPreview>[0], opts.siteUrl) : null;
          const wc = await writableCal(a.cfg, "event").catch(() => null);
          return json(pv ? { ok: true, preview: pv, cal: wc?.name ?? null } : { error: "רק לאירוע סגור עם תאריך" });
        }
        if (action === "gcal_read_only_save") {
          // קריאה בלבד מגוגל: נעול. אי אפשר לכבות (המערכת לא כותבת לגוגל); הדלקה = כבר דלוק
          if (body.read_only !== true) return json({ error: READ_ONLY_LOCKED });
          await setConfig({ gcal_read_only: "1" });
          // הדגל עובר למסכים דרך שורת ההגדרות (Code.gs מוסיף אותו בטעינה): נוגעים בה כדי שהרענון המצטבר יביא אותה
          await db.from("settings").update({ id: "main" }).eq("id", "main");
          if (opts.realtime && a.cfg.SECRET) opts.realtime.broadcast(officeTopicOf(a.cfg.SECRET), "changed", { tables: ["settings"] }).catch(log);
          return json({ ok: true, read_only: true });
        }
        if (action === "gcal_intake_save") {
          // מזהה הגיליון (או הכתובת שלו) ושמות הלשוניות. מצב ניסיון דלוק עד שמכבים במפורש
          const raw = typeof body.sheet_id === "string" ? body.sheet_id.trim() : "";
          const id = (/\/spreadsheets\/d\/([\w-]+)/.exec(raw)?.[1] ?? raw).slice(0, 200);
          if (id && !/^[\w-]{20,}$/.test(id)) return json({ error: "מזהה גיליון לא תקין. מדביקים את כתובת הגיליון או את המזהה שבה" });
          const tabs = Array.isArray(body.tabs) ? (body.tabs as unknown[]).map((t) => String(t).trim().slice(0, 100)).filter(Boolean).slice(0, 10) : [];
          await setConfig({ intake_sheet_id: id || null, intake_tabs: tabs.length ? JSON.stringify(tabs) : null, intake_dry_run: body.dry_run === false ? "0" : "1" });
          return json({ ok: true });
        }
        if (action === "gcal_intake_assign_save") {
          // שיוך אוטומטי של לידים חדשים מהגיליון: מתג + העובדים שמקבלים (רק מזהים של עובדים קיימים)
          const ids = new Set((await all("members", "id")).map((m) => String(m.id)));
          const list = Array.isArray(body.assignees) ? [...new Set((body.assignees as unknown[]).map(String))].filter((x) => ids.has(x)).slice(0, 50) : [];
          await setConfig({ intake_auto_assign: body.auto_assign === true ? "1" : "0", intake_assignees: JSON.stringify(list) });
          return json({ ok: true, auto_assign: body.auto_assign === true, assignees: list });
        }
        if (action === "gcal_intake_drift") {
          // דוח פערים (קריאה בלבד): שדות שהצוות שינה במערכת והגיליון אומר אחרת. מנהל בלבד
          let r: Row = {};
          try {
            r = JSON.parse(a.cfg.intake_drift || "{}");
          } catch {
            r = {};
          }
          const items = (Array.isArray(r.items) ? r.items : []) as Row[];
          const ids = [...new Set(items.map((x) => String(x.id)))];
          const names = new Map<string, string>();
          for (let i = 0; i < ids.length; i += 100) {
            const { data } = await db.from("leads").select("id,name,deleted_at").in("id", ids.slice(i, i + 100));
            for (const l of (data ?? []) as Row[]) if (!l.deleted_at) names.set(String(l.id), String(l.name ?? ""));
          }
          return json({ ok: true, at: r.at ?? null, total: Number(r.total) || 0, items: items.filter((x) => names.has(String(x.id))).map((x) => ({ ...x, name: names.get(String(x.id)) })) });
        }
        if (action === "gcal_intake_run") {
          const r = await intake.run("manual", { dry: body.dry === true, allow: body.allow === true });
          return json("busy" in r ? { error: "ריצה אחרת פעילה. נסו שוב בעוד דקה" } : r);
        }
        if (action === "dup_recheck") {
          // "⚠️ אולי כפול" לפי הכלל החדש. ברירת מחדל: בדיקה (ספירות בלבד). confirm: מוריד סימונים שכבר לא עומדים בכלל. undo: מחזיר
          if (!(await db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: LOCK_SECONDS })).data) return json({ error: "ריצה אחרת פעילה. נסו שוב בעוד דקה" });
          try {
            const at = now().toISOString();
            const by = String(a.me.name ?? "");
            if (body.undo === true) {
              let saved: { at?: string; items?: { id: string; before: string | null; after: string | null }[] } = {};
              try {
                saved = JSON.parse(a.cfg.dup_recheck_undo || "{}");
              } catch {
                saved = {};
              }
              const items = saved.items ?? [];
              if (!items.length) return json({ error: "אין מה לבטל" });
              const cur = new Map((await allIn("leads", "id,dup_suspect,row_rev", "id", items.map((x) => x.id))).map((r) => [String(r.id), r]));
              const changes: Row[] = [];
              let restored = 0;
              for (const x of items) {
                const r = cur.get(x.id);
                if (!r) continue;
                changes.push({ table: "leads", op: "update", id: x.id, values: { dup_suspect: x.before, row_rev: (Number(r.row_rev) || 0) + 1 } });
                changes.push({ table: "activities", op: "insert", id: "dupu-" + sha(x.id + at).slice(0, 20), values: { id: "dupu-" + sha(x.id + at).slice(0, 20), lead_id: x.id, kind: "note", text: "↺ 'אולי כפול': הסימונים הוחזרו (ביטול הבדיקה מחדש)", at, by } });
                restored++;
              }
              const { error } = await db.rpc("rever_apply", { p_changes: changes, p_order: ["leads", "activities"] });
              if (error) return json({ error: error.code === "RV409" ? "מישהו עדכן לידים בדיוק עכשיו. נסו שוב" : "הביטול נכשל" });
              await setConfig({ dup_recheck_undo: null });
              if (opts.realtime && a.cfg.SECRET) opts.realtime.broadcast(officeTopicOf(a.cfg.SECRET), "changed", { tables: ["leads", "activities"] }).catch(log);
              return json({ ok: true, restored });
            }
            const leads = (await all("leads", "id,name,phone,email,event_date,venue,guests_text,regions,dup_suspect,dup_ok,row_rev,deleted_at")).filter((l) => !l.deleted_at) as unknown as Parameters<typeof recheckDups>[0];
            const r = recheckDups(leads);
            if (body.confirm !== true) {
              // ספירות בלבד, בלי שמות ובלי מזהים; + האם יש מה לבטל (מתי, מי, כמה לידים)
              let undo: { at: string; by: string; n: number } | null = null;
              try {
                const u = JSON.parse(a.cfg.dup_recheck_undo || "null");
                if (u?.items?.length) undo = { at: String(u.at ?? ""), by: String(u.by ?? ""), n: u.items.length };
              } catch {
                undo = null;
              }
              return json({ ok: true, dry: true, ...r.stats, undo });
            }
            const rev = new Map((leads as unknown as Row[]).map((l) => [String(l.id), Number(l.row_rev) || 0]));
            const changes: Row[] = [];
            for (const c of r.changes) {
              changes.push({ table: "leads", op: "update", id: c.id, values: { dup_suspect: c.after, row_rev: (rev.get(c.id) ?? 0) + 1 } });
              changes.push({ table: "activities", op: "insert", id: "dupr-" + sha(c.id + at).slice(0, 20), values: { id: "dupr-" + sha(c.id + at).slice(0, 20), lead_id: c.id, kind: "note", text: `🧹 'אולי כפול': ${c.removed === 1 ? "סימון אחד הוסר" : `${c.removed} סימונים הוסרו`} לפי הכלל החדש (אפשר לבטל בהגדרות)`, at, by } });
            }
            if (changes.length) {
              const { error } = await db.rpc("rever_apply", { p_changes: changes, p_order: ["leads", "activities"] });
              if (error) return json({ error: error.code === "RV409" ? "מישהו עדכן לידים בדיוק עכשיו. נסו שוב" : "העדכון נכשל" });
            }
            // שמירת המצב הקודם לביטול
            await setConfig({ dup_recheck_undo: changes.length ? JSON.stringify({ at, by, items: r.changes.map((c) => ({ id: c.id, before: c.before, after: c.after })) }) : null });
            if (changes.length && opts.realtime && a.cfg.SECRET) opts.realtime.broadcast(officeTopicOf(a.cfg.SECRET), "changed", { tables: ["leads", "activities"] }).catch(log);
            return json({ ok: true, dry: false, ...r.stats });
          } finally {
            await db.rpc("rever_unlock", { p_key: "gcal-sync" });
          }
        }
        // תאריכים מאירועים סגורים: בדיקה (הצעות) / אישור (רק מה שסומן) / ביטול העדכון האחרון. מנהל בלבד
        if (action === "closed_dates_check") return json(await closed.check(a.cfg, typeof body.link === "string" ? body.link : ""));
        if (action === "closed_dates_confirm") {
          if (body.confirm !== true || !Array.isArray(body.items)) return json({ error: "העדכון דורש אישור מפורש" });
          const items = (body.items as unknown[]).filter((x): x is Row => !!x && typeof x === "object").map((x) => ({ lead_id: String(x.lead_id ?? ""), current: typeof x.current === "string" && x.current ? x.current : null }));
          return json(await closed.confirm(a.cfg, items, String(a.me.name ?? "")));
        }
        if (action === "closed_dates_undo") {
          if (body.confirm !== true) return json({ error: "הביטול דורש אישור מפורש" });
          return json(await closed.undo(a.cfg, String(a.me.name ?? "")));
        }
        // ייבוא אירועים סגורים: בדיקה (מיפוי + שורות) / אישור (רק מה שסומן, טרנזקציה אחת) / ביטול החבילה האחרונה. מנהל בלבד
        if (action === "closed_events_check") return json(await closedEv.check(a.cfg, a.me, typeof body.link === "string" ? body.link : "", body.mapping));
        if (action === "closed_events_confirm") {
          if (body.confirm !== true || !Array.isArray(body.items)) return json({ error: "הייבוא דורש אישור מפורש" });
          const items = (body.items as unknown[]).filter((x): x is Row => !!x && typeof x === "object").map((x) => ({ row: Number(x.row) || 0, lead_id: typeof x.lead_id === "string" ? x.lead_id : undefined, sig: typeof x.sig === "string" ? x.sig.slice(0, 40) : undefined, take_date: x.take_date === true }));
          return json(await closedEv.confirm(a.cfg, a.me, items));
        }
        if (action === "closed_events_undo") {
          if (body.confirm !== true) return json({ error: "הביטול דורש אישור מפורש" });
          return json(await closedEv.undo(a.cfg, a.me));
        }
        if (action === "gcal_intake_mark_all") {
          const r = await intake.markAllRead();
          return json("busy" in r ? { error: "ריצה אחרת פעילה. נסו שוב בעוד דקה" } : r);
        }
        if (action === "gcal_events_import") {
          // תיקי האירוע מהחשבון של רבר. dry (ברירת מחדל) = רק ספירות, בלי שמות. כתיבה רק עם dry: false + confirm: true
          const r = await events.step("manual", { dry: body.dry !== false, confirm: body.confirm === true, restart: body.restart === true, cancel: body.cancel === true, ...(body.refill === "suppliers" ? { refill: "suppliers" as const } : {}) });
          return json("busy" in r ? { error: "ריצה אחרת פעילה. נסו שוב בעוד דקה" } : r);
        }
        if (action === "gcal_events_import_undo") {
          if (body.confirm !== true) return json({ error: "ביטול הייבוא דורש אישור מפורש" });
          const r = await events.undo(typeof body.batch === "string" ? body.batch : undefined);
          return json("busy" in r ? { error: "ריצה אחרת פעילה. נסו שוב בעוד דקה" } : r);
        }
        if (action === "gcal_disconnect") {
          await disconnect(a.cfg);
          return json({ ok: true });
        }
        return json({ error: "בקשה לא תקינה" }, 400);
      } catch (e) {
        log(e);
        return json({ error: "תקלה זמנית. נסו שוב בעוד רגע", code: "net" }, 500);
      }
    },
  };
}
